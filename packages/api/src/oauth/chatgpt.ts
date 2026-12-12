import { createHash } from 'node:crypto';
import { Time } from 'librechat-data-provider';
import { consumeCacheEntry } from '~/cache/consume';
import { standardCache } from '~/cache';

function key(sessionId: string, state: string): string {
  return createHash('sha256')
    .update(JSON.stringify([sessionId, state]))
    .digest('base64url');
}

interface ChatGPTSignInStore {
  remember(sessionId: string | undefined, state: string): Promise<boolean>;
  consume(sessionId: string | undefined, state: unknown): Promise<boolean>;
}

export function createChatGPTSignInStore(): ChatGPTSignInStore {
  const cache = standardCache('chatgpt-sign-in', Time.TEN_MINUTES, undefined, {
    throwOnErrors: true,
  });
  return {
    async remember(sessionId: string | undefined, state: string) {
      return !!sessionId && (await cache.set(key(sessionId, state), true));
    },
    async consume(sessionId: string | undefined, state: unknown) {
      if (!sessionId || typeof state !== 'string' || !state || state.length > 128) {
        return false;
      }
      return (await consumeCacheEntry<boolean>(cache, key(sessionId, state))) === true;
    },
  };
}
