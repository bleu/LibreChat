import { getPendingToolApproval } from 'librechat-data-provider';
import type { AgentToolCall } from '@librechat/chat/components';
import { object, PREVIEW, publication } from './publication';
import { useLocalize } from '~/hooks';

export default function PublicationStatus({
  call,
  running,
}: {
  call: AgentToolCall;
  running: boolean;
}) {
  const localize = useLocalize();
  const reading = call.name === PREVIEW;
  const pending = getPendingToolApproval(call) != null;
  const proposal = publication(call.args);
  const result = object(call.output);
  const confirmed =
    !reading &&
    proposal != null &&
    result?.status === 'publicado' &&
    typeof result.published_at === 'number' &&
    result.destination === proposal.destination &&
    result.source === proposal.source &&
    (result.version_id ?? undefined) === proposal.version &&
    result.size === proposal.size &&
    result.sha256 === proposal.sha256;
  const collision =
    result == null &&
    typeof call.output === 'string' &&
    /(?:^|\n|: )(?:Destino ocupado(?:\.|$)|\[Errno 17\] File exists:)/.test(call.output);

  let key;
  if (call.approval?.decision === 'reject' || call.runStepStatus === 'cancelled') {
    key = 'com_ui_publication_cancelled';
  } else if (pending) {
    key = 'com_ui_publication_pending_hint';
  } else if (collision) {
    key = 'com_ui_publication_collision';
  } else if (call.runStepStatus === 'failed') {
    key = 'com_ui_publication_failed';
  } else if (confirmed) {
    key = 'com_ui_publication_saved';
  } else if (reading && publication(result)) {
    key = 'com_ui_publication_prepared';
  } else if (running && !call.output && call.runStepStatus == null) {
    key =
      reading || call.approval?.decision !== 'approve'
        ? 'com_ui_publication_preparing'
        : 'com_ui_publication_saving';
  } else {
    key = 'com_ui_publication_unconfirmed';
  }
  return (
    <p role="status" className="text-text-secondary text-sm wrap-anywhere whitespace-pre-wrap">
      {key === 'com_ui_publication_saved' && proposal
        ? localize(key, { 0: proposal.destination })
        : localize(key)}
    </p>
  );
}
