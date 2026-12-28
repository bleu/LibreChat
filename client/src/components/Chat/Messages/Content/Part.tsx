import { memo } from 'react';
import { Part as ChatPart, extendPartRenderers, partRenderers } from '@librechat/chat/components';
import type { StoredContentPart, TAttachment } from 'librechat-data-provider';
import type { PartRenderers } from '@librechat/chat/components';
/** Registers the key dialog and recovery actions an error part draws through the host. */
import '~/components/Messages/Content/Error/register';
import useAskAnswerMode from '~/hooks/Input/useAskAnswerMode';
import PublicationStatus from '~/components/Chat/approval/PublicationStatus';
import { PREVIEW, PUBLISH } from '~/components/Chat/approval/publication';
import { useChatApprovalHost } from './ApprovalContext';
import { setAppApprovalHooks } from './Parts/slots';
import './toolCallSlots';

/** A paused question or tool call resumes through the chat's approval host, and a question can
 *  move into this app's composer. */
setAppApprovalHooks({
  useApprovalResumeHost: useChatApprovalHost,
  useAskAnswerMode,
});

/** The chat package's renderers: this app draws every part with them. */
const base = partRenderers();
const publication: NonNullable<PartRenderers['tools']>[string] = ({ toolCall, isSubmitting }) => (
  <PublicationStatus call={toolCall} running={isSubmitting} />
);
export const renderers = extendPartRenderers(
  {
    tools: { [PUBLISH]: publication, [PREVIEW]: publication },
    showToolOutsideGroup: (name) => name === PUBLISH || name === PREVIEW,
    wrapTool: (card, props) =>
      props.toolCall.name === PUBLISH || props.toolCall.name === PREVIEW
        ? card
        : base.wrapTool?.(card, props),
  },
  base,
);

type PartProps = {
  part?: StoredContentPart;
  isLast?: boolean;
  isSubmitting: boolean;
  showCursor: boolean;
  isCreatedByUser: boolean;
  attachments?: TAttachment[];
  hideAttachments?: boolean;
  onToolExpand?: () => void;
};

/** One content part, drawn with the chat package's renderers. */
const Part = memo(function Part(props: PartProps) {
  return <ChatPart {...props} renderers={renderers} />;
});
Part.displayName = 'Part';

export default Part;
