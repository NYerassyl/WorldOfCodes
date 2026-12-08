import test from 'node:test';
import assert from 'node:assert/strict';
import { createBattleRouter } from '../src/battle/router.js';
import { getActiveMatchForUser } from '../src/battle/service.js';

function routeHandler(router, method, path) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, `Missing route ${method.toUpperCase()} ${path}`);
  return layer.route.stack.at(-1).handle;
}

test('active match recovery is scoped to the authenticated participant', async () => {
  const expected = { id: 'match-1', status: 'ACTIVE', players: [{ userId: 'player-1' }] };
  let query;
  const result = await getActiveMatchForUser({
    match: { findFirst: async args => { query = args; return expected; } }
  }, 'player-1');
  assert.deepEqual(result, { ...expected, rules: result.rules });
  assert.equal(result.rules.timeLimitMinutes, 30);
  assert.deepEqual(query.where, { status: 'ACTIVE', players: { some: { userId: 'player-1' } } });
  assert.equal(query.orderBy.startedAt, 'desc');
});

test('GET /battle/state awaits PostgreSQL-backed queue recovery state', async () => {
  const match = { id: 'match-1', status: 'ACTIVE', players: [{ userId: 'player-1' }] };
  const queueState = {
    status: 'QUEUED', ticketId: 'ticket-state', position: 1,
    joinedAt: new Date().toISOString(), expiresAt: new Date(Date.now()+60_000).toISOString(),
    preferences: { language: 'python', topicSlug: 'arrays', difficulty: 'EASY' }
  };
  const queue = {
    getStatus: async userId => {
      assert.equal(userId, 'player-1');
      return queueState;
    }
  };
  const prisma = { match: { findFirst: async args => {
    assert.deepEqual(args.where, { status: 'ACTIVE', players: { some: { userId: 'player-1' } } });
    return match;
  } } };
  const router = createBattleRouter(prisma, (_req, _res, next) => next(), { queue });
  const handler = routeHandler(router, 'get', '/battle/state');
  assert.equal(handler.length, 3, 'recovery endpoint handler is asyncRoute(req, res, next)');
  let response;
  await handler({ auth: { userId: 'player-1' } }, {
    json(payload) { response = payload; return this; }
  }, error => { throw error; });
  assert.deepEqual(response.match, { ...match, rules: response.match.rules });
  assert.equal(response.match.rules.timeLimitMinutes, 30);
  assert.equal(response.queue, queueState);
});
