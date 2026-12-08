import test from 'node:test';
import assert from 'node:assert/strict';
import { getActiveMatchForUser, markMatchReady, serializeMatch, submitBattleSolution, sweepExpiredLobbies } from '../src/battle/service.js';
import { LOBBY_READY_TTL_MS, MATCH_RULES } from '../src/battle/rules.js';

function createLobbyPrisma({ status = 'PENDING', deadline = new Date(Date.now() + 60_000), readyA = false, readyB = false } = {}) {
  const state = {
    status,
    deadline,
    startedAt: null,
    reservations: [{ userId: 'player-a' }, { userId: 'player-b' }],
    ratingUpdates: [],
    matchUpdates: [],
    judgeCalls: 0,
    players: [
      { userId: 'player-a', seat: 0, submittedAt: null, verdict: null, submissionsUsed: 0, pendingAttempts: 0,
        readyAt: readyA ? new Date() : null, lastActiveAt: null, disconnectedAt: new Date() },
      { userId: 'player-b', seat: 1, submittedAt: null, verdict: null, submissionsUsed: 0, pendingAttempts: 0,
        readyAt: readyB ? new Date() : null, lastActiveAt: null, disconnectedAt: new Date() }
    ]
  };
  const snapshot = () => ({
    id: 'match-1', type: 'RANKED', status: state.status,
    problemId: 'problem-secret', winnerId: null,
    startedAt: state.startedAt, completedAt: null, lobbyDeadline: state.deadline,
    problem: { language: 'python', difficulty: 'MEDIUM', _count: { testCases: 5 } },
    players: state.players.map(player => ({ ...player, user: { nickname: player.userId, avatarUrl: null } }))
  });

  const match = {
    findFirst: async () => snapshot(),
    findUnique: async () => snapshot(),
    findMany: async ({ where } = {}) => {
      if (where?.status && where.status !== state.status) return [];
      if (where?.lobbyDeadline?.lte && !(state.deadline && state.deadline <= where.lobbyDeadline.lte)) return [];
      return [{ id: 'match-1', players: state.players.map(player => ({ userId: player.userId })) }];
    },
    updateMany: async ({ where, data }) => {
      if (where.status && where.status !== state.status) return { count: 0 };
      if (where.lobbyDeadline?.lte && !(state.deadline && state.deadline <= where.lobbyDeadline.lte)) return { count: 0 };
      state.matchUpdates.push({ where, data });
      if (data.status) state.status = data.status;
      if (data.startedAt !== undefined) state.startedAt = data.startedAt;
      if (data.lobbyDeadline !== undefined) state.deadline = data.lobbyDeadline;
      return { count: 1 };
    }
  };
  const matchPlayer = {
    updateMany: async ({ where, data }) => {
      let count = 0;
      for (const player of state.players) {
        if (where.matchId && where.matchId !== 'match-1') continue;
        if (where.userId && where.userId !== player.userId) continue;
        if (where.readyAt === null && player.readyAt) continue;
        if (data.readyAt !== undefined) player.readyAt = data.readyAt;
        if (data.lastActiveAt !== undefined) player.lastActiveAt = data.lastActiveAt;
        if (data.disconnectedAt !== undefined) player.disconnectedAt = data.disconnectedAt;
        count += 1;
      }
      return { count };
    }
  };
  const matchReservation = {
    updateMany: async ({ data }) => {
      for (const row of state.reservations) row.expiresAt = data.expiresAt;
      return { count: state.reservations.length };
    },
    deleteMany: async () => { const count = state.reservations.length; state.reservations = []; return { count }; }
  };
  const rating = { update: async ({ where, data }) => { state.ratingUpdates.push({ userId: where.userId, data }); return {}; } };
  const tx = {
    $queryRaw: async () => [{ id: 'match-1' }],
    match, matchPlayer, matchReservation, rating
  };
  const prisma = {
    ...tx,
    $transaction: async callback => callback(tx)
  };
  return { prisma, state, snapshot };
}

test('a PENDING lobby hides the problem but exposes the full rule card and ready state', () => {
  const { snapshot } = createLobbyPrisma({ readyB: true });
  const lobby = serializeMatch(snapshot());
  assert.equal(lobby.status, 'PENDING');
  assert.equal('problemId' in lobby, false, 'problemId must stay server-side until ACTIVE');
  assert.equal('problem' in lobby, false, 'the problem relation is never serialized');
  assert.deepEqual(
    [lobby.rules.language, lobby.rules.difficulty, lobby.rules.testCaseCount, lobby.rules.readySeconds],
    ['python', 'MEDIUM', 5, MATCH_RULES.readySeconds]
  );
  assert.deepEqual(lobby.players.map(player => player.ready), [false, true]);
  assert.ok(lobby.lobby.deadline instanceof Date);
  assert.equal(lobby.lobby.readySeconds, MATCH_RULES.readySeconds);
});

test('both ready presses start the match once and a repeat press stays idempotent', async () => {
  const { prisma, state, snapshot } = createLobbyPrisma();
  const first = await markMatchReady(prisma, { matchId: 'match-1', userId: 'player-a' });
  assert.equal(first.activated, false);
  assert.equal(first.match.status, 'PENDING');
  assert.equal(first.match.problemId, undefined);
  assert.equal(state.status, 'PENDING');
  const actor = state.players.find(player => player.userId === 'player-a');
  assert.ok(actor.lastActiveAt instanceof Date, 'Ready is recorded as activity for the AFK rule');
  assert.equal(actor.disconnectedAt, null, 'activity clears the socket badge');

  const second = await markMatchReady(prisma, { matchId: 'match-1', userId: 'player-b' });
  assert.equal(second.activated, true);
  assert.equal(second.match.status, 'ACTIVE');
  assert.equal(second.match.problemId, 'problem-secret');
  assert.ok(state.startedAt instanceof Date);
  assert.equal(state.deadline, null, 'the lobby deadline is cleared when the match starts');
  assert.ok(state.reservations.every(row => row.expiresAt === null), 'reservations become live match reservations');

  const repeat = await markMatchReady(prisma, { matchId: 'match-1', userId: 'player-b' });
  assert.equal(repeat.activated, false);
  assert.equal(repeat.match.status, 'ACTIVE');
  assert.equal(repeat.match.startedAt.getTime(), second.match.startedAt.getTime());

  const active = serializeMatch(snapshot());
  assert.equal(active.problemId, 'problem-secret');
  assert.equal(active.lobby, null);
});

test('simultaneous ready presses activate exactly once', async () => {
  const { prisma, state } = createLobbyPrisma();
  const [a, b] = await Promise.all([
    markMatchReady(prisma, { matchId: 'match-1', userId: 'player-a' }),
    markMatchReady(prisma, { matchId: 'match-1', userId: 'player-b' })
  ]);
  assert.equal([a, b].filter(result => result.activated).length, 1, 'only one press may start the match');
  assert.equal(state.status, 'ACTIVE');
  assert.equal(state.matchUpdates.filter(row => row.data.status === 'ACTIVE').length, 1);
  assert.ok(state.startedAt instanceof Date);
});

test('an expired lobby is cancelled without rating changes, exactly once', async () => {
  const { prisma, state } = createLobbyPrisma({ deadline: new Date(Date.now() - 1000), readyA: true });
  const now = new Date();
  const cancelled = await sweepExpiredLobbies(prisma, now);
  assert.deepEqual(cancelled, [{ matchId: 'match-1', userIds: ['player-a', 'player-b'] }]);
  assert.equal(state.status, 'CANCELLED');
  assert.deepEqual(state.reservations, [], 'reservations are released so both players can queue again');
  assert.deepEqual(state.ratingUpdates, [], 'no rating row is touched by a cancelled lobby');

  const again = await sweepExpiredLobbies(prisma, now);
  assert.deepEqual(again, [], 'a second instance cannot cancel the same lobby twice');
});

test('the sweep resumes a persisted deadline after a restart', async () => {
  const { prisma, state } = createLobbyPrisma({ deadline: new Date(Date.now() - 5000) });
  const restarted = createLobbyPrisma({ deadline: state.deadline, status: state.status });
  const cancelled = await sweepExpiredLobbies(restarted.prisma, new Date());
  assert.equal(cancelled.length, 1);
  assert.equal(restarted.state.status, 'CANCELLED');
});

test('an unexpired lobby survives the sweep', async () => {
  const { prisma, state } = createLobbyPrisma({ deadline: new Date(Date.now() + LOBBY_READY_TTL_MS) });
  assert.deepEqual(await sweepExpiredLobbies(prisma, new Date()), []);
  assert.equal(state.status, 'PENDING');
});

test('ready rejects non-participants and a lobby past its deadline', async () => {
  const { prisma } = createLobbyPrisma();
  await assert.rejects(
    markMatchReady(prisma, { matchId: 'match-1', userId: 'intruder' }),
    error => error.code === 'BATTLE_NOT_FOUND' && error.status === 404
  );
  const expired = createLobbyPrisma({ deadline: new Date(Date.now() - 1) });
  await assert.rejects(
    markMatchReady(expired.prisma, { matchId: 'match-1', userId: 'player-a' }),
    error => error.code === 'LOBBY_EXPIRED' && error.status === 409
  );
});

test('a PENDING lobby rejects submissions before the judge runs', async () => {
  const { prisma, state } = createLobbyPrisma();
  let judged = false;
  await assert.rejects(
    submitBattleSolution(prisma, {
      matchId: 'match-1', userId: 'player-a', sourceCode: 'def solve(): return 1',
      judge: async () => { judged = true; return { status: 'ACCEPTED', passedCases: 1, totalCases: 1 }; }
    }),
    error => error.code === 'MATCH_NOT_READY' && error.status === 409
  );
  assert.equal(judged, false);
  assert.ok(state.players.every(player => player.submissionsUsed === 0));
});

test('a refreshed state read restores the PENDING lobby', async () => {
  const { prisma } = createLobbyPrisma({ readyA: true });
  const match = await getActiveMatchForUser(prisma, 'player-a');
  assert.equal(match.status, 'PENDING');
  assert.equal(match.problemId, undefined);
  assert.equal(match.players.find(player => player.userId === 'player-a').ready, true);
  assert.ok(match.lobby.deadline instanceof Date);
});
