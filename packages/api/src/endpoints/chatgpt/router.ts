import { Router } from 'express';
import { tenantStorage } from '@librechat/data-schemas';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { KeyMethods } from '@librechat/data-schemas';
import type { Request, RequestHandler } from 'express';
import type { ChatGPTGrant } from '~/endpoints/chatgpt/oauth.mjs';
import type { ServerRequest } from '~/types';
import {
  chatGPTPlanEnabled,
  chatGPTPlanKey,
  getChatGPTCredential,
  lockChatGPTConnection,
  resolveChatGPTPlanAccess,
  saveChatGPTCredential,
} from './connection';
import {
  isIssuedChatGPTClientId,
  revokeChatGPTCredential,
  verifyChatGPTGrant,
} from '~/endpoints/chatgpt/oauth.mjs';
import { consumeCacheEntry } from '~/cache/consume';
import { standardCache } from '~/cache';

interface Pairing {
  userId: string;
  tenantId?: string;
  nonce: string;
  previousConnection?: string;
  clientId?: string;
}

interface RouterDependencies {
  db: Pick<KeyMethods, 'getUserKey' | 'updateUserKey' | 'deleteUserKey'>;
  requireJwtAuth: RequestHandler;
  requireSameOrigin: RequestHandler;
  configMiddleware: RequestHandler;
  verifyGrant?: typeof verifyChatGPTGrant;
  revoke?: typeof revokeChatGPTCredential;
  serverHostId?: string;
  isPrincipalActive: (userId: string) => Promise<boolean>;
}

const pairingLifetime = 10 * 60_000;
const pairingId = /^[A-Za-z0-9_-]{43}$/;

function ticketHash(ticket: string): string {
  return createHash('sha256').update(ticket).digest('base64url');
}

function ownerKey(userId: string, tenantId?: string): string {
  return 'owner:' + JSON.stringify([tenantId ?? '', userId]);
}

function isGrant(body: unknown): body is ChatGPTGrant {
  if (!body || typeof body !== 'object') return false;
  const { clientId, idToken, accessToken, refreshToken } = body as Record<string, unknown>;
  return (
    isIssuedChatGPTClientId(clientId) &&
    [idToken, accessToken, refreshToken].every(
      (value) => typeof value === 'string' && value.length > 0 && value.length <= 64_000,
    )
  );
}

function currentUser(req: Request) {
  const user = (req as ServerRequest).user;
  if (!user?.id) throw new Error('ChatGPT plan route requires an authenticated user');
  return user;
}

export function createChatGPTPlanRouter({
  db,
  requireJwtAuth,
  requireSameOrigin,
  configMiddleware,
  verifyGrant = verifyChatGPTGrant,
  revoke = revokeChatGPTCredential,
  serverHostId,
  isPrincipalActive,
}: RouterDependencies): Router {
  const router = Router();
  const pairings = standardCache('chatgpt-plan-pairings', pairingLifetime, undefined, {
    throwOnErrors: true,
  });
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.post('/complete', async (req, res) => {
    const ticket = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    if (!ticket || !pairingId.test(ticket) || !isGrant(req.body)) {
      return void res.status(400).json({ code: 'invalid_pairing' });
    }
    const grant = req.body;
    const cacheKey = ticketHash(ticket);
    const pairing = await pairings.get<Pairing>(cacheKey);
    if (!pairing || (pairing.clientId && pairing.clientId !== grant.clientId)) {
      return void res.status(409).json({ code: 'invalid_pairing' });
    }
    let credential;
    try {
      credential = await verifyGrant(grant, pairing.nonce);
    } catch {
      return void res.status(401).json({ code: 'invalid_grant' });
    }
    const result = await tenantStorage.run(
      { tenantId: pairing.tenantId, userId: pairing.userId },
      () =>
        lockChatGPTConnection(pairing.userId, async () => {
          const owner = ownerKey(pairing.userId, pairing.tenantId);
          if ((await pairings.get(owner)) !== cacheKey) return false;
          const active = await consumeCacheEntry<Pairing>(pairings, cacheKey);
          await pairings.delete(owner);
          if (!active || !(await isPrincipalActive(pairing.userId))) return false;
          const current = await getChatGPTCredential(db, pairing.userId);
          if (
            current?.connectionId !== pairing.previousConnection ||
            (pairing.clientId && credential.subject !== current?.subject)
          )
            return false;
          await saveChatGPTCredential(db, pairing.userId, {
            ...credential,
            connectionId: randomUUID(),
          });
          return true;
        }),
    );
    if (result) res.sendStatus(204);
    else res.status(409).json({ code: 'invalid_pairing' });
  });

  router.use(requireJwtAuth, configMiddleware, (req, res, next) => {
    if (!chatGPTPlanEnabled((req as ServerRequest).config)) return void res.sendStatus(404);
    return next();
  });

  router.get('/', async (req, res) => {
    const access = resolveChatGPTPlanAccess((req as ServerRequest).config, currentUser(req));
    if (!access) return void res.sendStatus(403);
    const credential = await getChatGPTCredential(db, access.userId, access.tenantId);
    res.json({
      ...(access.shared && { shared: true }),
      connection: credential && {
        id: credential.connectionId,
        ...(!access.shared && { email: credential.email }),
        needsReconnect: !credential.accessToken,
      },
    });
  });

  const requirePlanOwner: RequestHandler = (req, res, next) => {
    const access = resolveChatGPTPlanAccess((req as ServerRequest).config, currentUser(req));
    if (!access || access.shared) return void res.status(403).json({ code: 'connection_managed' });
    return next();
  };

  router.post('/start', requireSameOrigin, requirePlanOwner, async (req, res) => {
    const mode = req.body?.mode;
    if (mode !== 'new' && mode !== 'reconnect')
      return void res.status(400).json({ code: 'invalid_pairing' });

    const userId = currentUser(req).id;
    const tenantId = currentUser(req).tenantId ?? undefined;
    const result = await lockChatGPTConnection(userId, async () => {
      const current = await getChatGPTCredential(db, userId);
      if (mode === 'reconnect' && !current) return null;
      const ticket = randomBytes(32).toString('base64url');
      const nonce = randomBytes(32).toString('base64url');
      const clientId = mode === 'reconnect' ? current?.clientId : undefined;
      const owner = ownerKey(userId, tenantId);
      const previousTicket = await pairings.get<string>(owner);
      if (previousTicket) await pairings.delete(previousTicket);
      const key = ticketHash(ticket);
      const pairing: Pairing = {
        userId,
        tenantId,
        nonce,
        previousConnection: current?.connectionId,
        clientId,
      };
      await pairings.set(key, pairing);
      await pairings.set(owner, key);
      return { ticket, nonce, clientId, hostId: clientId ? serverHostId : undefined };
    });
    if (result) res.json(result);
    else res.status(409).json({ code: 'connection_required' });
  });

  router.post('/cancel', requireSameOrigin, requirePlanOwner, async (req, res) => {
    const ticket: unknown = req.body?.ticket;
    if (typeof ticket !== 'string' || !pairingId.test(ticket)) {
      return void res.status(400).json({ code: 'invalid_pairing' });
    }
    const key = ticketHash(ticket);
    const userId = currentUser(req).id;
    await lockChatGPTConnection(userId, async () => {
      const pairing = await pairings.get<Pairing>(key);
      if (
        pairing &&
        pairing.userId === userId &&
        pairing.tenantId === (currentUser(req).tenantId ?? undefined)
      ) {
        await consumeCacheEntry<Pairing>(pairings, key);
        const owner = ownerKey(userId, pairing.tenantId);
        if ((await pairings.get(owner)) === key) await pairings.delete(owner);
      }
    });
    res.sendStatus(204);
  });

  router.delete('/', requireSameOrigin, requirePlanOwner, async (req, res) => {
    const userId = currentUser(req).id;
    const revoked = await lockChatGPTConnection(userId, async () => {
      const owner = ownerKey(userId, currentUser(req).tenantId ?? undefined);
      const outstanding = await pairings.get<string>(owner);
      if (outstanding) {
        await pairings.delete(outstanding);
        await pairings.delete(owner);
      }
      const current = await getChatGPTCredential(db, userId);
      if (!current) return true;
      await db.deleteUserKey({ userId, name: chatGPTPlanKey });
      if (!current.refreshToken) return true;
      return await revoke(current).catch(() => false);
    });
    res.json({ revoked });
  });

  return router;
}
