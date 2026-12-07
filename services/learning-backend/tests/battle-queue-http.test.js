import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createBattleRouter } from '../src/battle/router.js';
import { errorMiddleware } from '../src/lib/errors.js';

test('REST leave requires an explicit ticket and forwards exact session identity', async t => {
  const calls = [];
  const queue = {
    leave: async (userId, context) => {
      calls.push({ userId, ...context });
      return { status: 'LEFT_QUEUE', removed: context.ticketId === 'current' };
    }
  };
  const app = express();
  app.use(express.json());
  const auth = (req, _res, next) => {
    req.auth = { userId: 'u1', sessionId: 'verified-session' };
    next();
  };
  app.use('/api', createBattleRouter({}, auth, { queue }));
  app.use(errorMiddleware);
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/battle/ranked/queue';
  for (const query of ['', '?ticketId=', '?ticketId=one&ticketId=two']) {
    const response = await fetch(url + query, { method: 'DELETE' });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'TICKET_ID_REQUIRED');
  }
  assert.equal(calls.length, 0);
  let response = await fetch(url + '?ticketId=old', { method: 'DELETE' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'LEFT_QUEUE', removed: false });
  response = await fetch(url + '?ticketId=current&sessionId=spoofed', { method: 'DELETE' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'LEFT_QUEUE', removed: true });
  assert.deepEqual(calls, [
    { userId: 'u1', sessionId: 'verified-session', ticketId: 'old' },
    { userId: 'u1', sessionId: 'verified-session', ticketId: 'current' }
  ]);
});
