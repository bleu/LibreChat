import { useState } from 'react';
import { EModelEndpoint, getEndpointField } from 'librechat-data-provider';
import type { TEndpointsConfig } from 'librechat-data-provider';
import { SetKeyDialog } from '~/components/Input/SetKeyDialog';

import ChatGPTPlanDialog from './ChatGPTPlanDialog';

interface DialogManagerProps {
  keyDialogOpen: boolean;
  keyDialogEndpoint?: EModelEndpoint;
  onOpenChange: (open: boolean) => void;
  endpointsConfig: NonNullable<TEndpointsConfig>;
}

const DialogManager = ({
  keyDialogOpen,
  keyDialogEndpoint,
  onOpenChange,
  endpointsConfig,
}: DialogManagerProps) => {
  const [showApiKey, setShowApiKey] = useState(false);
  const openPlan =
    endpointsConfig[keyDialogEndpoint ?? '']?.chatgptPlan ||
    (keyDialogEndpoint === EModelEndpoint.openAI &&
      Object.values(endpointsConfig).some((entry) => entry?.chatgptPlan));
  const setOpen = (open: boolean) => {
    if (!open) setShowApiKey(false);
    onOpenChange(open);
  };
  if (openPlan && !showApiKey && keyDialogOpen) {
    return (
      <ChatGPTPlanDialog
        open
        onOpenChange={setOpen}
        onOpenApiKey={
          keyDialogEndpoint === EModelEndpoint.openAI &&
          endpointsConfig[EModelEndpoint.openAI]?.userProvide
            ? () => setShowApiKey(true)
            : undefined
        }
      />
    );
  }
  return (
    <>
      {keyDialogEndpoint && (
        <SetKeyDialog
          open={keyDialogOpen}
          endpoint={keyDialogEndpoint}
          endpointType={getEndpointField(endpointsConfig, keyDialogEndpoint, 'type')}
          onOpenChange={setOpen}
          userProvideURL={getEndpointField(endpointsConfig, keyDialogEndpoint, 'userProvideURL')}
          userProvideAccessKeyId={getEndpointField(
            endpointsConfig,
            keyDialogEndpoint,
            'userProvideAccessKeyId',
          )}
          userProvideSecretAccessKey={getEndpointField(
            endpointsConfig,
            keyDialogEndpoint,
            'userProvideSecretAccessKey',
          )}
          userProvideSessionToken={getEndpointField(
            endpointsConfig,
            keyDialogEndpoint,
            'userProvideSessionToken',
          )}
          userProvideBearerToken={getEndpointField(
            endpointsConfig,
            keyDialogEndpoint,
            'userProvideBearerToken',
          )}
        />
      )}
    </>
  );
};

export default DialogManager;
