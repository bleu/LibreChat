import { ErrorTypes } from 'librechat-data-provider';
import type { StoredChatGPTCredential } from './connection';
import { ChatGPTPlanError } from '~/endpoints/chatgpt/oauth.mjs';
import { getChatGPTAccess } from './connection';

const expired: StoredChatGPTCredential = {
  clientId: 'oaiapp_test',
  email: 'test@example.test',
  subject: 'subject',
  accessToken: 'expired-access',
  refreshToken: 'initial-refresh',
  expiresAt: Date.now() - 1,
  connectionId: 'connection',
};

function fixture() {
  let stored = expired;
  const db = {
    getUserKey: jest.fn(async () => JSON.stringify(stored)),
    updateUserKey: jest.fn(async ({ value }) => {
      stored = JSON.parse(value);
    }),
  };
  return { db, current: () => stored };
}

it('rotates the refresh token only once across concurrent turns', async () => {
  const { db } = fixture();
  const refresh = jest.fn(async () => ({
    ...expired,
    accessToken: 'new-access',
    refreshToken: 'new-refresh',
    expiresAt: Date.now() + 3600_000,
  }));

  const results = await Promise.all([
    getChatGPTAccess(db, 'user1', refresh),
    getChatGPTAccess(db, 'user1', refresh),
  ]);

  expect(results.map((credential) => credential.accessToken)).toEqual(['new-access', 'new-access']);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(db.updateUserKey).toHaveBeenCalledTimes(1);
});

it('preserves the account identity for reconnect after revocation', async () => {
  const { db, current } = fixture();
  const refresh = jest.fn().mockRejectedValue(new ChatGPTPlanError('authorization_expired'));

  await expect(getChatGPTAccess(db, 'user2', refresh)).rejects.toMatchObject({
    code: 'authorization_expired',
  });
  expect(current()).toMatchObject({ clientId: 'oaiapp_test', accessToken: '', refreshToken: '' });
  await expect(getChatGPTAccess(db, 'user2', refresh)).rejects.toMatchObject({
    code: 'connection_required',
  });
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('treats absence of a user credential as an unconnected account', async () => {
  const { db } = fixture();
  db.getUserKey.mockRejectedValueOnce(new Error(JSON.stringify({ type: ErrorTypes.NO_USER_KEY })));

  await expect(getChatGPTAccess(db, 'other-user')).rejects.toMatchObject({
    code: 'connection_required',
  });
  expect(db.updateUserKey).not.toHaveBeenCalled();
});
