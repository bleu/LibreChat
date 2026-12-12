import { createServer } from 'node:http';
import {
  CHATGPT_PLAN_DIRECTORY,
  CHATGPT_USAGE,
  createChatGPTPlan,
} from '../packages/api/src/endpoints/openai/chatgptPlan.mts';

const signInErrors = new Set([
  'invalid_callback',
  'invalid_client',
  'access_denied',
  'missing_authorization_code',
  'missing_client_registration',
  'chatgpt_client_mismatch',
  'chatgpt_plan_permission_missing',
  'chatgpt_account_mismatch',
  'invalid_grant',
  'identity_verification_failed',
  'authorization_failed',
]);

async function main() {
  const operation = process.argv[2];
  const plan = createChatGPTPlan(CHATGPT_PLAN_DIRECTORY, process.env.CHATGPT_PLAN_OWNER_ID);
  if (operation === 'models') {
    for (const model of await plan.models()) {
      console.log(model.slug, model.name);
    }
    return;
  }
  if (operation === 'disconnect') {
    const revoked = await plan.disconnect();
    console.log(
      revoked
        ? 'ChatGPT disconnected.'
        : 'Local credentials removed. Revoke access in ' + CHATGPT_USAGE,
    );
    return;
  }
  if (operation !== 'connect') {
    throw new Error('Use connect, models or disconnect.');
  }

  const origin = 'http://127.0.0.1:37418';
  const callback = origin + '/auth/callback';
  const attempts = new Map();
  let connected = false;

  async function begin(canRetry) {
    const attempt = await plan.begin(callback);
    const state = attempt.url.searchParams.get('state');
    attempts.set(state, { attempt, canRetry });
    setTimeout(() => attempts.delete(state), 10 * 60_000).unref();
    return attempt.url.href;
  }

  const server = createServer(async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader(
      'content-security-policy',
      "default-src 'none'; frame-ancestors 'none'; form-action 'self' https://auth.openai.com",
    );
    res.setHeader('x-content-type-options', 'nosniff');
    if (req.headers.host !== '127.0.0.1:37418') {
      res.writeHead(400).end();
      return;
    }
    const url = new URL(req.url, origin);
    if (req.method === 'GET' && url.pathname === '/') {
      res.setHeader('referrer-policy', 'same-origin');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html>
<title>Connect ChatGPT to LibreChat</title>
<main>
<h1>Connect ChatGPT to LibreChat</h1>
<p>Connect your own eligible ChatGPT Plus or Pro account to use your plan in this local LibreChat instance.</p>
<p>Prompts and tool results needed for inference are sent to OpenAI. Credentials are stored under your local account.</p>
<form method="post" action="/connect"><button>Continue with ChatGPT</button></form>
<p><a href="${CHATGPT_USAGE}">Manage ChatGPT plan usage</a></p>
</main>`);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/connect' && req.headers.origin === origin) {
      try {
        res.writeHead(303, { location: await begin(true) }).end();
      } catch {
        res.writeHead(303, { location: '/failed' }).end();
      }
      return;
    }
    if (req.method === 'GET' && url.pathname === '/auth/callback') {
      const state = url.searchParams.get('state');
      const pending = attempts.get(state);
      attempts.delete(state);
      try {
        if (!pending) {
          throw new Error('invalid_callback');
        }
        await pending.attempt.complete(url);
        connected = true;
        console.log('ChatGPT plan permission granted and identity verified.');
        res.writeHead(303, { location: '/connected' }).end();
      } catch (error) {
        const code = signInErrors.has(error.message) ? error.message : 'authorization_failed';
        console.error('ChatGPT sign-in status:', code, error.requestId ?? '');
        if (code === 'invalid_grant' && pending?.canRetry) {
          const next = await begin(false).catch(() => null);
          if (next) {
            res.writeHead(303, { location: next }).end();
            return;
          }
        }
        res.writeHead(303, { location: '/failed?status=' + code }).end();
      }
      return;
    }
    if (req.method === 'GET' && url.pathname === '/connected' && connected) {
      res
        .writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
        .end('ChatGPT plan connected. You can return to LibreChat.');
      return;
    }
    if (req.method === 'GET' && url.pathname === '/failed') {
      const code = url.searchParams.get('status');
      const reason = signInErrors.has(code) ? ` (${code})` : '';
      res
        .writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
        .end(`ChatGPT sign-in failed${reason}. Go back to the local sign-in page to try again.`);
      return;
    }
    res.writeHead(404).end();
  });

  server.listen(37418, '127.0.0.1', () => console.log('Open ' + origin + ' to connect ChatGPT.'));
}

main().catch(() => {
  console.error(
    'ChatGPT plan command failed. Check the local owner and whether the plan is connected.',
  );
  process.exitCode = 1;
});
