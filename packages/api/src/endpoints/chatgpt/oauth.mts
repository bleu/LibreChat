import { createRemoteJWKSet, jwtVerify } from 'jose';
import { createHash, randomBytes } from 'node:crypto';

export const chatGPTResource: string = 'https://api.openai.com/v1';
const issuer = 'https://auth.openai.com';
const permission = 'chatgpt.tokens.use.direct';
const keys = createRemoteJWKSet(new URL('/.well-known/jwks.json', issuer));

export interface ChatGPTCredential {
  clientId: string;
  email: string;
  subject: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface ChatGPTGrant {
  clientId: string;
  idToken: string;
  accessToken: string;
  refreshToken: string;
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  id_token?: string;
  scope?: string;
}

interface AuthorizationAttempt {
  url: URL;
  complete(callback: URL): Promise<ChatGPTGrant>;
}

export class ChatGPTPlanError extends Error {
  code: string;
  clientId?: string;

  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export function isIssuedChatGPTClientId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[A-Za-z0-9._-]{1,160}$/.test(value) &&
    value !== 'dynamic_agent_client'
  );
}

function hasPlanScope(scope: unknown): boolean {
  return typeof scope === 'string' && scope.split(/\s+/).includes(permission);
}

async function exchange(parameters: Record<string, string>): Promise<TokenResponse> {
  const response = await fetch(issuer + '/api/accounts/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({ ...parameters, resource: chatGPTResource }),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  const result = await response.json();
  if (!response.ok) {
    const retryLogin = [
      'invalid_grant',
      'invalid_refresh_token',
      'token_expired',
      'refresh_token_invalidated',
      'refresh_token_expired',
      'refresh_token_reused',
    ];
    throw new ChatGPTPlanError(
      retryLogin.includes(result.error) ? 'authorization_expired' : 'exchange_failed',
    );
  }
  if (typeof result.access_token !== 'string' || typeof result.refresh_token !== 'string') {
    throw new ChatGPTPlanError('invalid_grant');
  }
  return result;
}

export function beginChatGPTAuthorization({
  callback,
  hostId,
  nonce,
  clientId,
}: {
  callback: string;
  hostId: string;
  nonce: string;
  clientId?: string;
}): AuthorizationAttempt {
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const url = new URL(issuer + '/api/accounts/authorize');
  url.search = new URLSearchParams({
    client_id: clientId ?? 'dynamic_agent_client',
    ...(clientId ? {} : { agent_name_hint: 'LibreChat (Bleu fork)' }),
    ext_agent_host_id: hostId,
    response_type: 'code',
    redirect_uri: callback,
    scope: 'openid profile email offline_access resource.invoke ' + permission,
    resource: chatGPTResource,
    state,
    nonce,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  }).toString();
  return {
    url,
    async complete(returnTo) {
      if (returnTo.searchParams.get('state') !== state || returnTo.searchParams.has('error')) {
        throw new ChatGPTPlanError('authorization_denied');
      }
      const issued = returnTo.searchParams.get('client_id');
      const selected = clientId ?? issued;
      const code = returnTo.searchParams.get('code');
      if (!code || !isIssuedChatGPTClientId(selected) || (issued && issued !== selected)) {
        throw new ChatGPTPlanError('invalid_callback');
      }
      const tokens = await exchange({
        grant_type: 'authorization_code',
        client_id: selected,
        code,
        code_verifier: verifier,
        redirect_uri: callback,
      }).catch((error: unknown) => {
        if (error instanceof ChatGPTPlanError && error.code === 'authorization_expired') {
          error.clientId = selected;
        }
        throw error;
      });
      if (!tokens.id_token || !hasPlanScope(tokens.scope)) {
        throw new ChatGPTPlanError('plan_permission_missing');
      }
      return {
        clientId: selected,
        idToken: tokens.id_token,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
      };
    },
  };
}

async function verifiedAccess(
  accessToken: string,
  clientId: string,
  subject: string,
): Promise<number> {
  const { payload } = await jwtVerify(accessToken, keys, {
    issuer,
    audience: chatGPTResource,
    subject,
    requiredClaims: ['exp'],
  });
  if (payload.client_id !== clientId || !hasPlanScope(payload.scope) || payload.exp == null) {
    throw new ChatGPTPlanError('plan_permission_missing');
  }
  return payload.exp * 1000;
}

export async function verifyChatGPTGrant(
  grant: ChatGPTGrant,
  nonce: string,
): Promise<ChatGPTCredential> {
  const { payload } = await jwtVerify(grant.idToken, keys, {
    issuer,
    audience: grant.clientId,
    requiredClaims: ['exp', 'sub'],
  });
  if (payload.nonce !== nonce || !payload.sub) {
    throw new ChatGPTPlanError('invalid_identity');
  }
  return {
    clientId: grant.clientId,
    email:
      typeof payload.email === 'string' && payload.email_verified === true ? payload.email : '',
    subject: payload.sub,
    accessToken: grant.accessToken,
    refreshToken: grant.refreshToken,
    expiresAt: await verifiedAccess(grant.accessToken, grant.clientId, payload.sub),
  };
}

export async function refreshChatGPTCredential(
  credential: ChatGPTCredential,
): Promise<ChatGPTCredential> {
  const tokens = await exchange({
    grant_type: 'refresh_token',
    client_id: credential.clientId,
    refresh_token: credential.refreshToken,
  });
  return {
    ...credential,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: await verifiedAccess(tokens.access_token, credential.clientId, credential.subject),
  };
}

export async function revokeChatGPTCredential(credential: ChatGPTCredential): Promise<boolean> {
  const response = await fetch(issuer + '/api/accounts/oauth/revoke', {
    method: 'POST',
    body: new URLSearchParams({
      token: credential.refreshToken,
      token_type_hint: 'refresh_token',
      client_id: credential.clientId,
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  return response.ok;
}
