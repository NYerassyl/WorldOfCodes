import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { MATCH_RULES, PENDING_ATTEMPT_TTL_MS, isMatchExpired, publicMatchRules, matchDeadline } from '../src/battle/rules.js';
import { serializeMatch, submitBattleSolution, sweepExpiredMatches } from '../src/battle/service.js';
import { createBattleRouter } from '../src/battle/router.js';

function routeHandler(router, method, path) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, `Missing route ${method.toUpperCase()} ${path}`);
  return layer.route.stack.at(-1).handle;
}

function callRules(handler, query) {
  return new Promise((resolve, reject) => {
    handler({ query, auth: {} }, { json(payload) { resolve(payload); return this; } }, reject);
  });
}

function createMatchPrisma({ startedAt = new Date(), players, type = 'RANKED' } = {}) {
  const state = {
    status: 'ACTIVE', winnerId: null, type,
    players: (players ?? [
      { userId: 'player-a', seat: 0, submittedAt: null, submissionsUsed: 0, pendingAttempts: 0 },
      { userId: 'player-b', seat: 1, submittedAt: null, submissionsUsed: 0, pendingAttempts: 0 }
    ]).map(player => ({ pendingAttempts: 0, lastActiveAt: new Date(), ...player })),
    draws: [], ratingDeltas: [], reservations: 0, findManyArgs: null,
    submissions: [], submissionCases: []
  };
  const battleSubmission = {
    create: async ({ data }) => {
      if (state.submissions.some(row => row.matchId === data.matchId && row.userId === data.userId && row.codeHash === data.codeHash)) {
        throw Object.assign(new Error('unique'), { code: 'P2002' });
      }
      const row = { id: 'bs-' + (state.submissions.length + 1), verdict: null, judgedAt: null, submittedAt: new Date(), ...data };
      state.submissions.push(row);
      return row;
    },
    findUnique: async ({ where }) => {
      const key = where.matchId_userId_codeHash;
      const row = state.submissions.find(item => item.matchId === key.matchId && item.userId === key.userId && item.codeHash === key.codeHash);
      return row ? { ...row, cases: state.submissionCases.filter(item => item.submissionId === row.id) } : null;
    },
    findMany: async ({ where }) => state.submissions.filter(item =>
      item.matchId === where.matchId && item.userId === where.userId && Boolean(item.judgedAt)),
    updateMany: async ({ where, data }) => {
      const row = state.submissions.find(item => item.id === where.id);
      if (!row || (where.judgedAt === null && row.judgedAt)) return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    },
    deleteMany: async ({ where }) => {
      const before = state.submissions.length;
      state.submissions = state.submissions.filter(row => {
        if (where.id && row.id !== where.id) return true;
        if (where.judgedAt === null && row.judgedAt) return true;
        if (where.submittedAt?.lte && row.submittedAt > where.submittedAt.lte) return true;
        return false;
      });
      return { count: before - state.submissions.length };
    }
  };
  const battleSubmissionCase = {
    createMany: async ({ data }) => { state.submissionCases.push(...data.map(row => ({ ...row }))); return { count: data.length }; }
  };
  const snapshot = () => ({
    id: 'match-1', type: state.type, status: state.status, problemId: 'problem-1',
    startedAt, winnerId: state.winnerId, players: state.players.map(player => ({ ...player }))
  });
  const matchPlayer = {
    updateMany: async ({ where, data }) => {
      const targets = where.userId
        ? state.players.filter(item => item.userId === where.userId)
        : state.players;
      let count = 0;
      for (const player of targets) {
        if (where.submittedAt === null && player.submittedAt) continue;
        if (where.submissionsUsed?.lt !== undefined && !(player.submissionsUsed < where.submissionsUsed.lt)) continue;
        if (where.submissionsUsed?.gt !== undefined && !(player.submissionsUsed > where.submissionsUsed.gt)) continue;
        if (where.pendingAttempts?.gt !== undefined && !(player.pendingAttempts > where.pendingAttempts.gt)) continue;
        if (where.pendingSince?.lte !== undefined &&
            !(player.pendingSince && player.pendingSince.getTime() <= where.pendingSince.lte.getTime())) continue;
        if (data.submissionsUsed?.increment) player.submissionsUsed += data.submissionsUsed.increment;
        if (data.submissionsUsed?.decrement) player.submissionsUsed -= data.submissionsUsed.decrement;
        if (data.pendingAttempts === 0) player.pendingAttempts = 0;
        if (data.pendingAttempts?.increment) player.pendingAttempts += data.pendingAttempts.increment;
        if (data.pendingAttempts?.decrement) player.pendingAttempts -= data.pendingAttempts.decrement;
        if (data.pendingSince !== undefined) player.pendingSince = data.pendingSince;
        if (data.verdict) player.verdict = data.verdict;
        if (data.submittedAt) player.submittedAt = data.submittedAt;
        if (data.lastActiveAt !== undefined) player.lastActiveAt = data.lastActiveAt;
        if (data.disconnectedAt !== undefined) player.disconnectedAt = data.disconnectedAt;
        count += 1;
      }
      return { count };
    },
    update: async ({ where, data }) => { state.ratingDeltas.push({ userId: where.matchId_userId.userId, data }); return data; }
  };
  const ratings = new Map();
  const ratingRow = userId => {
    if (!ratings.has(userId)) {
      ratings.set(userId, {
        userId, points: 1000, wins: 0, losses: 0, draws: 0, matchesPlayed: 0,
        winStreak: 0, bestStreak: 0, abandons: 0
      });
    }
    return ratings.get(userId);
  };
  const applyData = (row, data) => {
    for (const [key, value] of Object.entries(data)) {
      if (value !== undefined) row[key] = value;
    }
    return row;
  };
  const seasonRatings = new Map();
  const seasonRow = (seasonId, userId) => {
    const key = seasonId + ':' + userId;
    if (!seasonRatings.has(key)) {
      seasonRatings.set(key, {
        userId, points: 1000, wins: 0, losses: 0, draws: 0, matchesPlayed: 0,
        winStreak: 0, bestStreak: 0, abandons: 0
      });
    }
    return seasonRatings.get(key);
  };
  const tx = {
    $queryRaw: async () => [{ id: 'match-1' }],
    match: {
      findUnique: async ({ include } = {}) => include ? snapshot() : { status: state.status, winnerId: state.winnerId },
      updateMany: async ({ where, data }) => {
        if (where.status && state.status !== where.status) return { count: 0 };
        if (data.status) state.status = data.status;
        if (data.winnerId !== undefined) state.winnerId = data.winnerId;
        return { count: 1 };
      }
    },
    matchPlayer,
    matchReservation: { deleteMany: async () => { state.reservations++; return { count: 2 }; } },
    season: { upsert: async ({ where }) => ({ id: where.id }) },
    seasonRating: {
      upsert: async ({ where }) => seasonRow(where.seasonId_userId.seasonId, where.seasonId_userId.userId),
      update: async ({ where, data }) =>
        applyData(seasonRow(where.seasonId_userId.seasonId, where.seasonId_userId.userId), data)
    },
    rating: {
      upsert: async ({ where }) => ratingRow(where.userId),
      update: async ({ where, data }) => {
        state.draws.push({ userId: where.userId, data });
        return applyData(ratingRow(where.userId), data);
      }
    },
    battleSubmission,
    battleSubmissionCase
  };
  const prisma = {
    state,
    match: {
      findFirst: async () => state.status === 'ACTIVE' ? snapshot() : null,
      findUnique: async ({ include } = {}) => include ? snapshot() : { status: state.status, winnerId: state.winnerId },
      findMany: async args => { state.findManyArgs = args; return state.status === 'ACTIVE' ? [{ id: 'match-1' }] : []; }
    },
    matchPlayer,
    battleSubmission,
    battleSubmissionCase,
    problem: {
      findFirst: async () => ({ id: 'problem-1', language: 'python', functionName: 'solve', testCases: [{ argsJson: '[]', expectedJson: '1' }] })
    },
    $transaction: async callback => callback(tx)
  };
  return prisma;
}

test('public rules expose every advertised match term', () => {
  const rules = publicMatchRules();
  assert.equal(rules.timeLimitMinutes, 30);
  assert.equal(rules.submissionLimit, 3);
  assert.equal(rules.readySeconds, 60);
  assert.equal(rules.winnerRule, 'FASTEST_ACCEPTED');
  assert.equal(rules.errorRule, 'COMPILE_RUNTIME_ERROR_COUNTS');
  assert.equal(rules.timeoutRule, 'CASE_TIMEOUT_COUNTS');
  assert.equal(rules.drawRule, 'BOTH_FAIL_OR_TIME_EXPIRES');
  assert.equal(MATCH_RULES.timeLimitMinutes, rules.timeLimitMinutes);
  assert.equal(MATCH_RULES.submissionLimit, rules.submissionLimit);
  const withProblem = publicMatchRules({ language: 'java', difficulty: 'MEDIUM', testCaseCount: 7 });
  assert.deepEqual([withProblem.language, withProblem.difficulty, withProblem.testCaseCount], ['java', 'MEDIUM', 7]);
});

test('a serialized match carries its rules and no hidden problem data', () => {
  const serialized = serializeMatch({
    id: 'match-1', type: 'RANKED', status: 'ACTIVE', problemId: 'problem-1',
    players: [], problem: { language: 'cpp', difficulty: 'HARD', _count: { testCases: 4 } }
  });
  assert.equal(serialized.rules.language, 'cpp');
  assert.equal(serialized.rules.difficulty, 'HARD');
  assert.equal(serialized.rules.testCaseCount, 4);
  assert.ok(!('problem' in serialized));
});

test('GET /battle/rules answers for every duel language and rejects unknown ones', async () => {
  const router = createBattleRouter({}, (_req, _res, next) => next(), { queue: {} });
  const handler = routeHandler(router, 'get', '/battle/rules');
  for (const language of ['python', 'javascript', 'java', 'cpp']) {
    const rules = await callRules(handler, { language });
    assert.equal(rules.language, language);
    assert.equal(rules.submissionLimit, 3);
    assert.equal(rules.timeLimitMinutes, 30);
  }
  assert.equal((await callRules(handler, {})).language, 'python');
  await assert.rejects(callRules(handler, { language: 'sql' }),
    error => error.code === 'UNSUPPORTED_LANGUAGE' && error.status === 400);
});

test('match deadline and expiry follow the advertised time limit', () => {
  const start = new Date('2026-12-08T10:00:00Z');
  assert.equal(matchDeadline(start).toISOString(), '2026-12-08T10:30:00.000Z');
  assert.equal(isMatchExpired({ startedAt: start }, new Date('2026-12-08T10:29:59Z')), false);
  assert.equal(isMatchExpired({ startedAt: start }, new Date('2026-12-08T10:30:00Z')), true);
  assert.equal(isMatchExpired({ startedAt: null }), false);
});

test('staging env overrides shorten limits and invalid values fail fast', () => {
  const entry = new URL('../src/battle/rules.js', import.meta.url).href;
  const read = env => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    `import(${JSON.stringify(entry)}).then(m => process.stdout.write(JSON.stringify(m.MATCH_RULES)))`,
  ], { env: { ...process.env, ...env }, encoding: 'utf8' }));
  const shortened = read({ BATTLE_TIME_LIMIT_MINUTES: '1', BATTLE_SUBMISSION_LIMIT: '2' });
  assert.equal(shortened.timeLimitMinutes, 1);
  assert.equal(shortened.submissionLimit, 2);
  assert.throws(() => execFileSync(process.execPath, ['--input-type=module', '-e',
    `import(${JSON.stringify(entry)})`,
  ], { env: { ...process.env, BATTLE_TIME_LIMIT_MINUTES: '0' }, stdio: 'pipe' }));
});

test('a judge infrastructure failure is rejected and never counts as a submission', async () => {
  const prisma = createMatchPrisma();
  await assert.rejects(submitBattleSolution(prisma, {
    matchId: 'match-1', userId: 'player-a', sourceCode: 'solution',
    judge: async () => { throw new Error('judge container unavailable'); }
  }), /judge container unavailable/);
  assert.equal(prisma.state.players.find(player => player.userId === 'player-a').submissionsUsed, 0);
  assert.equal(prisma.state.status, 'ACTIVE');
});

test('an exhausted player cannot submit again and the judge is not called', async () => {
  const prisma = createMatchPrisma({ players: [
    { userId: 'player-a', seat: 0, submittedAt: null, submissionsUsed: 3 },
    { userId: 'player-b', seat: 1, submittedAt: null, submissionsUsed: 0 }
  ] });
  let judged = false;
  await assert.rejects(
    submitBattleSolution(prisma, {
      matchId: 'match-1', userId: 'player-a', sourceCode: 'solution',
      judge: async () => { judged = true; return { status: 'ACCEPTED', passedCases: 1, totalCases: 1 }; }
    }),
    error => error.code === 'SUBMISSION_LIMIT_REACHED'
  );
  assert.equal(judged, false);
  assert.equal(prisma.state.status, 'ACTIVE');
});

test('parallel submissions cannot exceed the per-player cap', async () => {
  const prisma = createMatchPrisma();
  let judged = 0;
  const judge = async () => {
    judged += 1;
    await new Promise(resolve => setTimeout(resolve, 5));
    return { status: 'WRONG_ANSWER', passedCases: 0, totalCases: 1 };
  };
  const results = await Promise.allSettled(Array.from({ length: 6 }, (_, index) =>
    submitBattleSolution(prisma, { matchId: 'match-1', userId: 'player-a', sourceCode: 'wrong-' + index, judge })));
  const rejected = results.filter(result => result.status === 'rejected');
  assert.equal(judged, MATCH_RULES.submissionLimit);
  assert.equal(rejected.length, 6 - MATCH_RULES.submissionLimit);
  assert.ok(rejected.every(result => result.reason.code === 'SUBMISSION_LIMIT_REACHED'));
  assert.equal(prisma.state.players.find(player => player.userId === 'player-a').submissionsUsed, MATCH_RULES.submissionLimit);
  assert.equal(prisma.state.players.find(player => player.userId === 'player-b').submissionsUsed, 0);
});

test('parallel accepted solutions settle once and the judge is capped', async () => {
  const prisma = createMatchPrisma();
  let judged = 0;
  const judge = async () => {
    judged += 1;
    await new Promise(resolve => setTimeout(resolve, 5));
    return { status: 'ACCEPTED', passedCases: 1, totalCases: 1 };
  };
  const results = await Promise.allSettled(Array.from({ length: 6 }, (_, index) =>
    submitBattleSolution(prisma, { matchId: 'match-1', userId: 'player-a', sourceCode: 'accepted-' + index, judge })));
  const rejected = results.filter(result => result.status === 'rejected');
  assert.equal(judged, MATCH_RULES.submissionLimit);
  assert.equal(rejected.length, 6 - MATCH_RULES.submissionLimit);
  assert.ok(rejected.every(result => result.reason.code === 'SUBMISSION_LIMIT_REACHED'));
  assert.equal(prisma.state.status, 'COMPLETED');
  assert.equal(prisma.state.winnerId, 'player-a');
  const settled = results.filter(result => result.status === 'fulfilled' && result.value.settled);
  assert.equal(settled.length, 1);
});

test('an in-flight attempt blocks the exhaustion draw and its verdict still wins', async () => {
  const prisma = createMatchPrisma({ players: [
    { userId: 'player-a', seat: 0, submittedAt: null, submissionsUsed: 2, pendingAttempts: 0 },
    { userId: 'player-b', seat: 1, submittedAt: null, submissionsUsed: 2, pendingAttempts: 0 }
  ] });
  let releaseJudge;
  const judgeGate = new Promise(resolve => { releaseJudge = resolve; });
  let judgingStarted;
  const started = new Promise(resolve => { judgingStarted = resolve; });
  const pendingWinner = submitBattleSolution(prisma, {
    matchId: 'match-1', userId: 'player-b', sourceCode: 'solution',
    judge: async () => { judgingStarted(); await judgeGate; return { status: 'ACCEPTED', passedCases: 1, totalCases: 1 }; }
  });
  await started;
  const rejected = await submitBattleSolution(prisma, {
    matchId: 'match-1', userId: 'player-a', sourceCode: 'wrong',
    judge: async () => ({ status: 'WRONG_ANSWER', passedCases: 0, totalCases: 1 })
  });
  assert.equal(rejected.matchCompleted, false);
  assert.equal(prisma.state.status, 'ACTIVE');
  assert.equal(prisma.state.draws.length, 0);
  assert.equal(prisma.state.players.find(player => player.userId === 'player-b').pendingAttempts, 1);
  releaseJudge();
  const winner = await pendingWinner;
  assert.equal(winner.settled, true);
  assert.equal(winner.winnerId, 'player-b');
  assert.equal(prisma.state.status, 'COMPLETED');
  assert.equal(prisma.state.winnerId, 'player-b');
  assert.ok(prisma.state.draws.every(row => !row.data.draws));
});

test('the expiry sweep waits for an attempt that is still being judged', async () => {
  const prisma = createMatchPrisma({ startedAt: new Date(Date.now() - 31 * 60_000), players: [
    { userId: 'player-a', seat: 0, submittedAt: null, submissionsUsed: 1, pendingAttempts: 1, pendingSince: new Date() },
    { userId: 'player-b', seat: 1, submittedAt: null, submissionsUsed: 0, pendingAttempts: 0 }
  ] });
  assert.deepEqual(await sweepExpiredMatches(prisma, new Date()), []);
  assert.equal(prisma.state.status, 'ACTIVE');
  prisma.state.players.find(player => player.userId === 'player-a').pendingAttempts = 0;
  assert.deepEqual(await sweepExpiredMatches(prisma, new Date()), ['match-1']);
  assert.equal(prisma.state.status, 'COMPLETED');
});

test('the sweep releases a pending marker left by a dead judging process', async () => {
  const prisma = createMatchPrisma({ startedAt: new Date(Date.now() - 31 * 60_000), players: [
    { userId: 'player-a', seat: 0, submittedAt: null, submissionsUsed: 1, pendingAttempts: 1,
      pendingSince: new Date(Date.now() - PENDING_ATTEMPT_TTL_MS - 60_000) },
    { userId: 'player-b', seat: 1, submittedAt: null, submissionsUsed: 0, pendingAttempts: 0, pendingSince: null }
  ] });
  assert.deepEqual(await sweepExpiredMatches(prisma, new Date()), ['match-1']);
  assert.equal(prisma.state.status, 'COMPLETED');
  assert.equal(prisma.state.winnerId, null);
  assert.equal(prisma.state.draws.length, 2);
  const drained = prisma.state.players.find(player => player.userId === 'player-a');
  assert.equal(drained.pendingAttempts, 0);
  assert.equal(drained.pendingSince, null);
});

test('a submission after the deadline does not cut off an in-flight attempt', async () => {
  const prisma = createMatchPrisma({ startedAt: new Date(Date.now() - 31 * 60_000), players: [
    { userId: 'player-a', seat: 0, submittedAt: null, submissionsUsed: 1, pendingAttempts: 1, pendingSince: new Date() },
    { userId: 'player-b', seat: 1, submittedAt: null, submissionsUsed: 0, pendingAttempts: 0 }
  ] });
  let judged = false;
  await assert.rejects(
    submitBattleSolution(prisma, {
      matchId: 'match-1', userId: 'player-b', sourceCode: 'solution',
      judge: async () => { judged = true; return { status: 'ACCEPTED', passedCases: 1, totalCases: 1 }; }
    }),
    error => error.code === 'MATCH_EXPIRED'
  );
  assert.equal(judged, false);
  assert.equal(prisma.state.status, 'ACTIVE');
  assert.equal(prisma.state.draws.length, 0);
});

test('when both players have used all submissions the rejected attempt settles a draw', async () => {
  const prisma = createMatchPrisma({ players: [
    { userId: 'player-a', seat: 0, submittedAt: null, submissionsUsed: 3 },
    { userId: 'player-b', seat: 1, submittedAt: null, submissionsUsed: 2 }
  ] });
  const result = await submitBattleSolution(prisma, {
    matchId: 'match-1', userId: 'player-b', sourceCode: 'wrong',
    judge: async () => ({ status: 'WRONG_ANSWER', passedCases: 0, totalCases: 1 })
  });
  assert.equal(result.matchCompleted, true);
  assert.equal(result.winnerId, null);
  assert.equal(result.submissionsUsed, 3);
  assert.equal(result.submissionsRemaining, 0);
  assert.equal(prisma.state.status, 'COMPLETED');
  assert.deepEqual(prisma.state.draws.map(row => row.userId).sort(), ['player-a', 'player-b']);
  assert.ok(prisma.state.ratingDeltas.every(row => row.data.ratingDelta === 0));
});

test('a memory or output limit verdict consumes the attempt and keeps its exact form', async () => {
  for (const judged of ['MEMORY_LIMIT', 'OUTPUT_LIMIT']) {
    const prisma = createMatchPrisma();
    const result = await submitBattleSolution(prisma, {
      matchId: 'match-1', userId: 'player-a', sourceCode: 'bomb',
      judge: async () => ({ status: judged, passedCases: 0, totalCases: 1 })
    });
    assert.equal(result.status, judged, 'the response keeps the exact verdict');
    assert.equal(result.submissionsUsed, 1);
    const me = prisma.state.players.find(player => player.userId === 'player-a');
    assert.equal(me.submissionsUsed, 1);
    assert.equal(me.pendingAttempts, 0);
    assert.equal(me.verdict, 'RUNTIME_ERROR', 'MatchPlayer keeps the SubmissionStatus enum');
    assert.equal(prisma.state.submissions[0].verdict, judged, 'the ledger stores the exact verdict');
    assert.equal(prisma.state.status, 'ACTIVE');
  }
});

test('a submission after the time limit settles a draw and rejects the attempt', async () => {
  const prisma = createMatchPrisma({ startedAt: new Date(Date.now() - 31 * 60_000) });
  let judged = false;
  await assert.rejects(
    submitBattleSolution(prisma, {
      matchId: 'match-1', userId: 'player-a', sourceCode: 'solution',
      judge: async () => { judged = true; return { status: 'ACCEPTED', passedCases: 1, totalCases: 1 }; }
    }),
    error => error.code === 'MATCH_EXPIRED'
  );
  assert.equal(judged, false);
  assert.equal(prisma.state.status, 'COMPLETED');
  assert.equal(prisma.state.winnerId, null);
  assert.equal(prisma.state.draws.length, 2);
});

test('the time-limit sweep settles matches older than the advertised limit only', async () => {
  const prisma = createMatchPrisma({ startedAt: new Date(Date.now() - 31 * 60_000) });
  const now = new Date();
  const settled = await sweepExpiredMatches(prisma, now);
  assert.deepEqual(settled, ['match-1']);
  assert.equal(prisma.state.status, 'COMPLETED');
  assert.equal(prisma.state.draws.length, 2);
  assert.equal(prisma.state.findManyArgs.where.status, 'ACTIVE');
  assert.equal(
    prisma.state.findManyArgs.where.startedAt.lte.getTime(),
    now.getTime() - MATCH_RULES.timeLimitMinutes * 60_000
  );
});
