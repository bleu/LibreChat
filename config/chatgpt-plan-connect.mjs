import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  beginChatGPTAuthorization,
  ChatGPTPlanError,
  isIssuedChatGPTClientId,
  verifyChatGPTGrant,
} from '../packages/api/src/endpoints/chatgpt/oauth.mts';

const origin = 'http://127.0.0.1:37425';
const callback = origin + '/auth/callback';
const localId = /^[A-Za-z0-9_-]{43}$/;

async function installationId() {
  const dir = join(homedir(), '.config', 'librechat', 'chatgpt-connector');
  await mkdir(dir, { mode: 0o700, recursive: true });
  const metadata = await lstat(dir);
  if (
    metadata.uid !== process.getuid() ||
    (metadata.mode & 0o077) !== 0 ||
    (await realpath(dir)) !== dir
  ) {
    throw new Error('The connector needs a private local configuration directory.');
  }
  const path = join(dir, 'host-id');
  try {
    await writeFile(path, 'urn:uuid:' + randomUUID(), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const hostId = (await readFile(path, 'utf8')).trim();
  if (!/^urn:uuid:[a-f0-9-]{36}$/.test(hostId))
    throw new Error('Invalid connector host identifier.');
  return hostId;
}

function destination(value) {
  const target = new URL(value);
  if (
    target.username ||
    target.password ||
    target.search ||
    target.hash ||
    (target.protocol !== 'https:' &&
      !(target.protocol === 'http:' && target.hostname === '127.0.0.1'))
  ) {
    throw new Error('Give the connector the HTTPS LibreChat address or local http://127.0.0.1.');
  }
  return target.href.replace(/\/$/, '') + '/api/chatgpt-plan';
}

async function readPairing(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 2048) throw new Error('Invalid request.');
  }
  return JSON.parse(body);
}

const receiver = destination(process.argv[2]);
const trustedOrigin = new URL(receiver).origin;
const hostId = await installationId();
const attempts = new Map();
const launches = new Map();

function start(res, { ticket, nonce, clientId, hostId: remoteHost }, recovery = false) {
  const attempt = beginChatGPTAuthorization({
    callback,
    hostId: remoteHost ?? hostId,
    nonce,
    clientId,
  });
  const state = attempt.url.searchParams.get('state');
  const browserProof = randomBytes(32).toString('base64url');
  attempts.set(state, { attempt, ticket, nonce, recovery, browserProof, hostId: remoteHost });
  setTimeout(() => attempts.delete(state), 10 * 60_000).unref();
  res.setHeader(
    'Set-Cookie',
    `lc-plan-${state}=${browserProof}; HttpOnly; SameSite=Lax; Path=/auth/callback; Max-Age=600`,
  );
  return attempt.url.href;
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  if (req.headers.host !== new URL(origin).host) return res.writeHead(400).end();
  const url = new URL(req.url, origin);
  if (url.pathname === '/start') {
    if (req.headers.origin !== trustedOrigin) return res.writeHead(403).end();
    res.setHeader('Access-Control-Allow-Origin', trustedOrigin);
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'POST');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      return res.writeHead(204).end();
    }
    if (
      req.method !== 'POST' ||
      req.headers['content-type']?.split(';')[0] !== 'application/json'
    ) {
      return res.writeHead(400).end();
    }
    try {
      const pairing = await readPairing(req);
      if (
        pairing.server !== receiver ||
        typeof pairing.ticket !== 'string' ||
        !localId.test(pairing.ticket) ||
        typeof pairing.nonce !== 'string' ||
        !localId.test(pairing.nonce) ||
        (pairing.hostId && !/^urn:uuid:[a-f0-9-]{36}$/.test(pairing.hostId)) ||
        (pairing.clientId && !isIssuedChatGPTClientId(pairing.clientId))
      )
        return res.writeHead(400).end();
      const launch = randomBytes(32).toString('base64url');
      launches.set(launch, pairing);
      setTimeout(() => launches.delete(launch), 60_000).unref();
      return res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ launch }));
    } catch {
      return res.writeHead(400).end();
    }
  }
  if (req.method === 'GET' && url.pathname === '/continue') {
    const launch = url.searchParams.get('launch');
    const pairing = launches.get(launch);
    launches.delete(launch);
    if (!pairing) return res.writeHead(400).end('Start the connection again in LibreChat.');
    return res.writeHead(303, { Location: start(res, pairing) }).end();
  }
  if (req.method === 'GET' && url.pathname === '/auth/callback') {
    const state = url.searchParams.get('state');
    const pending = state ? attempts.get(state) : undefined;
    if (
      !pending ||
      !req.headers.cookie?.split('; ').includes(`lc-plan-${state}=${pending.browserProof}`)
    ) {
      return res.writeHead(400).end('This sign-in attempt does not match your browser.');
    }
    attempts.delete(state);
    res.setHeader(
      'Set-Cookie',
      `lc-plan-${state}=; HttpOnly; SameSite=Lax; Path=/auth/callback; Max-Age=0`,
    );
    try {
      const grant = await pending.attempt.complete(url);
      await verifyChatGPTGrant(grant, pending.nonce);
      const result = await fetch(receiver + '/complete', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + pending.ticket, 'Content-Type': 'application/json' },
        body: JSON.stringify(grant),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
      if (!result.ok)
        return res
          .writeHead(400)
          .end('The server could not save this connection. Start again from LibreChat.');
      return res
        .writeHead(200)
        .end('ChatGPT plan connected. Return to LibreChat and choose a ChatGPT Plan model.');
    } catch (error) {
      if (error instanceof ChatGPTPlanError && error.clientId && !pending.recovery) {
        const retry = start(res, { ...pending, clientId: error.clientId }, true);
        return res.writeHead(303, { Location: retry }).end();
      }
      return res
        .writeHead(400)
        .end('ChatGPT authorization did not complete. Start again from LibreChat.');
    }
  }
  return res.writeHead(404).end();
});

server.listen(37425, '127.0.0.1', () => {
  console.log('ChatGPT connector ready. Open the OpenAI settings in LibreChat.');
});
