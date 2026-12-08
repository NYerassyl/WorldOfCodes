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
  const expected = { id: 'match-1', status: 'ACTIVE', problemId: 'problem-1', players: [{ userId: 'player-1', disconnectedAt: null }] };
  let query;
  let touched = false;
  const result = await getActiveMatchForUser({
    match: { findFirst: async args => { query = args; return expected; } },
    matchPlayer: { updateMany: async () => { touched = true; return { count: 1 }; } }
  }, 'player-1');
  assert.equal(result.id, 'match-1');
  assert.equal(result.problemId, 'problem-1');
  assert.equal(result.rules.timeLimitMinutes, 30);
  assert.deepEqual(query.where, { status: { in: ['PENDING', 'ACTIVE'] }, players: { some: { userId: 'player-1' } } });
  assert.equal(query.orderBy.startedAt, 'desc');
  assert.equal(touched, false, 'a connected player does not need a write');
});

test('a pending ready lobby is restored by /battle/state without the problem id', async () => {
  const lobby = {
    id: 'lobby-1', status: 'PENDING', problemId: 'problem-hidden',
    lobbyDeadline: new Date(Date.now() + 60_000),
    problem: { language: 'java', difficulty: 'HARD', _count: { testCases: 7 } },
    players: [{ userId: 'player-1', readyAt: null }, { userId: 'player-2', readyAt: new Date() }]
  };
  const queue = { getStatus: async () => ({ status: 'NOT_QUEUED' }) };
  const prisma = {
    match: { findFirst: async () => lobby },
    matchPlayer: { updateMany: async () => ({ count: 1 }) }
  };
  const router = createBattleRouter(prisma, (_req, _res, next) => next(), { queue });
  const handler = routeHandler(router, 'get', '/battle/state');
  let response;
  await handler({ auth: { userId: 'player-1' } }, {
    json(payload) { response = payload; return this; }
  }, error => { throw error; });
  assert.equal(response.match.status, 'PENDING');
  assert.equal(response.match.problemId, undefined);
  assert.ok(!('problem' in response.match));
  assert.deepEqual(response.match.rules && [response.match.rules.language, response.match.rules.difficulty,
    response.match.rules.testCaseCount, response.match.rules.readySeconds], ['java', 'HARD', 7, 60]);
  assert.deepEqual(response.match.players.map(player => player.ready), [false, true]);
  assert.ok(response.match.lobby.deadline);
});

test('GET /battle/state awaits PostgreSQL-backed queue recovery state', async () => {
  const match = { id: 'match-1', status: 'ACTIVE', problemId: 'problem-1', players: [{ userId: 'player-1' }] };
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
  const prisma = {
    match: { findFirst: async args => {
      assert.deepEqual(args.where, { status: { in: ['PENDING', 'ACTIVE'] }, players: { some: { userId: 'player-1' } } });
      return match;
    } },
    matchPlayer: { updateMany: async () => ({ count: 1 }) }
  };
  const router = createBattleRouter(prisma, (_req, _res, next) => next(), { queue });
  const handler = routeHandler(router, 'get', '/battle/state');
  assert.equal(handler.length, 3, 'recovery endpoint handler is asyncRoute(req, res, next)');
  let response;
  await handler({ auth: { userId: 'player-1' } }, {
    json(payload) { response = payload; return this; }
  }, error => { throw error; });
  assert.equal(response.match.id, 'match-1');
  assert.equal(response.match.rules.timeLimitMinutes, 30);
  assert.equal(response.queue, queueState);
});

test('POST /battle/activity clears a pending disconnect without exposing match data', async () => {
  let touched;
  const tx = {
    $queryRaw: async () => [],
    match: { updateMany: async () => ({ count: 1 }) },
    matchPlayer: { updateMany: async args => { touched = args; return { count: 1 }; } }
  };
  const prisma = {
    match: {
      findMany: async args => {
        assert.deepEqual(args.where, { status: 'ACTIVE', players: { some: { userId: 'player-1' } } });
        return [{ id: 'match-1', players: [{ disconnectedAt: new Date() }] }];
      }
    },
    $transaction: async callback => callback(tx)
  };
  const router = createBattleRouter(prisma, (_req, _res, next) => next(), { queue: {} });
  const handler = routeHandler(router, 'post', '/battle/activity');
  let response;
  await handler({ auth: { userId: 'player-1' }, body: {} }, {
    json(payload) { response = payload; return this; }
  }, error => { throw error; });
  assert.deepEqual(response, { active: true });
  assert.equal(touched.where.matchId, 'match-1');
  assert.equal(touched.where.userId, 'player-1');
  assert.ok(touched.data.lastActiveAt instanceof Date);
  assert.equal(touched.data.disconnectedAt, null);
  assert.equal(touched.data.disconnectGraceAt, null);
});

test('POST /battle/activity does not write while the player is online', async () => {
  let touched = false;
  const prisma = {
    match: { findMany: async () => [{ id: 'match-1', players: [{ disconnectedAt: null }] }] },
    matchPlayer: { updateMany: async () => { touched = true; return { count: 1 }; } }
  };
  const router = createBattleRouter(prisma, (_req, _res, next) => next(), { queue: {} });
  const handler = routeHandler(router, 'post', '/battle/activity');
  let response;
  await handler({ auth: { userId: 'player-1' }, body: {} }, {
    json(payload) { response = payload; return this; }
  }, error => { throw error; });
  assert.deepEqual(response, { active: true });
  assert.equal(touched, false);
});
