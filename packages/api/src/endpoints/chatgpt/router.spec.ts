import express from 'express';
import request from 'supertest';
import { ErrorTypes } from 'librechat-data-provider';
import { tenantStorage } from '@librechat/data-schemas';
import type { RequestHandler } from 'express';
import type { ServerRequest } from '~/types';
import { createChatGPTPlanRouter } from './router';

const grant = {
  clientId: 'oaiapp_test',
  idToken: 'signed-fixture',
  accessToken: 'fixture-access',
  refreshToken: 'fixture-refresh',
};

function fixture() {
  const values = new Map<string, string>();
  const user = (owner: string) => ({ id: owner, tenantId: 'tenant-' + owner });
  const authenticate: RequestHandler = (req, res, next) => {
    const who = req.get('x-test-user');
    if (!who) return void res.sendStatus(401);
    Object.assign(req, { user: user(who) });
    return next();
  };
  const config: RequestHandler = (req, _res, next) => {
    Object.assign(req, { config: { endpoints: { custom: [{ chatgptPlan: true }] } } });
    const principal = (req as ServerRequest).user!;
    tenantStorage.run({ tenantId: principal.tenantId, userId: principal.id }, next);
  };
  const storageKey = (userId: string) => tenantStorage.getStore()?.tenantId + ':' + userId;
  const db = {
    getUserKey: jest.fn(async ({ userId }) => {
      const value = values.get(storageKey(userId));
      if (!value) throw new Error(JSON.stringify({ type: ErrorTypes.NO_USER_KEY }));
      return value;
    }),
    updateUserKey: jest.fn(async ({ userId, value }) => values.set(storageKey(userId), value)),
    deleteUserKey: jest.fn(async ({ userId }) => values.delete(storageKey(userId))),
  };
  const verifyGrant = jest.fn(async () => ({
    clientId: grant.clientId,
    subject: 'signed-subject',
    email: 'user@example.test',
    accessToken: grant.accessToken,
    refreshToken: grant.refreshToken,
    expiresAt: Date.now() + 3600_000,
  }));
  const revoke = jest.fn(async () => true);
  const app = express();
  app.use(express.json());
  app.use(
    createChatGPTPlanRouter({
      db,
      requireJwtAuth: authenticate,
      requireSameOrigin: (_req, _res, next) => next(),
      configMiddleware: config,
      verifyGrant,
      revoke,
      isPrincipalActive: async () => true,
    }),
  );
  return { app, db, verifyGrant, revoke };
}

it('redeems a pairing once and saves only for the initiating user and tenant', async () => {
  const { app, db, verifyGrant } = fixture();
  expect((await request(app).post('/start').send({ mode: 'new' })).status).toBe(401);
  const started = await request(app)
    .post('/start')
    .set('x-test-user', 'owner')
    .send({ mode: 'new' });
  expect(started.status).toBe(200);
  const complete = () =>
    request(app)
      .post('/complete')
      .set('Authorization', 'Bearer ' + started.body.ticket)
      .set('x-test-user', 'different')
      .send({ ...grant, userId: 'different' });
  const results = await Promise.all([complete(), complete()]);
  expect(results.map((result) => result.status).sort()).toEqual([204, 409]);
  expect(db.updateUserKey).toHaveBeenCalledTimes(1);
  expect(verifyGrant).toHaveBeenCalledWith(expect.objectContaining(grant), started.body.nonce);
  expect(db.updateUserKey).toHaveBeenCalledWith(expect.objectContaining({ userId: 'owner' }));
  const owner = await request(app).get('/').set('x-test-user', 'owner');
  expect(owner.body.connection).toEqual({
    id: expect.any(String),
    email: 'user@example.test',
    needsReconnect: false,
  });
  expect(JSON.stringify(owner.body)).not.toContain('fixture-access');
  expect((await request(app).get('/').set('x-test-user', 'different')).body).toEqual({
    connection: null,
  });
});

it('rejects an unverified grant and never replaces the saved profile', async () => {
  const { app, db, verifyGrant } = fixture();
  verifyGrant.mockRejectedValueOnce(new Error('raw fixture-access'));
  const started = await request(app)
    .post('/start')
    .set('x-test-user', 'owner')
    .send({ mode: 'new' });
  const result = await request(app)
    .post('/complete')
    .set('Authorization', 'Bearer ' + started.body.ticket)
    .send(grant);
  expect(result.status).toBe(401);
  expect(result.body).toEqual({ code: 'invalid_grant' });
  expect(db.updateUserKey).not.toHaveBeenCalled();
});

it('cancels only the owner’s outstanding attempt and rejects later credential delivery', async () => {
  const { app, db } = fixture();
  const start = await request(app).post('/start').set('x-test-user', 'owner').send({ mode: 'new' });
  const ticket = start.body.ticket;
  await request(app).post('/cancel').set('x-test-user', 'different').send({ ticket }).expect(204);
  await request(app).post('/cancel').set('x-test-user', 'owner').send({ ticket }).expect(204);
  await request(app)
    .post('/complete')
    .set('Authorization', 'Bearer ' + ticket)
    .send(grant)
    .expect(409);
  expect(db.updateUserKey).not.toHaveBeenCalled();
});
