import { memo, useCallback } from 'react';
import { ApprovalResumeHostProvider } from '@librechat/chat/react';
import {
  ToolApproval,
  PendingToolApprovalButton as PackageButton,
  PendingToolApprovalPanel as PackagePanel,
} from '@librechat/chat/components';
import type {
  ApprovalRequestRenderProps,
  PendingToolApprovalPanelProps,
} from '@librechat/chat/components';
import type { RefObject } from 'react';
import { useChatApprovalHost } from '~/components/Chat/Messages/Content/ApprovalContext';
import PublicationReview from './PublicationReview';
import { isPublication } from './publication';
import { useLocalize } from '~/hooks';

const renderPublication: NonNullable<PendingToolApprovalPanelProps['customReview']>['render'] = (
  props,
) => <PublicationReview {...props} />;

/**
 * The app's review panel: package chrome, with this app's decision controls in each card. The
 * panel's Continue button resumes through the host, which only this app can build from
 * the active conversation.
 */
export const PendingToolApprovalPanel = memo(function PendingToolApprovalPanel({
  conversationId,
  triggerRef,
  publicationOnly,
  requestChange,
}: {
  conversationId: string;
  /** The composer toggle that reopens the panel; collapsing returns focus to it. */
  triggerRef?: RefObject<HTMLButtonElement>;
  publicationOnly?: boolean;
  requestChange: (text: string) => void;
}) {
  const localize = useLocalize();
  const host = useChatApprovalHost();
  const renderRequest = useCallback(
    (props: ApprovalRequestRenderProps) => <ToolApproval {...props} surface="composer" />,
    [],
  );
  return (
    <ApprovalResumeHostProvider host={host}>
      <PackagePanel
        conversationId={conversationId}
        triggerRef={triggerRef}
        localize={localize}
        renderRequest={renderRequest}
        filter={publicationOnly ? isPublication : undefined}
        customReview={{
          matches: isPublication,
          pendingLabel: localize('com_ui_publication_pending'),
          render: renderPublication,
          onSubmitted: ({ decision, reason }) => {
            if (decision === 'reject' && reason) requestChange(reason);
          },
        }}
      />
    </ApprovalResumeHostProvider>
  );
});

/** The composer toggle that opens the review panel. */
export const PendingToolApprovalButton = memo(function PendingToolApprovalButton({
  conversationId,
  triggerRef,
  publicationOnly,
}: {
  conversationId: string;
  triggerRef?: RefObject<HTMLButtonElement>;
  publicationOnly?: boolean;
}) {
  const localize = useLocalize();
  return (
    <PackageButton
      conversationId={conversationId}
      triggerRef={triggerRef}
      localize={localize}
      filter={publicationOnly ? isPublication : undefined}
      labelForTool={(name) =>
        isPublication(name) ? localize('com_ui_publication_pending') : undefined
      }
    />
  );
});
