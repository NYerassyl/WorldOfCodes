import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getActiveMatchForUser, submitBattleSolution, forfeitBattleMatch, settleExpiredMatch, sweepExpiredMatches,
} from '../src/battle/service.js';
import { listOwnBattleSubmissions } from '../src/battle/submissions.js';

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
    submissions: [], submissionCases: [],
  };
  const battleClaim = async ({ data }) => {
    if (state.submissions.some(row => row.matchId === data.matchId && row.userId === data.userId && row.codeHash === data.codeHash)) {
      throw Object.assign(new Error('unique'), { code: 'P2002' });
    }
    const row = { id: 'bs-' + (state.submissions.length + 1), verdict: null, judgedAt: null, submittedAt: new Date(), ...data };
    state.submissions.push(row);
    return row;
  };
  const battleUpdateMany = async ({ where, data }) => {
    const row = state.submissions.find(item => item.id === where.id);
    if (!row) return { count: 0 };
    if (where.judgedAt === null && row.judgedAt) return { count: 0 };
    Object.assign(row, data);
    return { count: 1 };
  };
  const battleSubmission = {
    create: battleClaim,
    findUnique: async ({ where }) => {
      const key = where.matchId_userId_codeHash;
      const row = state.submissions.find(item => item.matchId === key.matchId && item.userId === key.userId && item.codeHash === key.codeHash);
      return row ? { ...row, cases: state.submissionCases.filter(item => item.submissionId === row.id) } : null;
    },
    findMany: async ({ where }) => state.submissions.filter(item =>
      item.matchId === where.matchId && item.userId === where.userId && Boolean(item.judgedAt)),
    updateMany: battleUpdateMany,
    deleteMany: async ({ where }) => {
      const before = state.submissions.length;
      state.submissions = state.submissions.filter(row => {
        if (where.id && row.id !== where.id) return true;
        if (where.judgedAt === null && row.judgedAt) return true;
        if (where.submittedAt?.lte && row.submittedAt > where.submittedAt.lte) return true;
        return false;
      });
      return { count: before - state.submissions.length };
    },
  };
  const battleSubmissionCase = {
    createMany: async ({ data }) => { state.submissionCases.push(...data.map(row => ({ ...row }))); return { count: data.length }; },
  };
  const players = ['player-a', 'player-b'].map((userId, seat) => ({    userId, seat, submittedAt: null, verdict: null,
    submissionsUsed: submissions[userId] ?? 0, pendingAttempts: 0, pendingSince: null,
    ratingBefore: snapshot.ratingBefore?.[userId] ?? null,
    matchesBefore: snapshot.matchesBefore?.[userId] ?? null,
    streakBefore: snapshot.streakBefore?.[userId] ?? null,
    disconnectedAt: disconnected[userId] ?? null,
    lastActiveAt: activity[userId] ?? null,
    ratingDelta: null,
  }));
  state.players = players;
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
    const player = players.find(item => item.userId === where.userId);
    if (!player) return { count: 0 };
    if (where.submittedAt === null && player.submittedAt) return { count: 0 };
    if (where.submissionsUsed?.lt !== undefined && !(player.submissionsUsed < where.submissionsUsed.lt)) return { count: 0 };
    if (where.pendingAttempts?.gt !== undefined && !(player.pendingAttempts > where.pendingAttempts.gt)) return { count: 0 };
    if (where.pendingSince?.lte !== undefined && !(player.pendingSince && player.pendingSince <= where.pendingSince.lte)) return { count: 0 };
    if (data.submissionsUsed?.increment) player.submissionsUsed += data.submissionsUsed.increment;
    if (data.submissionsUsed?.decrement) player.submissionsUsed -= data.submissionsUsed.decrement;
    if (data.pendingAttempts?.increment) player.pendingAttempts += data.pendingAttempts.increment;
    if (data.pendingAttempts?.decrement) player.pendingAttempts -= data.pendingAttempts.decrement;
    if (data.pendingSince !== undefined) player.pendingSince = data.pendingSince;
    if (data.submittedAt !== undefined) player.submittedAt = data.submittedAt;
    if (data.verdict !== undefined) player.verdict = data.verdict;
    if (data.disconnectedAt !== undefined) player.disconnectedAt = data.disconnectedAt;
    if (data.lastActiveAt !== undefined) player.lastActiveAt = data.lastActiveAt;
    return { count: 1 };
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
    battleSubmission,
    battleSubmissionCase,
  };

  const prisma = {
    state,
    match: {
      findFirst: async () => state.matchStatus === 'ACTIVE' ? matchSnapshot() : null,
      findUnique: async () => ({ status: state.matchStatus, winnerId: state.winnerId }),
      findMany: async () => state.matchStatus === 'ACTIVE' ? [{ id: 'match-1' }] : [],
      updateMany: matchUpdateMany,
    },
    matchPlayer: {
      updateMany: playerUpdateMany,
      findUnique: async ({ where }) => players.find(item => item.userId === where.matchId_userId.userId) ?? null,
    },
    battleSubmission,
    battleSubmissionCase,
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
  // One transaction writes the ledger row, one settles the match; Elo is applied
  // exactly once inside the settlement.
  assert.equal(prisma.state.transactions, 2);
  assert.equal(prisma.state.submissions.length, 1);
  assert.equal(prisma.state.submissions[0].verdict, 'ACCEPTED');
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
  assert.equal(prisma.state.transactions, 0);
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

test('a reload that leaves the socket badge set is not a false AFK when activity is recent', async () => {
  const prisma = createBattlePrisma({
    submissions: { 'player-a': 0, 'player-b': 0 },
    // A refresh closes the socket and sets disconnectedAt, but REST state reads
    // and the page heartbeat keep lastActiveAt fresh.
    disconnected: { 'player-a': new Date(Date.now() - 20 * MINUTE), 'player-b': null },
    activity: { 'player-a': new Date(), 'player-b': new Date() },
  });
  const settled = await settleExpiredMatch(prisma, 'match-1');
  assert.equal(settled, true);
  assert.equal(prisma.state.winnerId, null);
  assert.equal(prisma.state.endReason, 'DRAW');
  assert.deepEqual(prisma.state.ratingUpdates.map(item => item.points), [1200, 1200]);
});

test('a player who readied and left before activation is AFK at expiry', async () => {
  const prisma = createBattlePrisma({
    submissions: { 'player-a': 0, 'player-b': 1 },
    // No socket disconnect was recorded while the lobby was PENDING; the last
    // activity is the Ready press from before the match started.
    disconnected: { 'player-a': null, 'player-b': null },
    activity: { 'player-a': new Date(Date.now() - 30 * MINUTE), 'player-b': new Date() },
  });
  const settled = await settleExpiredMatch(prisma, 'match-1');
  assert.equal(settled, true);
  assert.equal(prisma.state.winnerId, 'player-b');
  assert.equal(prisma.state.endReason, 'AFK');
  assert.deepEqual(prisma.state.ratingUpdates.map(item => [item.userId, item.points]),
    [['player-b', 1232], ['player-a', 1152]]);
  assert.equal(prisma.state.ratingUpdates[1].abandons, 1);
});

test('returning to the arena refreshes activity and prevents AFK', async () => {
  const prisma = createBattlePrisma({
    submissions: { 'player-a': 0, 'player-b': 0 },
    disconnected: { 'player-a': new Date(Date.now() - 15 * MINUTE), 'player-b': null },
    activity: { 'player-a': new Date(Date.now() - 15 * MINUTE), 'player-b': new Date() },
  });
  const restored = await getActiveMatchForUser(prisma, 'player-a');
  assert.equal(restored.status, 'ACTIVE');
  const settled = await settleExpiredMatch(prisma, 'match-1');
  assert.equal(settled, true);
  assert.equal(prisma.state.winnerId, null);
  assert.equal(prisma.state.endReason, 'DRAW');
});

test('a player with submissions but stale activity is not AFK', async () => {
  const prisma = createBattlePrisma({
    submissions: { 'player-a': 1, 'player-b': 2 },
    disconnected: { 'player-a': new Date(Date.now() - 30 * MINUTE), 'player-b': null },
    activity: { 'player-a': new Date(Date.now() - 30 * MINUTE), 'player-b': new Date() },
  });
  const settled = await settleExpiredMatch(prisma, 'match-1');
  assert.equal(settled, true);
  assert.equal(prisma.state.winnerId, null);
  assert.equal(prisma.state.endReason, 'DRAW');
});

test('two inactive players are penalised without a winner', async () => {
  const prisma = createBattlePrisma({
    submissions: { 'player-a': 0, 'player-b': 0 },
    disconnected: { 'player-a': null, 'player-b': null },
    activity: { 'player-a': new Date(Date.now() - 30 * MINUTE), 'player-b': new Date(Date.now() - 30 * MINUTE) },
  });
  const settled = await settleExpiredMatch(prisma, 'match-1');
  assert.equal(settled, true);
  assert.equal(prisma.state.winnerId, null);
  assert.equal(prisma.state.endReason, 'AFK');
  assert.deepEqual(prisma.state.ratingUpdates.map(item => item.points), [1190, 1190]);
  assert.deepEqual(prisma.state.ratingUpdates.map(item => item.abandons), [1, 1]);
  assert.deepEqual(prisma.state.ratingUpdates.map(item => item.matchesPlayed), [1, 1]);
  assert.ok(prisma.state.ratingUpdates.every(item => !('wins' in item)));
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

test('an identical code is judged once and the repeat spends no attempt', async () => {
  const prisma = createBattlePrisma();
  let judged = 0;
  const judge = async () => { judged += 1; return { status: 'WRONG_ANSWER', passedCases: 0, totalCases: 1 }; };
  const input = { matchId: 'match-1', userId: 'player-a', sourceCode: 'same-code', judge };
  const first = await submitBattleSolution(prisma, input);
  const second = await submitBattleSolution(prisma, input);
  assert.equal(judged, 1);
  assert.equal(first.duplicate, undefined);
  assert.equal(second.duplicate, true);
  assert.equal(second.status, 'WRONG_ANSWER');
  assert.equal(prisma.state.submissions.length, 1);
  assert.equal(prisma.state.players.find(player => player.userId === 'player-a').submissionsUsed, 1);
});

test('parallel identical submissions judge once; the repeat is reported in flight', async () => {
  const prisma = createBattlePrisma();
  let judged = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let started;
  const began = new Promise(resolve => { started = resolve; });
  const judge = async () => {
    judged += 1;
    started();
    await gate;
    return { status: 'WRONG_ANSWER', passedCases: 0, totalCases: 1 };
  };
  const pending = submitBattleSolution(prisma, { matchId: 'match-1', userId: 'player-a', sourceCode: 'same-code', judge });
  await began;
  await assert.rejects(
    submitBattleSolution(prisma, { matchId: 'match-1', userId: 'player-a', sourceCode: 'same-code', judge }),
    error => error.code === 'SUBMISSION_IN_FLIGHT' && error.status === 409
  );
  release();
  await pending;
  assert.equal(judged, 1);
  assert.equal(prisma.state.submissions.length, 1);
  assert.equal(prisma.state.players.find(player => player.userId === 'player-a').submissionsUsed, 1);
});

test('measured runtime, memory and per-case status are stored without hidden inputs', async () => {
  const prisma = createBattlePrisma();
  await submitBattleSolution(prisma, {
    matchId: 'match-1', userId: 'player-a', sourceCode: 'metrics-code',
    judge: async () => ({
      status: 'WRONG_ANSWER', passedCases: 0, totalCases: 1,
      runtimeMs: 8.4, memoryBytes: 2048,
      cases: [{ position: 0, status: 'WRONG_ANSWER', timeMs: 8.4, argsJson: 'hidden-input', expectedJson: 'hidden-answer' }]
    })
  });
  const row = prisma.state.submissions[0];
  assert.equal(row.verdict, 'WRONG_ANSWER');
  assert.equal(row.runtimeMs, 8);
  assert.equal(row.memoryBytes, 2048);
  assert.deepEqual(prisma.state.submissionCases.map(item => [item.position, item.status, item.timeMs]),
    [[0, 'WRONG_ANSWER', 8]]);
  assert.ok(!JSON.stringify(prisma.state.submissionCases).includes('hidden'));
});

test('own submission history never includes the opponent rows', async () => {
  const prisma = createBattlePrisma();
  await submitBattleSolution(prisma, {
    matchId: 'match-1', userId: 'player-a', sourceCode: 'my-solution', judge: accept
  });
  await assert.rejects(submitBattleSolution(prisma, {
    matchId: 'match-1', userId: 'player-b', sourceCode: 'late-solution', judge: accept
  }), error => error.code === 'ACTIVE_MATCH_NOT_FOUND');
  const own = await listOwnBattleSubmissions(prisma, { matchId: 'match-1', userId: 'player-a' });
  assert.equal(own.submissions.length, 1);
  assert.equal(own.submissions[0].sourceCode, 'my-solution');
  await assert.rejects(
    listOwnBattleSubmissions(prisma, { matchId: 'match-1', userId: 'intruder' }),
    error => error.code === 'ACTIVE_MATCH_NOT_FOUND'
  );
});
