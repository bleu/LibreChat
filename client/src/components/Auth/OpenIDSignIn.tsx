import { OpenIDIcon, OpenAIMinimalIcon } from '@librechat/client';
import type { TStartupConfig } from 'librechat-data-provider';
import SocialButton from './SocialButton';
import { useLocalize } from '~/hooks';

export default function OpenIDSignIn({ startupConfig }: { startupConfig: TStartupConfig }) {
  const localize = useLocalize();
  const isChatGPT = startupConfig.openidProvider === 'chatgpt';

  return (
    <SocialButton
      enabled={startupConfig.openidLoginEnabled}
      chatgpt={isChatGPT}
      serverDomain={startupConfig.serverDomain}
      oauthPath="openid"
      Icon={() => {
        if (isChatGPT) {
          return <OpenAIMinimalIcon className="h-5 w-5 shrink-0" />;
        }
        return startupConfig.openidImageUrl ? (
          <img src={startupConfig.openidImageUrl} alt="OpenID Logo" className="h-5 w-5" />
        ) : (
          <OpenIDIcon />
        );
      }}
      label={isChatGPT ? localize('com_auth_chatgpt_login') : startupConfig.openidLabel}
      id="openid"
    />
  );
}
