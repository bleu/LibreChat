import { EModelEndpoint, ErrorTypes } from 'librechat-data-provider';
import type { AppConfig, IUser, KeyMethods } from '@librechat/data-schemas';
import type { ChatGPTCredential } from '~/endpoints/chatgpt/oauth.mjs';
import {
  chatGPTResource,
  ChatGPTPlanError,
  refreshChatGPTCredential,
} from '~/endpoints/chatgpt/oauth.mjs';
import { withKeyLock } from '~/utils/keylock';
import { isEnabled } from '~/utils/common';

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

export function resolveChatGPTPlanAccess(
  config: AppConfig | undefined,
  user: Pick<IUser, 'id' | 'email' | 'emailVerified' | 'tenantId'> | undefined,
): { userId: string; tenantId?: string | null; shared?: true } | null {
  if (!user?.id) return null;
  const sharing = config?.config?.chatgptPlanSharing;
  const [localPart, domain, extra] = user.email?.toLowerCase().split('@') ?? [];
  if (
    sharing?.ownerUserId &&
    sharing.domain &&
    user.id !== sharing.ownerUserId &&
    user.emailVerified === true &&
    localPart &&
    extra === undefined &&
    domain === sharing.domain &&
    !isEnabled(process.env.ALLOW_REGISTRATION) &&
    !isEnabled(process.env.ALLOW_SOCIAL_REGISTRATION)
  ) {
    return { userId: sharing.ownerUserId, tenantId: user.tenantId ?? null, shared: true };
  }
  return { userId: user.id };
}

type PlanKeyMethods = Pick<KeyMethods, 'getUserKey' | 'updateUserKey'>;

export async function getChatGPTCredential(
  db: Pick<KeyMethods, 'getUserKey'>,
  userId: string,
  tenantId?: string | null,
): Promise<StoredChatGPTCredential | null> {
  try {
    const value = await db.getUserKey({ userId, name: chatGPTPlanKey, tenantId });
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
  tenantId?: string | null,
): Promise<void> {
  const saved = await db.updateUserKey({
    userId,
    name: chatGPTPlanKey,
    value: JSON.stringify(value),
    updateOnly,
    tenantId,
  });
  if (saved === null && updateOnly) throw new ChatGPTPlanError('connection_required');
}

export async function getChatGPTAccess(
  db: PlanKeyMethods,
  userId: string,
  refresh: typeof refreshChatGPTCredential = refreshChatGPTCredential,
  tenantId?: string | null,
): Promise<StoredChatGPTCredential> {
  const credential = await getChatGPTCredential(db, userId, tenantId);
  if (!credential?.accessToken) throw new ChatGPTPlanError('connection_required');
  if (credential.expiresAt > Date.now() + 60_000) return credential;

  return await lockChatGPTConnection(userId, async () => {
    const current = await getChatGPTCredential(db, userId, tenantId);
    if (!current?.accessToken) throw new ChatGPTPlanError('connection_required');
    if (current.expiresAt > Date.now() + 60_000) return current;
    try {
      const replacement = { ...current, ...(await refresh(current)) };
      await saveChatGPTCredential(db, userId, replacement, true, tenantId);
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
          tenantId,
        );
      }
      throw error;
    }
  });
}

export async function listChatGPTModels(
  db: PlanKeyMethods,
  userId: string,
  tenantId?: string | null,
): Promise<string[]> {
  let credential;
  try {
    credential = await getChatGPTAccess(db, userId, undefined, tenantId);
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
