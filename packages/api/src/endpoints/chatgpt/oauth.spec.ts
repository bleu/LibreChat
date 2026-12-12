import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { chatGPTResource, verifyChatGPTGrant } from '~/endpoints/chatgpt/oauth.mjs';

const issuer = 'https://auth.openai.com';
const clientId = 'oaiapp_test';
const subject = 'test-subject';
const nonce = 'test-nonce';

it('requires both signed tokens to belong to the issued client and the same subject', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const key = { ...(await exportJWK(publicKey)), kid: 'test-key' };
  const fetcher = jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json({ keys: [key] }));
  try {
    const sign = (audience: string, identity: string, claims: Record<string, unknown>) =>
      new SignJWT(claims)
        .setProtectedHeader({ kid: 'test-key', alg: 'RS256' })
        .setIssuer(issuer)
        .setAudience(audience)
        .setSubject(identity)
        .setExpirationTime('10m')
        .sign(privateKey);
    const idToken = await sign(clientId, subject, {
      nonce,
      email: 'fixture@example.test',
      email_verified: true,
    });
    const accessToken = await sign(chatGPTResource, subject, {
      client_id: clientId,
      scope: 'chatgpt.tokens.use.direct',
    });
    const grant = { clientId, idToken, accessToken, refreshToken: 'refresh-fixture' };
    await expect(verifyChatGPTGrant(grant, nonce)).resolves.toMatchObject({ subject, clientId });
    await expect(verifyChatGPTGrant(grant, 'wrong-nonce')).rejects.toMatchObject({
      code: 'invalid_identity',
    });

    const badToken = await sign(chatGPTResource, 'other-person', {
      client_id: clientId,
      scope: 'chatgpt.tokens.use.direct',
    });
    await expect(
      verifyChatGPTGrant({ ...grant, accessToken: badToken }, nonce),
    ).rejects.toMatchObject({
      code: 'ERR_JWT_CLAIM_VALIDATION_FAILED',
    });
  } finally {
    fetcher.mockRestore();
  }
});
