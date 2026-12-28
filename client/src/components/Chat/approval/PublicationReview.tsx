import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ShieldCheck } from 'lucide-react';
import { useApprovalContext } from '@librechat/chat/components';
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  disclosureChevronVariants,
} from '@librechat/client';
import type { PendingToolApprovalPanelProps } from '@librechat/chat/components';
import type { Agents } from 'librechat-data-provider';
import { PUBLISH, publication } from './publication';
import { useLocalize } from '~/hooks';

type Props = Parameters<NonNullable<PendingToolApprovalPanelProps['customReview']>['render']>[0];

function formatSize(bytes: number, locale: string) {
  const units = ['B', 'KB', 'MB'];
  let unit = 0;
  if (bytes >= 1024 ** 2) {
    unit = 2;
  } else if (bytes >= 1024) {
    unit = 1;
  }
  const value = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(
    bytes / 1024 ** unit,
  );
  return `${value} ${units[unit]}`;
}

export default function PublicationReview({
  approval,
  args,
  toolCallId,
  preview,
  locked,
  submit,
}: Props) {
  const localize = useLocalize();
  const { i18n } = useTranslation();
  const heading = useId();
  const field = useId();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const {
    setDecision,
    getDecision,
    getStatus,
    getDecisionDraft,
    setDecisionDraft,
    registerToolCall,
    unregisterToolCall,
  } = useApprovalContext();
  const { actionId, allowed_decisions: allowed } = approval;
  const draft = getDecisionDraft(actionId, toolCallId);
  const decision = getDecision(actionId, toolCallId);
  const status = getStatus(actionId);
  const file = preview.truncated ? undefined : publication(args);
  const changing = draft?.active === 'reject';
  const text = draft?.reason ?? '';
  const canReject = allowed.includes('reject');
  const canSave = Boolean(file) && allowed.includes('approve');
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    registerToolCall(actionId, toolCallId);
    return () => unregisterToolCall(actionId, toolCallId);
  }, [actionId, toolCallId, registerToolCall, unregisterToolCall]);

  useEffect(() => {
    if (changing) input.current?.focus();
  }, [changing]);

  function draftChange(reason: string) {
    setDecision(actionId, toolCallId, null);
    setDecisionDraft(actionId, toolCallId, {
      active: 'reject',
      reason,
      editText: '',
      responseText: '',
    });
  }

  function select(type: 'approve' | 'reject', reason?: string) {
    if (locked || (type === 'approve' ? !canSave : !canReject)) return;
    if (reason == null) {
      setDecisionDraft(actionId, toolCallId, {
        active: null,
        reason: '',
        editText: '',
        responseText: '',
      });
    }
    const next: Agents.ToolApprovalResolution = {
      tool_call_id: toolCallId,
      decision: type,
      ...(reason && { reason }),
    };
    setDecision(actionId, toolCallId, next);
    submit?.();
  }

  return (
    <section
      aria-labelledby={heading}
      className="border-border-light bg-surface-primary-alt rounded-theme-surface space-y-3 border p-3"
    >
      <h3 id={heading} className="text-text-primary text-lg/6 font-semibold text-balance">
        {localize('com_ui_publication_title')}
      </h3>
      {file ? (
        <>
          <div className="space-y-0.5">
            <p className="text-text-primary text-sm/5 font-semibold wrap-anywhere whitespace-pre-wrap">
              <bdi>{file.source}</bdi>
            </p>
            <p className="text-text-secondary text-sm/5 text-pretty">
              {localize(file.format)} ·{' '}
              {formatSize(file.size, i18n.resolvedLanguage || i18n.language)}
            </p>
          </div>
          <dl className="space-y-2 text-sm/5">
            <div className="space-y-0.5">
              <dt className="text-text-primary font-semibold">
                {localize('com_ui_publication_folder')}
              </dt>
              <dd className="text-text-secondary font-mono wrap-anywhere whitespace-pre-wrap">
                <bdi dir="ltr">{file.folder}</bdi>
              </dd>
            </div>
            {file.name !== file.source && (
              <div className="space-y-0.5">
                <dt className="text-text-primary font-semibold">
                  {localize('com_ui_publication_destination_name')}
                </dt>
                <dd className="text-text-secondary wrap-anywhere whitespace-pre-wrap">
                  <bdi>{file.name}</bdi>
                </dd>
              </div>
            )}
          </dl>
          <p className="text-text-secondary flex max-w-prose items-start gap-2 text-sm/5">
            <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="text-pretty">{localize('com_ui_publication_no_replace')}</span>
          </p>
        </>
      ) : (
        <p role="alert" className="text-text-warning text-sm">
          {localize('com_ui_publication_invalid')}
        </p>
      )}
      {file && (
        <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen}>
          <CollapsibleTrigger asChild>
            <Button type="button" variant="disclosure" className="text-start">
              <span className="flex min-h-8 items-center">
                {localize('com_ui_publication_details')}
              </span>
              <ChevronDown
                className={disclosureChevronVariants({
                  expanded: detailsOpen,
                  className: 'size-4',
                })}
                aria-hidden="true"
              />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent motion="height" className="overflow-hidden">
            <div
              className="text-text-secondary space-y-1 pt-2 font-mono text-sm/5 wrap-anywhere"
              dir="ltr"
            >
              <p>{PUBLISH}</p>
              <pre className="max-h-52 overflow-auto whitespace-pre-wrap">{preview.body}</pre>
            </div>
          </CollapsibleContent>
        </Collapsible>
      )}
      {changing && (
        <div className="space-y-2">
          <label htmlFor={field} className="text-text-primary block text-sm font-medium">
            {localize('com_ui_publication_change_label')}
          </label>
          <textarea
            ref={input}
            id={field}
            rows={3}
            required
            disabled={locked}
            value={text}
            onChange={(event) => draftChange(event.target.value)}
            className="border-border-light bg-surface-primary text-text-primary rounded-theme-surface w-full border p-2 text-sm"
          />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {canReject && (
          <Button
            type="button"
            size="compact"
            variant="outline"
            disabled={locked}
            aria-pressed={submit ? undefined : decision?.decision === 'reject' && !decision.reason}
            onClick={() => select('reject')}
          >
            {localize('com_ui_cancel')}
          </Button>
        )}
        {canReject &&
          (changing ? (
            <Button
              type="button"
              size="compact"
              variant="outline"
              disabled={locked || !text.trim()}
              aria-pressed={submit ? undefined : Boolean(decision?.reason)}
              onClick={() => select('reject', text.trim())}
            >
              {localize('com_ui_publication_send_change')}
            </Button>
          ) : (
            <Button
              type="button"
              size="compact"
              variant="outline"
              disabled={locked}
              aria-expanded={false}
              onClick={() => draftChange(text)}
            >
              {localize('com_ui_publication_change')}
            </Button>
          ))}
        {allowed.includes('approve') && (
          <Button
            type="button"
            size="compact"
            variant="submit"
            disabled={locked || !canSave}
            aria-pressed={submit ? undefined : decision?.decision === 'approve'}
            onClick={() => select('approve')}
          >
            {localize('com_ui_publication_save')}
          </Button>
        )}
      </div>
      {status === 'submitting' && (
        <p role="status" className="text-text-secondary text-sm">
          {localize(
            decision?.decision === 'approve' ? 'com_ui_publication_saving' : 'com_ui_submitting',
          )}
        </p>
      )}
    </section>
  );
}
