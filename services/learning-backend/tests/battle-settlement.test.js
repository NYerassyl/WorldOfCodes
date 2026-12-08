import test from 'node:test';
import assert from 'node:assert/strict';
import {
  forfeitBattleMatch, markMatchConnected, markMatchDisconnected, restartDisconnectGrace,
  settleDisconnectedMatch, settleExpiredMatch, submitBattleSolution, sweepDisconnectedMatches, sweepExpiredMatches,
} from '../src/battle/service.js';
import { DISCONNECT_GRACE_MS } from '../src/battle/rules.js';

const MINUTE = 60_000;

function ratingRow(userId, points, overrides = {}) {
  return {
    userId, points, wins: 0, losses: 0, draws: 0, matchesPlayed: 0,
    winStreak: 0, bestStreak: 0, abandons: 0, updatedAt: new Date(),
    ...overrides,
  };
}

function createBattlePrisma({
  type = 'RANKED', status = 'ACTIVE', language = 'python',
  ratings = { 'player-a': 1200, 'player-b': 1200 },
  stats = {}, snapshot = {},
  submissions = { 'player-a': 0, 'player-b': 0 },
  disconnected = { 'player-a': null, 'player-b': null },
  grace = { 'player-a': null, 'player-b': null },
  activity = { 'player-a': new Date(), 'player-b': new Date() },
  startedAt = new Date(Date.now() - 1 * MINUTE),
} = {}) {
  const state = {
    matchStatus: status,
    winnerId: null,
    endReason: null,
    type,
    startedAt,
    pendingRatings: new Map(Object.entries(ratings).map(([userId, points]) => [
      userId, ratingRow(userId, points, stats[userId] || {}),
    ])),
    seasonRatings: new Map(),
    ratingUpdates: [], playerUpdates: [], matchUpdates: 0,
    transactions: 0, reservationReleases: 0, seasonUpserts: 0,
  };
  const players = ['player-a', 'player-b'].map((userId, seat) => ({
    userId, seat, submittedAt: null, verdict: null,
    submissionsUsed: submissions[userId] ?? 0, pendingAttempts: 0, pendingSince: null,
    ratingBefore: snapshot.ratingBefore?.[userId] ?? null,
    matchesBefore: snapshot.matchesBefore?.[userId] ?? null,
    streakBefore: snapshot.streakBefore?.[userId] ?? null,
    disconnectedAt: disconnected[userId] ?? null,
    disconnectGraceAt: grace[userId] ?? null,
    lastActiveAt: activity[userId] ?? null,
    ratingDelta: null,
  }));
  const matchSnapshot = () => ({
    id: 'match-1', type: state.type, status: state.matchStatus, problemId: 'problem-1',
    winnerId: state.winnerId, endReason: state.endReason, startedAt: state.startedAt,
    completedAt: null, lobbyDeadline: null, players,
  });
  const ensureRatingRow = userId => {
    if (!state.pendingRatings.has(userId)) state.pendingRatings.set(userId, ratingRow(userId, 1000));
    return state.pendingRatings.get(userId);
  };
  const ensureSeasonRating = (seasonId, userId) => {
    const key = seasonId + ':' + userId;
    if (!state.seasonRatings.has(key)) state.seasonRatings.set(key, ratingRow(userId, 1000));
    return state.seasonRatings.get(key);
  };
  const applyData = (row, data) => {
    for (const [key, value] of Object.entries(data)) {
      if (value !== undefined && typeof value !== 'object') row[key] = value;
    }
    return row;
  };

  const matchUpdateMany = async ({ where = {}, data = {} }) => {
    if (where.id && where.id !== 'match-1') return { count: 0 };
    if (where.status && state.matchStatus !== where.status) return { count: 0 };
    if (where.type && state.type !== where.type) return { count: 0 };
    if ('winnerId' in data) state.winnerId = data.winnerId;
    if ('endReason' in data) state.endReason = data.endReason;
    if (data.status) state.matchStatus = data.status;
    if (data.startedAt) state.startedAt = data.startedAt;
    state.matchUpdates++;
    return { count: 1 };
  };

  const playerUpdateMany = async ({ where = {}, data = {} }) => {
    if (typeof where.match?.status === 'string' && state.matchStatus !== where.match.status) return { count: 0 };
    if (where.match?.status?.in && !where.match.status.in.includes(state.matchStatus)) return { count: 0 };
    let targets = where.userId ? [players.find(item => item.userId === where.userId)].filter(Boolean) : [...players];
    if (where.disconnectedAt?.not === null) targets = targets.filter(player => player.disconnectedAt !== null);
    if (where.submittedAt === null) targets = targets.filter(player => !player.submittedAt);
    if (where.submissionsUsed?.lt !== undefined) targets = targets.filter(player => player.submissionsUsed < where.submissionsUsed.lt);
    if (where.pendingAttempts?.gt !== undefined) targets = targets.filter(player => player.pendingAttempts > where.pendingAttempts.gt);
    if (where.pendingSince?.lte !== undefined) targets = targets.filter(player => player.pendingSince && player.pendingSince <= where.pendingSince.lte);
    for (const player of targets) {
      if (data.submissionsUsed?.increment) player.submissionsUsed += data.submissionsUsed.increment;
      if (data.submissionsUsed?.decrement) player.submissionsUsed -= data.submissionsUsed.decrement;
      if (data.pendingAttempts?.increment) player.pendingAttempts += data.pendingAttempts.increment;
      if (data.pendingAttempts?.decrement) player.pendingAttempts -= data.pendingAttempts.decrement;
      if (data.pendingSince !== undefined) player.pendingSince = data.pendingSince;
      if (data.submittedAt !== undefined) player.submittedAt = data.submittedAt;
      if (data.verdict !== undefined) player.verdict = data.verdict;
      if (data.disconnectedAt !== undefined) player.disconnectedAt = data.disconnectedAt;
      if (data.disconnectGraceAt !== undefined) player.disconnectGraceAt = data.disconnectGraceAt;
      if (data.lastActiveAt !== undefined) player.lastActiveAt = data.lastActiveAt;
    }
    return { count: targets.length };
  };

  const tx = {
    $queryRaw: async () => [],
    match: {
      findUnique: async ({ include }) => include ? matchSnapshot() : {
        status: state.matchStatus, winnerId: state.winnerId, endReason: state.endReason,
      },
      updateMany: matchUpdateMany,
    },
    matchReservation: {
      deleteMany: async () => { state.reservationReleases++; return { count: 2 }; },
    },
    matchPlayer: {
      updateMany: playerUpdateMany,
      update: async ({ where, data }) => {
        const player = players.find(item => item.userId === where.matchId_userId.userId);
        applyData(player, data);
        state.playerUpdates.push({ userId: player.userId, ...data });
        return player;
      },
    },
    season: {
      upsert: async ({ where }) => { state.seasonUpserts++; return { id: where.id }; },
    },
    seasonRating: {
      upsert: async ({ where }) => ensureSeasonRating(where.seasonId_userId.seasonId, where.seasonId_userId.userId),
      update: async ({ where, data }) => {
        const key = where.seasonId_userId.seasonId + ':' + where.seasonId_userId.userId;
        return applyData(state.seasonRatings.get(key), data);
      },
    },
    rating: {
      upsert: async ({ where }) => ensureRatingRow(where.userId),
      findUnique: async ({ where }) => ensureRatingRow(where.userId),
      update: async ({ where, data }) => {
        const row = ensureRatingRow(where.userId);
        applyData(row, data);
        state.ratingUpdates.push({ userId: where.userId, ...data });
        return row;
      },
    },
  };

  const prisma = {
    state,
    match: {
      findFirst: async () => state.matchStatus === 'ACTIVE' ? matchSnapshot() : null,
      findUnique: async () => ({ status: state.matchStatus, winnerId: state.winnerId }),
      findMany: async ({ where = {} } = {}) => {
        if (state.matchStatus !== 'ACTIVE') return [];
        if (where.players?.some?.disconnectedAt?.not === null && !players.some(player => player.disconnectedAt)) return [];
        return [matchSnapshot()];
      },
      updateMany: matchUpdateMany,
    },
    matchPlayer: { updateMany: playerUpdateMany },
    problem: {
      findFirst: async () => ({
        id: 'problem-1', language, functionName: 'solve',
        testCases: [{ argsJson: '[]', expectedJson: '1' }],
      }),
    },
    $transaction: async callback => {
      state.transactions++;
      return callback(tx);
    },
  };
  return prisma;
}

const accept = async () => ({ status: 'ACCEPTED', passedCases: 1, totalCases: 1 });
const submit = (prisma, userId = 'player-a', language) => submitBattleSolution(prisma, {
  matchId: 'match-1', userId, sourceCode: 'def solve(): return 1', judge: accept, language,
});

test('battle submissions are judged by the problem language, not Python only', async () => {
  for (const language of ['javascript', 'java', 'cpp']) {
    const prisma = createBattlePrisma({ language });
    let seenLanguage;
    const result = await submitBattleSolution(prisma, {
      matchId: 'match-1', userId: 'player-a', sourceCode: 'solution',
      judge: async job => { seenLanguage = job.language; return accept(); },
    });
    assert.equal(seenLanguage, language, `judge received ${language}`);
    assert.equal(result.matchCompleted, true);
    assert.equal(result.winnerId, 'player-a');
  }
});

test('ranked accepted solution completes the match and applies the provisional Elo stake once', async () => {
  const prisma = createBattlePrisma();
  const result = await submit(prisma);
  assert.equal(result.matchCompleted, true);
  assert.equal(result.winnerId, 'player-a');
  assert.equal(result.settled, true);
  assert.equal(prisma.state.matchStatus, 'COMPLETED');
  assert.equal(prisma.state.endReason, 'SOLVED');
  assert.deepEqual(prisma.state.ratingUpdates.map(item => item.points), [1232, 1168]);
  assert.equal(prisma.state.ratingUpdates[0].wins, 1);
  assert.equal(prisma.state.ratingUpdates[1].losses, 1);
  assert.equal(prisma.state.ratingUpdates[0].matchesPlayed, 1);
  assert.equal(prisma.state.transactions, 2);
  assert.equal(prisma.state.reservationReleases, 1);
  assert.equal(prisma.state.seasonUpserts, 1);
});

test('a provisional loser trades points instead of keeping them', async () => {
  const prisma = createBattlePrisma({ ratings: { 'player-a': 1000, 'player-b': 1000 } });
  await submit(prisma);
  assert.deepEqual(prisma.state.ratingUpdates.map(item => item.points), [1032, 968]);
  assert.equal(prisma.state.ratingUpdates[1].losses, 1);
});

test('settlement deltas come from the snapshot held when the match started', async () => {
  const prisma = createBattlePrisma({
    ratings: { 'player-a': 1400, 'player-b': 1500 },
    snapshot: { ratingBefore: { 'player-a': 1000, 'player-b': 1000 },
      matchesBefore: { 'player-a': 0, 'player-b': 0 } },
  });
  await submit(prisma);
  assert.deepEqual(prisma.state.ratingUpdates.map(item => item.points), [1432, 1468]);
  const deltas = prisma.state.playerUpdates.filter(item => 'ratingDelta' in item);
  assert.deepEqual(deltas.map(item => [item.userId, item.ratingBefore, item.ratingDelta]),
    [['player-a', 1000, 32], ['player-b', 1000, -32]]);
});

test('established players trade the base stake, not the provisional one', async () => {
  const prisma = createBattlePrisma({
    stats: { 'player-a': { matchesPlayed: 10 }, 'player-b': { matchesPlayed: 10 } },
  });
  await submit(prisma);
  assert.deepEqual(prisma.state.ratingUpdates.map(item => item.points), [1216, 1184]);
});

test('friendly accepted solution completes the match without touching Elo ratings', async () => {
  const prisma = createBattlePrisma({ type: 'FRIENDLY' });
  const result = await submit(prisma, 'player-b');
  assert.equal(result.matchCompleted, true);
  assert.equal(result.winnerId, 'player-b');
  assert.deepEqual(prisma.state.ratingUpdates, []);
  assert.equal(prisma.state.matchStatus, 'COMPLETED');
  assert.equal(prisma.state.reservationReleases, 1);
});

test('judge infrastructure failure does not create a winner or start settlement', async () => {
  const prisma = createBattlePrisma();
  await assert.rejects(submitBattleSolution(prisma, {
    matchId: 'match-1', userId: 'player-a', sourceCode: 'def solve(): return 1',
    judge: async () => { throw Object.assign(new Error('Docker unavailable'), { code: 'JUDGE_UNAVAILABLE' }); },
  }), /Docker unavailable/);
  assert.equal(prisma.state.transactions, 1, 'only the reservation transaction ran');
  assert.equal(prisma.state.matchStatus, 'ACTIVE');
  assert.deepEqual(prisma.state.ratingUpdates, []);
});

test('a completed match rejects another submission without settling again', async () => {
  const prisma = createBattlePrisma({ status: 'COMPLETED' });
  await assert.rejects(submit(prisma), error => error.code === 'ACTIVE_MATCH_NOT_FOUND');
  assert.equal(prisma.state.transactions, 0);
  assert.deepEqual(prisma.state.ratingUpdates, []);
});

test('an expired match where both players submitted settles as a zero-rating draw', async () => {
  const prisma = createBattlePrisma({
    submissions: { 'player-a': 2, 'player-b': 1 },
    ratings: { 'player-a': 1200, 'player-b': 1000 },
    stats: { 'player-a': { matchesPlayed: 10 }, 'player-b': { matchesPlayed: 10 } },
  });
  const settled = await settleExpiredMatch(prisma, 'match-1');
  assert.equal(settled, true);
  assert.equal(prisma.state.matchStatus, 'COMPLETED');
  assert.equal(prisma.state.winnerId, null);
  assert.equal(prisma.state.endReason, 'DRAW');
  assert.deepEqual(prisma.state.ratingUpdates.map(item => item.points), [1200, 1000]);
  assert.equal(prisma.state.ratingUpdates[0].draws, 1);
  assert.equal(prisma.state.ratingUpdates[1].draws, 1);
  assert.deepEqual(prisma.state.playerUpdates.map(item => item.ratingDelta), [0, 0]);
});

test('a disconnect starts the 60-second grace and a reconnect clears it', async () => {
  const prisma = createBattlePrisma();
  const now = new Date();
  assert.equal(await markMatchDisconnected(prisma, 'player-a', now), true);
  const offline = prisma.state;
  const player = (await prisma.match.findFirst()).players.find(item => item.userId === 'player-a');
  assert.equal(player.disconnectedAt.getTime(), now.getTime());
  assert.equal(player.disconnectGraceAt.getTime(), now.getTime() + DISCONNECT_GRACE_MS);
  assert.equal(await markMatchConnected(prisma, 'player-a', new Date(now.getTime() + 5_000)), true);
  assert.equal(player.disconnectedAt, null);
  assert.equal(player.disconnectGraceAt, null);
  assert.equal(offline.matchStatus, 'ACTIVE');
});

test('an expired grace forfeits before the 30-minute limit', async () => {
  const now = new Date();
  const prisma = createBattlePrisma({
    disconnected: { 'player-a': new Date(now.getTime() - DISCONNECT_GRACE_MS), 'player-b': null },
    grace: { 'player-a': new Date(now.getTime() - 1_000), 'player-b': null },
  });
  const result = await settleDisconnectedMatch(prisma, 'match-1', now);
  assert.deepEqual(result, { matchId: 'match-1', winnerId: 'player-b', reason: 'DISCONNECT' });
  assert.equal(prisma.state.matchStatus, 'COMPLETED');
  assert.equal(prisma.state.endReason, 'DISCONNECT');
  assert.deepEqual(prisma.state.ratingUpdates.map(item => item.points), [1232, 1152]);
});

test('a reconnect inside the grace window keeps the match active', async () => {
  const now = new Date();
  const prisma = createBattlePrisma({
    disconnected: { 'player-a': new Date(now.getTime() - 30_000), 'player-b': null },
    grace: { 'player-a': new Date(now.getTime() + 30_000), 'player-b': null },
  });
  assert.equal(await settleDisconnectedMatch(prisma, 'match-1', now), null);
  assert.equal(prisma.state.matchStatus, 'ACTIVE');
  await markMatchConnected(prisma, 'player-a', now);
  assert.equal(await settleDisconnectedMatch(prisma, 'match-1', new Date(now.getTime() + 60_000)), null);
  assert.equal(prisma.state.matchStatus, 'ACTIVE');
});

test('a pending judge attempt blocks the disconnect forfeit', async () => {
  const now = new Date();
  const prisma = createBattlePrisma({
    disconnected: { 'player-a': new Date(now.getTime() - DISCONNECT_GRACE_MS), 'player-b': null },
    grace: { 'player-a': new Date(now.getTime() - 1_000), 'player-b': null },
  });
  (await prisma.match.findFirst()).players.find(item => item.userId === 'player-a').pendingAttempts = 1;
  assert.equal(await settleDisconnectedMatch(prisma, 'match-1', now), null);
  assert.equal(prisma.state.matchStatus, 'ACTIVE');
});

test('a friendly disconnect forfeits without touching ratings', async () => {
  const now = new Date();
  const prisma = createBattlePrisma({
    type: 'FRIENDLY',
    disconnected: { 'player-a': null, 'player-b': new Date(now.getTime() - DISCONNECT_GRACE_MS) },
    grace: { 'player-a': null, 'player-b': new Date(now.getTime() - 1_000) },
  });
  const result = await settleDisconnectedMatch(prisma, 'match-1', now);
  assert.equal(result.winnerId, 'player-a');
  assert.deepEqual(prisma.state.ratingUpdates, []);
});

test('two expired disconnect windows penalise both without a winner', async () => {
  const now = new Date();
  const prisma = createBattlePrisma({
    disconnected: { 'player-a': new Date(now.getTime() - DISCONNECT_GRACE_MS), 'player-b': new Date(now.getTime() - DISCONNECT_GRACE_MS) },
    grace: { 'player-a': new Date(now.getTime() - 1), 'player-b': new Date(now.getTime() - 1) },
  });
  const result = await settleDisconnectedMatch(prisma, 'match-1', now);
  assert.deepEqual(result, { matchId: 'match-1', winnerId: null, reason: 'DISCONNECT' });
  assert.equal(prisma.state.endReason, 'DISCONNECT');
  assert.deepEqual(prisma.state.ratingUpdates.map(item => item.points), [1190, 1190]);
  assert.deepEqual(prisma.state.ratingUpdates.map(item => item.abandons), [1, 1]);
});

test('a server restart re-arms every active disconnect deadline', async () => {
  const now = new Date();
  const prisma = createBattlePrisma({
    disconnected: { 'player-a': new Date(now.getTime() - DISCONNECT_GRACE_MS), 'player-b': null },
    grace: { 'player-a': new Date(now.getTime() - 1_000), 'player-b': null },
  });
  assert.equal(await restartDisconnectGrace(prisma, now), 2);
  const players = (await prisma.match.findFirst()).players;
  assert.ok(players.every(player => player.disconnectGraceAt.getTime() === now.getTime() + DISCONNECT_GRACE_MS));
  assert.equal(await settleDisconnectedMatch(prisma, 'match-1', now), null);
  const settled = await sweepDisconnectedMatches(prisma, new Date(now.getTime() + DISCONNECT_GRACE_MS + 1_000));
  assert.equal(settled[0].winnerId, null);
});

test('the time-limit draw waits while a disconnect grace is pending', async () => {
  const now = new Date();
  const prisma = createBattlePrisma({
    startedAt: new Date(now.getTime() - 31 * MINUTE),
    disconnected: { 'player-a': new Date(now.getTime() - 1_000), 'player-b': null },
    grace: { 'player-a': new Date(now.getTime() + 59_000), 'player-b': null },
  });
  assert.equal(await settleExpiredMatch(prisma, 'match-1', now), false);
  assert.equal(prisma.state.matchStatus, 'ACTIVE');
});

test('an expired ACTIVE match is settled by the time-limit sweep', async () => {
  const prisma = createBattlePrisma({ startedAt: new Date(Date.now() - 31 * MINUTE) });
  const settled = await sweepExpiredMatches(prisma);
  assert.deepEqual(settled, ['match-1']);
  assert.equal(prisma.state.endReason, 'DRAW');
});

test('an explicit forfeit awards the opponent and penalises the quitter', async () => {
  const prisma = createBattlePrisma();
  const result = await forfeitBattleMatch(prisma, { matchId: 'match-1', userId: 'player-a' });
  assert.equal(result.match.winnerId, 'player-b');
  assert.equal(prisma.state.matchStatus, 'COMPLETED');
  assert.equal(prisma.state.endReason, 'FORFEIT');
  assert.deepEqual(prisma.state.ratingUpdates.map(item => [item.userId, item.points]),
    [['player-b', 1232], ['player-a', 1152]]);
  assert.equal(prisma.state.ratingUpdates[1].abandons, 1);
});

test('a quitter cannot drop below zero rating', async () => {
  const prisma = createBattlePrisma({ ratings: { 'player-a': 5, 'player-b': 1000 } });
  await forfeitBattleMatch(prisma, { matchId: 'match-1', userId: 'player-a' });
  const quitter = prisma.state.ratingUpdates.find(item => item.userId === 'player-a');
  assert.equal(quitter.points, 0);
});

test('cancelling a PENDING lobby never changes rating', async () => {
  const prisma = createBattlePrisma({ status: 'PENDING' });
  const result = await forfeitBattleMatch(prisma, { matchId: 'match-1', userId: 'player-a' });
  assert.equal(result.cancelled, true);
  assert.equal(prisma.state.matchStatus, 'CANCELLED');
  assert.equal(prisma.state.endReason, 'LOBBY_CANCELLED');
  assert.deepEqual(prisma.state.ratingUpdates, []);
  assert.equal(prisma.state.seasonUpserts, 0);
});
