import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import lockfile from 'proper-lockfile';

export const CHATGPT_PLAN_URL = 'https://api.openai.com/v1';
export const CHATGPT_USAGE = 'https://chatgpt.com/settings/usage';
export const CHATGPT_PLAN_DIRECTORY = join(homedir(), '.config', 'librechat', 'chatgpt-plan');

const issuer = 'https://auth.openai.com';
const audiences = 'chatgpt.tokens.use.direct';
const dynamicClient = 'dynamic_agent_client';
const jwks = createRemoteJWKSet(new URL('/.well-known/jwks.json', issuer));
const terminalRefreshErrors = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
]);

type Tokens = {
  access: string;
  refresh: string;
  expiresAt: number;
};

type Registration = {
  clientId: string;
  subject: string;
  email: string;
  tokens?: Tokens;
};

type State = {
  hostId: string;
  pendingClientId?: string;
  registration?: Registration;
};

class PlanError extends Error {
  requestId?: string;
}

export function createChatGPTPlan(
  directory: string,
  ownerId: string,
  { fetch: request = fetch, keys = jwks } = {},
) {
  if (!/^[a-f0-9]{24}$/.test(ownerId)) {
    throw new PlanError('invalid_local_owner');
  }
  const path = join(directory, ownerId + '.json');

  async function store(state: State) {
    const temporary = path + '.' + randomUUID();
    await writeFile(temporary, JSON.stringify(state), { mode: 0o600, flag: 'wx' });
    await rename(temporary, path);
  }

  async function locked<T>(operation: (state: State) => Promise<T>) {
    await mkdir(directory, { mode: 0o700, recursive: true });
    const local = await stat(directory);
    if (
      (local.mode & 0o077) !== 0 ||
      local.uid !== process.getuid?.() ||
      (await realpath(directory)) !== directory
    ) {
      throw new PlanError('unsafe_credential_directory');
    }
    const release = await lockfile.lock(path, {
      realpath: false,
      retries: { retries: 10, maxTimeout: 1000 },
    });
    try {
      let state: State;
      try {
        const saved = await stat(path);
        if (
          (saved.mode & 0o077) !== 0 ||
          saved.uid !== process.getuid?.() ||
          (await realpath(path)) !== path
        ) {
          throw new PlanError('unsafe_credential_file');
        }
        state = JSON.parse(await readFile(path, 'utf8')) as State;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw error;
        }
        state = { hostId: 'urn:uuid:' + randomUUID() };
        await store(state);
      }
      return await operation(state);
    } finally {
      await release();
    }
  }

  async function exchange(parameters: Record<string, string>, requirePlan: boolean) {
    const response = await request(issuer + '/api/accounts/oauth/token', {
      method: 'POST',
      body: new URLSearchParams({ ...parameters, resource: CHATGPT_PLAN_URL }),
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
    });
    const body = await response.json();
    if (!response.ok) {
      const code = body?.error;
      const error = new PlanError(
        terminalRefreshErrors.has(code) || code === 'invalid_client'
          ? code
          : 'token_exchange_failed',
      );
      const requestId = response.headers.get('x-request-id');
      if (requestId && /^[\w-]{1,128}$/.test(requestId)) {
        error.requestId = requestId;
      }
      throw error;
    }
    if (
      (requirePlan || body.scope !== undefined) &&
      !body.scope?.split(/\s+/).includes(audiences)
    ) {
      throw new PlanError('chatgpt_plan_permission_missing');
    }
    if (
      typeof body.access_token !== 'string' ||
      typeof body.refresh_token !== 'string' ||
      typeof body.expires_in !== 'number' ||
      body.expires_in <= 0
    ) {
      throw new PlanError('invalid_token_response');
    }
    return {
      idToken: body.id_token,
      tokens: {
        access: body.access_token,
        refresh: body.refresh_token,
        expiresAt: Date.now() + body.expires_in * 1000,
      },
    };
  }

  async function accessToken() {
    return locked(async (state) => {
      const registration = state.registration;
      if (!registration?.tokens) {
        throw new PlanError('connect_chatgpt_plan');
      }
      if (registration.tokens.expiresAt > Date.now() + 60_000) {
        return registration.tokens.access;
      }
      try {
        const { tokens } = await exchange(
          {
            grant_type: 'refresh_token',
            client_id: registration.clientId,
            refresh_token: registration.tokens.refresh,
          },
          false,
        );
        registration.tokens = tokens;
        await store(state);
        return tokens.access;
      } catch (error) {
        if (
          error instanceof PlanError &&
          (terminalRefreshErrors.has(error.message) ||
            error.message === 'chatgpt_plan_permission_missing')
        ) {
          delete registration.tokens;
          await store(state);
          throw new PlanError('reconnect_chatgpt_plan');
        }
        throw error;
      }
    });
  }

  function authenticatedRequest(
    pathname: '/models' | '/responses',
    token: string,
    init?: RequestInit,
  ) {
    return request(CHATGPT_PLAN_URL + pathname, {
      ...init,
      redirect: 'error',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    });
  }

  return {
    async begin(redirect: string) {
      const { hostId, registration, pendingClientId } = await locked(async (state) => state);
      const savedClientId = registration?.clientId ?? pendingClientId;
      const state = randomBytes(32).toString('base64url');
      const nonce = randomBytes(32).toString('base64url');
      const verifier = randomBytes(32).toString('base64url');
      const url = new URL(issuer + '/api/accounts/authorize');
      url.search = new URLSearchParams({
        client_id: savedClientId ?? dynamicClient,
        ...(savedClientId ? {} : { agent_name_hint: 'LibreChat (Bleu fork)' }),
        ext_agent_host_id: hostId,
        response_type: 'code',
        redirect_uri: redirect,
        scope: 'openid profile email offline_access resource.invoke ' + audiences,
        resource: CHATGPT_PLAN_URL,
        state,
        nonce,
        code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      }).toString();
      let consumed = false;
      const expiresAt = Date.now() + 10 * 60_000;

      return {
        url,
        async complete(callback: URL) {
          if (consumed || Date.now() > expiresAt || callback.searchParams.get('state') !== state) {
            throw new PlanError('invalid_callback');
          }
          consumed = true;
          if (callback.searchParams.get('error')) {
            const error = callback.searchParams.get('error');
            throw new PlanError(
              error === 'invalid_client' || error === 'access_denied'
                ? error
                : 'authorization_failed',
            );
          }
          const code = callback.searchParams.get('code');
          const issuedId = callback.searchParams.get('client_id');
          const clientId = savedClientId ?? issuedId;
          if (!code) {
            throw new PlanError('missing_authorization_code');
          }
          if (!clientId || clientId === dynamicClient) {
            throw new PlanError('missing_client_registration');
          }
          if (issuedId && clientId !== issuedId) {
            throw new PlanError('chatgpt_client_mismatch');
          }
          await locked(async (current) => {
            const existingClient = current.registration?.clientId ?? current.pendingClientId;
            if (existingClient && existingClient !== clientId) {
              throw new PlanError('chatgpt_client_mismatch');
            }
            if (!existingClient) {
              await store({ ...current, pendingClientId: clientId });
            }
          });
          const result = await exchange(
            {
              grant_type: 'authorization_code',
              client_id: clientId,
              code,
              code_verifier: verifier,
              redirect_uri: redirect,
            },
            true,
          );
          const { payload } = await jwtVerify(result.idToken, keys, {
            issuer,
            audience: clientId,
            requiredClaims: ['exp', 'sub', 'nonce', 'email'],
          });
          if (payload.nonce !== nonce || typeof payload.email !== 'string' || !payload.sub) {
            throw new PlanError('identity_verification_failed');
          }
          const subject = payload.sub;
          const email = payload.email;
          await locked(async (current) => {
            const previous = current.registration;
            if (previous && (previous.clientId !== clientId || previous.subject !== subject)) {
              throw new PlanError('chatgpt_account_mismatch');
            }
            await store({
              hostId: current.hostId,
              registration: { clientId, subject, email, tokens: result.tokens },
            });
          });
        },
      };
    },

    async disconnect() {
      return locked(async (state) => {
        const registration = state.registration;
        if (!registration?.tokens) {
          if (state.pendingClientId && !registration) {
            await store({ hostId: state.hostId });
          }
          return true;
        }
        const response = await request(issuer + '/api/accounts/oauth/revoke', {
          method: 'POST',
          body: new URLSearchParams({
            token: registration.tokens.refresh,
            token_type_hint: 'refresh_token',
            client_id: registration.clientId,
          }),
          signal: AbortSignal.timeout(15_000),
          redirect: 'error',
        }).catch(() => undefined);
        delete registration.tokens;
        await store(state);
        return response?.status === 200;
      });
    },

    async models() {
      const response = await authenticatedRequest('/models', await accessToken());
      if (!response.ok) {
        throw new PlanError('chatgpt_model_catalog_unavailable');
      }
      const { models } = (await response.json()) as {
        models: { slug: string; display_name: string; visibility: string }[];
      };
      return models
        .filter((model) => model.visibility === 'list')
        .map(({ slug, display_name }) => ({
          slug,
          name: display_name,
        }));
    },

    request: authenticatedRequest,
    accessToken,
  };
}

const unsupportedFields = [
  'background',
  'conversation',
  'max_output_tokens',
  'max_tool_calls',
  'metadata',
  'moderation',
  'multi_agent',
  'previous_response_id',
  'prompt',
  'prompt_cache_retention',
  'safety_identifier',
  'temperature',
  'top_logprobs',
  'top_p',
  'truncation',
  'user',
];

type PlanInput = { type?: string; role?: string };
type PlanTool = {
  type: string;
  name?: string;
  defer_loading?: boolean;
  allowed_callers?: string[];
};

export function createChatGPTPlanFetch(
  ownerId: string,
  plan = createChatGPTPlan(CHATGPT_PLAN_DIRECTORY, ownerId),
): (resource: string | URL | Request, init?: RequestInit) => Promise<Response> {
  return async (resource, init) => {
    const req = new Request(resource, init);
    if (req.url !== CHATGPT_PLAN_URL + '/responses' || req.method !== 'POST') {
      throw new PlanError('unsupported_plan_request');
    }
    const body = (await req.json()) as Record<string, unknown>;
    if (!Array.isArray(body.input)) {
      throw new PlanError('unsupported_plan_input');
    }

    const tools = (body.tools ?? []) as PlanTool[];
    const functions = tools.filter(({ type }) => type === 'function' || type === 'custom');
    const providerTools = tools.filter(({ type }) => type === 'web_search');
    if (
      providerTools.length + functions.length !== tools.length ||
      functions.some(
        ({ defer_loading, allowed_callers }) =>
          defer_loading || allowed_callers?.includes('programmatic'),
      )
    ) {
      throw new PlanError('unsupported_plan_tool');
    }

    const input = (body.input as PlanInput[]).map((item) =>
      item.role === 'system' ? { ...item, role: 'developer' } : item,
    );
    if (functions.length) {
      input.unshift({ type: 'additional_tools', role: 'developer', tools: functions } as PlanInput);
    }
    for (const field of unsupportedFields) {
      delete body[field];
    }
    delete body.tools;
    if (providerTools.length) {
      body.tools = providerTools;
    }
    return plan.request('/responses', await plan.accessToken(), {
      method: 'POST',
      signal: req.signal,
      body: JSON.stringify({ ...body, input, store: false, stream: true }),
    });
  };
}
