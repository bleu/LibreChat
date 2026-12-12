import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createChatGPTPlan } from '../packages/api/src/endpoints/openai/chatgptPlan.mts';

test('registers from the loopback callback and refuses a callback bound to another attempt', async (t) => {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'librechat-plan-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const plan = createChatGPTPlan(directory, '0123456789abcdef01234567', {
    fetch: async () => assert.fail('An invalid callback must never reach token exchange'),
  });

  const redirect = 'http://127.0.0.1:37418/auth/callback';
  const attempt = await plan.begin(redirect);
  assert.equal(attempt.url.origin, 'https://auth.openai.com');
  assert.equal(attempt.url.searchParams.get('client_id'), 'dynamic_agent_client');
  assert.equal(attempt.url.searchParams.get('redirect_uri'), redirect);
  assert.equal(attempt.url.searchParams.get('code_challenge_method'), 'S256');
  assert.match(attempt.url.searchParams.get('scope'), /chatgpt\.tokens\.use\.direct/);
  assert.match(attempt.url.searchParams.get('ext_agent_host_id'), /^urn:uuid:/);
  assert.equal((await stat(directory)).mode & 0o777, 0o700);
  await assert.rejects(
    attempt.complete(new URL(redirect + '?state=wrong&code=example&client_id=oaiapp_example')),
    /invalid_callback/,
  );
});

test('sends a stateless turn with local tool output using only the authorized bearer', async (t) => {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'librechat-plan-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { generateKeyPair, SignJWT } = await import('jose');
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const { createChatGPTPlanFetch } = await import(
    '../packages/api/src/endpoints/openai/chatgptPlan.mts'
  );
  let idToken;
  const ownerId = '0123456789abcdef01234567';
  const fetch = async (url, options) => {
    if (url === 'https://auth.openai.com/api/accounts/oauth/token') {
      assert.equal(options.body.get('client_id'), 'oaiapp_fixture');
      return Response.json({
        id_token: idToken,
        access_token: 'fixture-plan-access',
        refresh_token: 'fixture-refresh',
        expires_in: 3600,
        scope: 'chatgpt.tokens.use.direct',
      });
    }
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(options.headers.authorization, 'Bearer fixture-plan-access');
    const payload = JSON.parse(options.body);
    assert.deepEqual(payload, {
      model: 'fixture-model',
      store: false,
      stream: true,
      input: [
        {
          type: 'additional_tools',
          role: 'developer',
          tools: [{ type: 'function', name: 'get_test_receipt' }],
        },
        { role: 'developer', content: 'Use the tool.' },
        { type: 'function_call', call_id: 'call_1', name: 'get_test_receipt', arguments: '{}' },
        { type: 'function_call_output', call_id: 'call_1', output: 'LC-fixture' },
      ],
    });
    return new Response('data: {"type":"response.completed"}\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    });
  };
  const plan = createChatGPTPlan(directory, ownerId, { fetch, keys: async () => publicKey });
  const redirect = 'http://127.0.0.1:37418/auth/callback';
  const attempt = await plan.begin(redirect);
  idToken = await new SignJWT({
    email: 'fixture@example.test',
    nonce: attempt.url.searchParams.get('nonce'),
  })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer('https://auth.openai.com')
    .setAudience('oaiapp_fixture')
    .setSubject('fixture-user')
    .setExpirationTime('1h')
    .sign(privateKey);
  const callback = new URL(redirect);
  callback.search = new URLSearchParams({
    state: attempt.url.searchParams.get('state'),
    code: 'fixture-code',
    client_id: 'oaiapp_fixture',
  });
  await attempt.complete(callback);

  const send = createChatGPTPlanFetch(ownerId, plan);
  const response = await send('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { authorization: 'Bearer dummy' },
    body: JSON.stringify({
      model: 'fixture-model',
      store: true,
      stream: false,
      previous_response_id: 'unsupported',
      max_output_tokens: 123,
      user: 'local-owner',
      input: [
        { role: 'system', content: 'Use the tool.' },
        { type: 'function_call', call_id: 'call_1', name: 'get_test_receipt', arguments: '{}' },
        { type: 'function_call_output', call_id: 'call_1', output: 'LC-fixture' },
      ],
      tools: [{ type: 'function', name: 'get_test_receipt' }],
    }),
  });
  assert.match(await response.text(), /response.completed/);
  await assert.rejects(
    send('https://example.test/v1/responses', { method: 'POST' }),
    /unsupported_plan_request/,
  );
  assert.equal((await stat(join(directory, ownerId + '.json'))).mode & 0o777, 0o600);
});

test('serializes rotation for concurrent requests and stops using the plan after disconnect', async (t) => {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'librechat-plan-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { generateKeyPair, SignJWT } = await import('jose');
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  let idToken;
  let refreshes = 0;
  const plan = createChatGPTPlan(directory, '0123456789abcdef01234567', {
    keys: async () => publicKey,
    fetch: async (url, init) => {
      if (url.endsWith('/oauth/revoke')) {
        assert.equal(init.body.get('token'), 'rotated-refresh');
        return new Response(null, { status: 200 });
      }
      if (url.endsWith('/oauth/token')) {
        if (init.body.get('grant_type') === 'refresh_token') {
          refreshes++;
          assert.equal(init.body.get('refresh_token'), 'initial-refresh');
          return Response.json({
            access_token: 'rotated-access',
            refresh_token: 'rotated-refresh',
            expires_in: 3600,
          });
        }
        return Response.json({
          id_token: idToken,
          access_token: 'initial-access',
          refresh_token: 'initial-refresh',
          expires_in: 1,
          scope: 'chatgpt.tokens.use.direct',
        });
      }
      assert.equal(init.headers.authorization, 'Bearer rotated-access');
      return Response.json({
        models: [{ slug: 'model', display_name: 'Model', visibility: 'list' }],
      });
    },
  });
  const callback = new URL('http://127.0.0.1:37418/auth/callback');
  const attempt = await plan.begin(callback.href);
  idToken = await new SignJWT({
    email: 'fixture@example.test',
    nonce: attempt.url.searchParams.get('nonce'),
  })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer('https://auth.openai.com')
    .setAudience('oaiapp_fixture')
    .setSubject('fixture-user')
    .setExpirationTime('1h')
    .sign(privateKey);
  callback.search = new URLSearchParams({
    state: attempt.url.searchParams.get('state'),
    code: 'fixture-code',
    client_id: 'oaiapp_fixture',
  });
  await attempt.complete(callback);
  await Promise.all([plan.models(), plan.models()]);
  assert.equal(refreshes, 1);
  assert.equal(await plan.disconnect(), true);
  await assert.rejects(plan.models(), /connect_chatgpt_plan/);
  const reauthorization = await plan.begin('http://127.0.0.1:37418/auth/callback');
  assert.equal(reauthorization.url.searchParams.get('client_id'), 'oaiapp_fixture');
});

test('reuses the issued client after invalid_grant and requests a fresh authorization code', async (t) => {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'librechat-plan-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const ownerId = '0123456789abcdef01234567';
  const redirect = 'http://127.0.0.1:37418/auth/callback';
  const issuedClient = 'oaiapp_fixture';
  const plan = createChatGPTPlan(directory, ownerId, {
    fetch: async (_url, { body }) => {
      assert.equal(body.get('client_id'), issuedClient);
      assert.equal(body.get('code'), 'expired-fixture-code');
      return Response.json({ error: 'invalid_grant' }, { status: 400 });
    },
  });
  const initial = await plan.begin(redirect);
  const callback = new URL(redirect);
  callback.search = new URLSearchParams({
    state: initial.url.searchParams.get('state'),
    code: 'expired-fixture-code',
    client_id: issuedClient,
  });
  await assert.rejects(initial.complete(callback), /invalid_grant/);
  await assert.rejects(initial.complete(callback), /invalid_callback/);

  const restarted = createChatGPTPlan(directory, ownerId);
  const retry = await restarted.begin(redirect);
  assert.equal(retry.url.searchParams.get('client_id'), issuedClient);
  assert.equal(retry.url.searchParams.has('agent_name_hint'), false);
  for (const field of ['state', 'nonce', 'code_challenge']) {
    assert.notEqual(retry.url.searchParams.get(field), initial.url.searchParams.get(field));
  }
  await assert.rejects(restarted.models(), /connect_chatgpt_plan/);
});
