import { EModelEndpoint, ErrorTypes } from 'librechat-data-provider';
import type { AppConfig, KeyMethods } from '@librechat/data-schemas';
import type { ChatGPTCredential } from '~/endpoints/chatgpt/oauth.mjs';
import {
  chatGPTResource,
  ChatGPTPlanError,
  refreshChatGPTCredential,
} from '~/endpoints/chatgpt/oauth.mjs';
import { withKeyLock } from '~/utils/keylock';

export const chatGPTPlanKey: string = 'librechat:chatgpt-plan';
export interface StoredChatGPTCredential extends ChatGPTCredential {
  connectionId: string;
}

export function chatGPTPlanEnabled(config: AppConfig | undefined): boolean {
  return (
    config?.endpoints?.[EModelEndpoint.custom]?.some(
      (endpoint) => endpoint.chatgptPlan === true,
    ) === true
  );
}

type PlanKeyMethods = Pick<KeyMethods, 'getUserKey' | 'updateUserKey'>;

export async function getChatGPTCredential(
  db: Pick<KeyMethods, 'getUserKey'>,
  userId: string,
): Promise<StoredChatGPTCredential | null> {
  try {
    const value = await db.getUserKey({ userId, name: chatGPTPlanKey });
    return JSON.parse(value) as StoredChatGPTCredential;
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === JSON.stringify({ type: ErrorTypes.NO_USER_KEY })
    ) {
      return null;
    }
    throw error;
  }
}

export function lockChatGPTConnection<T>(userId: string, operation: () => Promise<T>): Promise<T> {
  return withKeyLock(chatGPTPlanKey + ':' + userId, operation);
}

export async function saveChatGPTCredential(
  db: PlanKeyMethods,
  userId: string,
  value: StoredChatGPTCredential,
  updateOnly = false,
): Promise<void> {
  const saved = await db.updateUserKey({
    userId,
    name: chatGPTPlanKey,
    value: JSON.stringify(value),
    updateOnly,
  });
  if (saved === null && updateOnly) throw new ChatGPTPlanError('connection_required');
}

export async function getChatGPTAccess(
  db: PlanKeyMethods,
  userId: string,
  refresh: typeof refreshChatGPTCredential = refreshChatGPTCredential,
): Promise<StoredChatGPTCredential> {
  const credential = await getChatGPTCredential(db, userId);
  if (!credential?.accessToken) throw new ChatGPTPlanError('connection_required');
  if (credential.expiresAt > Date.now() + 60_000) return credential;

  return await lockChatGPTConnection(userId, async () => {
    const current = await getChatGPTCredential(db, userId);
    if (!current?.accessToken) throw new ChatGPTPlanError('connection_required');
    if (current.expiresAt > Date.now() + 60_000) return current;
    try {
      const replacement = { ...current, ...(await refresh(current)) };
      await saveChatGPTCredential(db, userId, replacement, true);
      return replacement;
    } catch (error) {
      if (error instanceof ChatGPTPlanError && error.code === 'authorization_expired') {
        await saveChatGPTCredential(
          db,
          userId,
          {
            ...current,
            accessToken: '',
            refreshToken: '',
            expiresAt: 0,
          },
          true,
        );
      }
      throw error;
    }
  });
}

export async function listChatGPTModels(db: PlanKeyMethods, userId: string): Promise<string[]> {
  let credential;
  try {
    credential = await getChatGPTAccess(db, userId);
  } catch (error) {
    if (
      error instanceof ChatGPTPlanError &&
      (error.code === 'connection_required' || error.code === 'authorization_expired')
    ) {
      return [];
    }
    throw error;
  }
  const response = await fetch(chatGPTResource + '/models', {
    headers: { Authorization: 'Bearer ' + credential.accessToken },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return [];
  const { models } = (await response.json()) as { models: { slug: string; visibility: string }[] };
  return models.filter((entry) => entry.visibility === 'list').map((entry) => entry.slug);
}
