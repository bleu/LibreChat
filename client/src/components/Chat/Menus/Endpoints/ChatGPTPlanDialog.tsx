import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiBaseUrl, dataService, MutationKeys, QueryKeys } from 'librechat-data-provider';
import {
  Button,
  OGDialog,
  OGDialogContent,
  OGDialogDescription,
  OGDialogFooter,
  OGDialogHeader,
  OGDialogTitle,
} from '@librechat/client';
import { useLocalize } from '~/hooks';

interface ChatGPTPlanDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const planKey = [QueryKeys.chatGPTPlan];
const connector = 'http://127.0.0.1:37425';

export default function ChatGPTPlanDialog({ open, onOpenChange }: ChatGPTPlanDialogProps) {
  const localize = useLocalize();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<{ previous?: string; deadline: number; ticket: string }>();
  const [problem, setProblem] = useState<'popup' | 'start' | 'connector' | 'timedOut' | 'revoke'>();
  const status = useQuery({
    queryKey: planKey,
    queryFn: dataService.getChatGPTPlan,
    enabled: open,
    refetchOnMount: 'always',
    refetchInterval: pending ? 2000 : false,
  });
  const start = useMutation({
    mutationKey: [MutationKeys.chatGPTPlanStart],
    mutationFn: dataService.startChatGPTPlan,
  });
  const cancel = useMutation({
    mutationKey: [MutationKeys.chatGPTPlanCancel],
    mutationFn: dataService.cancelChatGPTPlan,
  });
  const disconnect = useMutation({
    mutationKey: [MutationKeys.chatGPTPlanDisconnect],
    mutationFn: dataService.disconnectChatGPTPlan,
  });
  const connection = status.data?.connection;
  const shared = status.data?.shared === true;
  const connectedId = connection?.id;
  const observed = useRef<string | null>();

  useEffect(() => {
    if (!open) {
      setPending(undefined);
      setProblem(undefined);
      return;
    }
    if (status.isSuccess && observed.current !== (connectedId ?? null)) {
      observed.current = connectedId ?? null;
      void queryClient.invalidateQueries([QueryKeys.models]);
    }
    if (pending && connectedId && pending.previous !== connectedId) {
      setPending(undefined);
    }
  }, [open, connectedId, pending, queryClient, status.isSuccess]);

  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(
      () => {
        setPending(undefined);
        setProblem('timedOut');
      },
      Math.max(0, pending.deadline - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [pending]);

  async function connect(mode: 'new' | 'reconnect') {
    const tab = window.open('about:blank', '_blank');
    if (!tab) {
      setProblem('popup');
      return;
    }
    setProblem(undefined);
    let preparedTicket: string | undefined;
    try {
      const pairing = await start.mutateAsync(mode);
      preparedTicket = pairing.ticket;
      const receiver = new URL(apiBaseUrl() + '/api/chatgpt-plan', window.location.href);
      const prepared = await fetch(connector + '/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...pairing, server: receiver.href }),
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
      if (!prepared.ok) throw new Error('Connector could not prepare authorization');
      const { launch } = (await prepared.json()) as { launch: string };
      if (!/^[A-Za-z0-9_-]{43}$/.test(launch)) throw new Error('Invalid connector continuation');
      start.reset();
      tab.opener = null;
      tab.location.replace(connector + '/continue?launch=' + encodeURIComponent(launch));
      setPending({
        previous: connectedId,
        deadline: Date.now() + 10 * 60_000,
        ticket: pairing.ticket,
      });
    } catch {
      tab.close();
      start.reset();
      if (preparedTicket) void dataService.cancelChatGPTPlan(preparedTicket).catch(() => undefined);
      setProblem(preparedTicket ? 'connector' : 'start');
    }
  }

  async function cancelPlan() {
    if (!pending) return;
    try {
      await cancel.mutateAsync(pending.ticket);
      cancel.reset();
      setPending(undefined);
      void status.refetch();
    } catch {
      setProblem('start');
    }
  }

  async function disconnectPlan() {
    setProblem(undefined);
    try {
      const result = await disconnect.mutateAsync();
      await Promise.all([
        queryClient.invalidateQueries(planKey),
        queryClient.invalidateQueries([QueryKeys.models]),
      ]);
      if (!result.revoked) setProblem('revoke');
    } catch {
      setProblem('start');
    }
  }

  const problemText = {
    popup: 'com_endpoint_chatgpt_popup',
    start: 'com_endpoint_chatgpt_error',
    connector: 'com_endpoint_chatgpt_connector_error',
    timedOut: 'com_endpoint_chatgpt_expired',
    revoke: 'com_endpoint_chatgpt_revoke_error',
  } as const;

  return (
    <OGDialog open={open} onOpenChange={onOpenChange}>
      <OGDialogContent className="w-11/12 max-w-md">
        <OGDialogHeader>
          <OGDialogTitle>{localize('com_endpoint_chatgpt_title')}</OGDialogTitle>
          <OGDialogDescription className="break-words">
            {shared
              ? localize(
                  !connection || connection.needsReconnect
                    ? 'com_endpoint_chatgpt_shared_pending'
                    : 'com_endpoint_chatgpt_shared_connected',
                )
              : (connection?.email ?? localize('com_endpoint_chatgpt_description'))}
          </OGDialogDescription>
        </OGDialogHeader>
        {status.isLoading && <p role="status">{localize('com_ui_loading')}</p>}
        {status.isError && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert">{localize('com_endpoint_chatgpt_error')}</p>
            <Button variant="outline" onClick={() => void status.refetch()}>
              {localize('com_ui_retry')}
            </Button>
          </div>
        )}
        {connection && !shared && (
          <div className="grid gap-1.5">
            <p className="text-text-secondary text-sm">
              {localize(
                connection.needsReconnect
                  ? 'com_endpoint_chatgpt_reconnect_needed'
                  : 'com_endpoint_chatgpt_connected',
              )}
            </p>
            <a
              className="text-accent-primary text-sm underline"
              href="https://chatgpt.com/settings/usage"
              target="_blank"
              rel="noreferrer"
            >
              {localize('com_endpoint_chatgpt_usage')}
            </a>
          </div>
        )}
        {pending && (
          <p role="status" className="text-text-secondary text-sm">
            {localize('com_endpoint_chatgpt_waiting')}
          </p>
        )}
        {problem && (
          <p role="alert" className="text-text-destructive text-sm">
            {localize(problemText[problem])}
          </p>
        )}
        {!shared && (
          <OGDialogFooter className="flex-wrap gap-2">
            {connection && !pending && (
              <Button
                variant="ghost"
                disabled={disconnect.isLoading || start.isLoading}
                onClick={() => void disconnectPlan()}
              >
                {localize('com_endpoint_chatgpt_disconnect')}
              </Button>
            )}
            {pending ? (
              <Button
                variant="outline"
                disabled={cancel.isLoading}
                onClick={() => void cancelPlan()}
              >
                {localize('com_ui_cancel')}
              </Button>
            ) : (
              status.isSuccess && (
                <>
                  {connection && !connection.needsReconnect && (
                    <Button
                      variant="outline"
                      disabled={start.isLoading || disconnect.isLoading}
                      onClick={() => void connect('new')}
                    >
                      {localize('com_endpoint_chatgpt_switch')}
                    </Button>
                  )}
                  <Button
                    variant={connection && !connection.needsReconnect ? 'outline' : 'submit'}
                    disabled={start.isLoading || disconnect.isLoading}
                    onClick={() => void connect(connection ? 'reconnect' : 'new')}
                  >
                    {localize(
                      connection
                        ? 'com_endpoint_chatgpt_reconnect'
                        : 'com_endpoint_chatgpt_continue',
                    )}
                  </Button>
                </>
              )
            )}
          </OGDialogFooter>
        )}
      </OGDialogContent>
    </OGDialog>
  );
}
