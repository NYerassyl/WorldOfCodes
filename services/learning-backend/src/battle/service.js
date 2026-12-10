import { randomBytes, randomUUID } from 'node:crypto';
import { AppError } from '../lib/errors.js';
import { rankForPoints } from './ranks.js';
import {
  rankedWin, rankedAbandon, doubleAbandonPenalty, seasonWindow, seasonWindowFromId,
} from './rating.js';
import { AFK_INACTIVITY_MS, BATTLE_LANGUAGES, LOBBY_READY_TTL_MS, MATCH_RULES, PENDING_ATTEMPT_TTL_MS, isMatchExpired, publicMatchRules } from './rules.js';
import { getJudgableProblem } from '../problems/service.js';
import { judgeLearning } from '../problems/learningJudge.js';
import { logLimitViolation } from '../problems/limitAudit.js';
import { claimBattleSubmission, discardBattleSubmission, finishBattleSubmission } from './submissions.js';

// Every judged attempt counts, including compile/runtime errors and case
// timeouts. MEMORY_LIMIT/OUTPUT_LIMIT keep their exact form in BattleSubmission;
// MatchPlayer.verdict (a SubmissionStatus) and the legacy settlement path still
// store them as RUNTIME_ERROR.
const JUDGE_VERDICTS = ['ACCEPTED', 'WRONG_ANSWER', 'RUNTIME_ERROR', 'TIME_LIMIT', 'MEMORY_LIMIT', 'OUTPUT_LIMIT'];
const STORED_VERDICT = { MEMORY_LIMIT: 'RUNTIME_ERROR', OUTPUT_LIMIT: 'RUNTIME_ERROR' };

const publicMatchSelect = {
  id: true, type: true, status: true, problemId: true, winnerId: true,
  startedAt: true, completedAt: true, lobbyDeadline: true, endReason: true,
  problem: { select: { language: true, difficulty: true, _count: { select: { testCases: true } } } },
  players: { select: { userId: true, seat: true, submittedAt: true, verdict: true, submissionsUsed: true, readyAt: true, ratingDelta: true, disconnectedAt: true,
    ratingBefore: true, lastActiveAt: true,
    user: { select: { nickname: true, avatarUrl: true } } }, orderBy: { seat: 'asc' } }
};

// Attach the rules players saw before the match so REST, Socket.IO and the UI
// all speak from one server-owned payload. Until both players are ready the
// match is a PENDING lobby: it may show the rule card (language, difficulty,
// test count) but never the problem id, because GET /problems/:id is public and
// would let a lobby player pre-read the exercise.
export function serializeMatch(match) {
  if (!match) return match;
  const { problem, problemId, players, ...rest } = match;
  const pending = match.status === 'PENDING';
  return {
    ...rest,
    ...(pending ? {} : { problemId }),
    rules: publicMatchRules({
      language: problem?.language,
      difficulty: problem?.difficulty ?? null,
      testCaseCount: problem?._count?.testCases ?? null
    }),
    lobby: pending
      ? { readySeconds: MATCH_RULES.readySeconds, deadline: match.lobbyDeadline ?? null }
      : null,
    players: Array.isArray(players)
      ? players.map(player => ({
        ...player,
        ready: Boolean(player.readyAt),
        disconnected: Boolean(player.disconnectedAt)
      }))
      : players
  };
}

function retryableConflict(error) {
  // A raw `$queryRaw` (FOR UPDATE locks) surfaces Postgres 40001/40P01 as P2010
  // with the DB code in meta, not as Prisma's P2034. Detect every form.
  const code = error?.code;
  const metaCode = error?.meta?.code;
  const text = `${error?.message || ''} ${error?.meta?.message || ''}`;
  return ['P2034', '40001', '40P01'].includes(code) ||
    ['40001', '40P01'].includes(metaCode) ||
    /deadlock detected|serialization failure|could not serialize access/i.test(text);
}

function assertCode(code) {
  if (typeof code !== 'string' || code.length < 1 || code.length > 20_000) {
    throw new AppError(400, 'INVALID_INPUT', 'code must contain 1–20000 characters');
  }
}

async function pickProblem(prisma, language = 'python') {
  const choices = await prisma.problem.findMany({
    where: { isPublished: true, isLessonExercise: false, language, OR: [{ lessonId: null }, { lesson: { topic: { course: { isPublished: true } } } }] },
    select: { id: true }, orderBy: { id: 'asc' }, take: 100
  });
  if (!choices.length) throw new AppError(503, 'NO_BATTLE_PROBLEMS', `No published ${language} problems are available`);
  return choices[Math.floor(Math.random() * choices.length)].id;
}

async function getBattleProblem(prisma, problemId, language) {
  const selectedProblemId = problemId || await pickProblem(prisma, language);
  const problem = await getJudgableProblem(prisma, selectedProblemId);
  if (problem.isLessonExercise || !BATTLE_LANGUAGES.includes(problem.language) || !Array.isArray(problem.testCases) || !problem.testCases.length) {
    throw new AppError(503, 'BATTLE_PROBLEM_UNAVAILABLE', 'Selected problem cannot be judged');
  }
  return { id: selectedProblemId, language: problem.language, difficulty: problem.difficulty ?? null, testCaseCount: problem.testCases.length };
}

async function ensureRating(tx, userId) {
  return tx.rating.upsert({ where: { userId }, create: { userId }, update: {} });
}

async function lockBattleUsers(tx, userIds) {
  const sorted = [...new Set(userIds)].sort();
  if (sorted.length !== userIds.length) throw new AppError(400, 'INVALID_PLAYERS', 'Players must be distinct');
  for (const userId of sorted) {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
  }
}

async function lockMatch(tx, matchId) {
  await tx.$queryRaw`SELECT "id" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE`;
}

async function loadActiveMatch(tx, matchId) {
  const match = await tx.match.findUnique({ where: { id: matchId }, include: { players: true } });
  if (!match || match.status !== 'ACTIVE' || match.players.length !== 2) return null;
  return match;
}

async function expirePendingInvitesForUser(tx, userId, now = new Date()) {
  // Only unaccepted invitations expire here. A joined friendly match has a
  // lobbyDeadline instead: its 60-second ready window is closed by the lobby
  // sweep as CANCELLED, not misreported as an expired invitation.
  const rows = await tx.matchReservation.findMany({
    where: { userId, kind: 'FRIENDLY', expiresAt: { lte: now }, match: { status: 'PENDING', lobbyDeadline: null } },
    select: { matchId: true }
  });
  for (const row of rows) {
    await tx.match.updateMany({ where: { id: row.matchId, type: 'FRIENDLY', status: 'PENDING' },
      data: { status: 'EXPIRED', completedAt: now } });
    await tx.friendBattle.deleteMany({ where: { matchId: row.matchId } });
    await tx.matchReservation.deleteMany({ where: { userId, matchId: row.matchId } });
  }
}

async function releaseReservations(tx, matchId) {
  await tx.matchReservation.deleteMany({ where: { matchId } });
}

async function ensureSeason(tx, now) {
  const window = seasonWindow(now);
  await tx.season.upsert({
    where: { id: window.id },
    create: { id: window.id, name: window.name, startsAt: window.startsAt, endsAt: window.endsAt },
    update: {}
  });
  return window;
}

function outcomeData(row, kind, delta, { abandon = false } = {}) {
  const applied = Math.max(-row.points, delta);
  const data = { points: row.points + applied, matchesPlayed: row.matchesPlayed + 1 };
  if (kind === 'WIN') {
    const streak = row.winStreak + 1;
    Object.assign(data, { wins: row.wins + 1, winStreak: streak, bestStreak: Math.max(row.bestStreak, streak) });
  } else if (kind === 'LOSS') {
    Object.assign(data, { losses: row.losses + 1, winStreak: 0 });
    if (abandon) data.abandons = row.abandons + 1;
  } else if (kind === 'DRAW') {
    Object.assign(data, { draws: row.draws + 1, winStreak: 0 });
  } else if (kind === 'PENALTY') {
    Object.assign(data, { winStreak: 0, abandons: row.abandons + 1 });
  } else {
    throw new TypeError('Unknown rating outcome: ' + kind);
  }
  return { applied, data };
}

async function applyPlayerOutcome(tx, userId, seasonId, kind, delta, options) {
  const overall = await ensureRating(tx, userId);
  const overallOutcome = outcomeData(overall, kind, delta, options);
  await tx.rating.update({ where: { userId }, data: overallOutcome.data });
  let seasonDelta = null;
  if (seasonId) {
    const season = await tx.seasonRating.upsert({
      where: { seasonId_userId: { seasonId, userId } },
      create: { seasonId, userId },
      update: {}
    });
    const seasonOutcome = outcomeData(season, kind, delta, options);
    await tx.seasonRating.update({
      where: { seasonId_userId: { seasonId, userId } },
      data: seasonOutcome.data
    });
    seasonDelta = seasonOutcome.applied;
  }
  return { delta: overallOutcome.applied, seasonDelta };
}

async function preMatchState(tx, player) {
  const row = await ensureRating(tx, player.userId);
  return {
    points: Number.isInteger(player.ratingBefore) ? player.ratingBefore : row.points,
    matchesPlayed: Number.isInteger(player.matchesBefore) ? player.matchesBefore : row.matchesPlayed,
    streak: Number.isInteger(player.streakBefore) ? player.streakBefore : row.winStreak,
  };
}

async function markMatchPlayer(tx, matchId, userId, data) {
  await tx.matchPlayer.update({ where: { matchId_userId: { matchId, userId } }, data });
}

async function withSerializableRetry(prisma, work) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      // Battle settlement updates the match, reservations, season rating and
      // both player rows atomically. On a pooled production database that can
      // exceed Prisma's 5s interactive-transaction default, especially when
      // another submit is committing at the same time. Keep the atomicity but
      // give the bounded settlement enough time to finish.
      return await prisma.$transaction(work, {
        isolationLevel: 'Serializable',
        maxWait: 10_000,
        timeout: 15_000
      });
    } catch (error) {
      if (!retryableConflict(error) || attempt === 4) throw error;
      // Let the transaction that currently owns the match row finish before
      // retrying. This is especially important when both players submit as
      // the time limit expires and both paths try to settle a draw.
      await new Promise(resolve => setTimeout(resolve, 40 * (attempt + 1)));
    }
  }
  return undefined;
}

export async function createMatch(prisma, { userIds, type = 'RANKED', problemId }) {
  if (type !== 'RANKED') throw new AppError(400, 'INVALID_MATCH_TYPE', 'Use a friendly invite to create a FRIENDLY battle');
  if (!Array.isArray(userIds) || userIds.length !== 2 || !userIds[0] || !userIds[1] || userIds[0] === userIds[1]) {
    throw new AppError(400, 'INVALID_PLAYERS', 'A battle requires two different players');
  }
  const problem = await getBattleProblem(prisma, problemId);
  try {
    return await prisma.$transaction(async tx => {
      await lockBattleUsers(tx, userIds);
      const sortedIds = [...userIds].sort();
      for (const userId of sortedIds) {
        const queued = await tx.matchQueueTicket.findUnique({ where: { userId }, select: { userId: true } });
        if (queued) throw new AppError(409, 'ALREADY_QUEUED', 'A player is already waiting in matchmaking');
      }
      const now = new Date();
      for (const userId of sortedIds) await expirePendingInvitesForUser(tx, userId, now);
      for (const userId of sortedIds) {
        const live = await tx.matchReservation.findFirst({ where: { userId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }], match: { status: { in: ['PENDING','ACTIVE'] } } }, select: { userId: true } });
        const legacy = await tx.matchPlayer.findFirst({ where: { userId, match: { status: { in: ['PENDING','ACTIVE'] } } }, select: { userId: true } });
        if (live || legacy) throw new AppError(409, 'ACTIVE_MATCH_EXISTS', 'A player already has an active or pending match');
      }
      const ratings = await Promise.all(userIds.map(id => ensureRating(tx, id)));
      const ratingsById = new Map(ratings.map(rating => [rating.userId, rating]));
      // The database primary key on MatchReservation.userId is the cross-mode
      // concurrency gate; the user-row locks serialize all battle creation paths.
      const match = await tx.match.create({ data: {
        type: 'RANKED', status: 'ACTIVE', problemId: problem.id, startedAt: now,
        players: { create: userIds.map((userId, seat) => {
          const rating = ratingsById.get(userId);
          return {
            userId, seat, ratingBefore: rating.points,
            matchesBefore: rating.matchesPlayed, streakBefore: rating.winStreak,
            lastActiveAt: now
          };
        }) }
      }, select: publicMatchSelect });
      await tx.matchReservation.createMany({ data: sortedIds.map(userId => ({ userId, matchId: match.id, kind: 'RANKED' })) });
      return serializeMatch(match);
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (['P2002','P2034','23505','40001','40P01'].includes(error?.code)) {
      throw new AppError(409, 'ACTIVE_MATCH_EXISTS', 'A player was reserved by another match');
    }
    throw error;
  }
}

export async function createFriendlyInvite(prisma, userId, { language = 'python' } = {}) {
  if (!BATTLE_LANGUAGES.includes(language)) {
    throw new AppError(400, 'UNSUPPORTED_LANGUAGE', `Supported battle languages: ${BATTLE_LANGUAGES.join(', ')}`);
  }
  const problem = await getBattleProblem(prisma, undefined, language);
  const inviteCode = randomBytes(6).toString('base64url').toUpperCase();
  try {
    const result = await prisma.$transaction(async tx => {
      await lockBattleUsers(tx, [userId]);
      const queued = await tx.matchQueueTicket.findUnique({ where: { userId }, select: { userId: true } });
      if (queued) throw new AppError(409, 'ALREADY_QUEUED', 'Leave ranked matchmaking before creating a friendly invite');
      const now = new Date();
      await expirePendingInvitesForUser(tx, userId, now);
      const live = await tx.matchReservation.findFirst({ where: { userId,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        match: { status: { in: ['PENDING','ACTIVE'] } } }, select: { userId: true } });
      const legacy = await tx.matchPlayer.findFirst({ where: { userId,
        match: { status: { in: ['PENDING','ACTIVE'] } } }, select: { userId: true } });
      if (live || legacy) throw new AppError(409, 'ACTIVE_MATCH_EXISTS', 'You already have an active or pending match');
      const created = await tx.match.create({ data: {
        type: 'FRIENDLY', status: 'PENDING', problemId: problem.id, startedAt: null,
        players: { create: [{ userId, seat: 0, lastActiveAt: now }] }
      }, select: { id: true } });
      const expiresAt = new Date(now.getTime() + 30 * 60_000);
      await tx.matchReservation.create({ data: { userId, matchId: created.id, kind: 'FRIENDLY', expiresAt } });
      await tx.friendBattle.create({ data: { matchId: created.id, inviteCode, createdById: userId, expiresAt } });
      return created;
    }, { isolationLevel: 'Serializable' });
    return { matchId: result.id, inviteCode, expiresInSeconds: 1800, rules: publicMatchRules(problem) };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (['P2002','P2034','23505','40001','40P01'].includes(error?.code)) {
      throw new AppError(409, 'ACTIVE_MATCH_EXISTS', 'A player already has an active or pending match');
    }
    throw error;
  }
}

export async function joinFriendlyInvite(prisma, userId, inviteCode) {
  if (typeof inviteCode !== 'string' || !inviteCode.trim()) throw new AppError(400, 'INVALID_INVITE', 'A valid invite code is required');
  try {
    const result = await prisma.$transaction(async tx => {
      const invite = await tx.friendBattle.findUnique({
        where: { inviteCode: inviteCode.trim().toUpperCase() },
        include: { match: { include: { players: true } } }
      });
      if (!invite) throw new AppError(404, 'INVITE_NOT_FOUND', 'Invite is invalid or expired');
      if (invite.expiresAt <= new Date()) {
        await tx.match.updateMany({ where: { id: invite.matchId, type: 'FRIENDLY', status: 'PENDING' },
          data: { status: 'EXPIRED', completedAt: new Date() } });
        await tx.friendBattle.deleteMany({ where: { id: invite.id } });
        await releaseReservations(tx, invite.matchId);
        return { expired: true };
      }
      if (invite.createdById === userId) throw new AppError(409, 'CANNOT_JOIN_OWN_INVITE', 'You cannot join your own invite');
      if (invite.match.type !== 'FRIENDLY' || invite.match.status !== 'PENDING') throw new AppError(409, 'INVITE_ALREADY_USED', 'This invite is no longer available');
      if (invite.match.players.length !== 1 || invite.match.players[0].userId !== invite.createdById || invite.match.players[0].seat !== 0) {
        throw new AppError(409, 'MATCH_FULL', 'This battle already has two players');
      }
      await lockBattleUsers(tx, [invite.createdById, userId]);
      const queued = await tx.matchQueueTicket.findUnique({ where: { userId }, select: { userId: true } });
      if (queued) throw new AppError(409, 'ALREADY_QUEUED', 'Leave ranked matchmaking before joining a friendly battle');
      await expirePendingInvitesForUser(tx, userId, new Date());
      const existing = await tx.matchReservation.findUnique({ where: { userId }, select: { userId: true } });
      const legacy = await tx.matchPlayer.findFirst({ where: { userId, match: { status: { in: ['PENDING','ACTIVE'] } } }, select: { userId: true } });
      if (existing || legacy) throw new AppError(409, 'ACTIVE_MATCH_EXISTS', 'You already have an active or pending match');
      await tx.matchReservation.create({ data: { userId, matchId: invite.matchId, kind: 'FRIENDLY' } });
      // The friend accepted the invite: the match becomes a ready lobby. It
      // stays PENDING until both players press Ready; the 60-second window
      // starts now and is persisted for restart recovery.
      const now = new Date();
      await tx.matchPlayer.create({ data: { matchId: invite.matchId, userId, seat: 1, lastActiveAt: now } });
      const lobbyDeadline = new Date(now.getTime() + LOBBY_READY_TTL_MS);
      await tx.matchReservation.updateMany({ where: { matchId: invite.matchId }, data: { expiresAt: lobbyDeadline } });
      const opened = await tx.match.updateMany({ where: { id: invite.matchId, type: 'FRIENDLY', status: 'PENDING', lobbyDeadline: null },
        data: { lobbyDeadline } });
      if (opened.count !== 1) throw new AppError(409, 'INVITE_ALREADY_USED', 'This invite is no longer available');
      await tx.friendBattle.delete({ where: { id: invite.id } });
      return { match: serializeMatch(await tx.match.findUnique({ where: { id: invite.matchId }, select: publicMatchSelect })) };
    }, { isolationLevel: 'Serializable' });
    if (result.expired) throw new AppError(404, 'INVITE_NOT_FOUND', 'Invite is invalid or expired');
    return result.match;
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (['P2002','P2034','P2025','23505','40001','40P01'].includes(error?.code)) {
      throw new AppError(409, 'INVITE_ALREADY_USED', 'Invite or player reservation changed concurrently');
    }
    throw error;
  }
}

const publicMatchById = (tx, matchId) =>
  tx.match.findUnique({ where: { id: matchId }, select: publicMatchSelect });

// One Ready press per player. The match starts exactly once: the transition is
// a conditional PENDING -> ACTIVE under a Match row lock, so simultaneous
// presses activate at most one time and a repeated press after activation is an
// idempotent success.
export async function markMatchReady(prisma, { matchId, userId }) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(async tx => {
        const locked = await tx.$queryRaw`SELECT "id" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE`;
        if (!locked.length) throw new AppError(404, 'BATTLE_NOT_FOUND', 'Battle not found');
        const match = await tx.match.findUnique({ where: { id: matchId }, include: { players: true } });
        const me = match?.players.find(player => player.userId === userId);
        if (!match || !me) {
          throw new AppError(404, 'BATTLE_NOT_FOUND', 'Battle not found');
        }
        if (match.status === 'ACTIVE') {
          return { match: serializeMatch(await publicMatchById(tx, matchId)), activated: false };
        }
        if (match.status !== 'PENDING') throw new AppError(409, 'LOBBY_CLOSED', 'This ready lobby is no longer open');
        if (match.players.length !== 2) throw new AppError(409, 'MATCH_NOT_READY', 'Battle is waiting for the second player');
        const now = new Date();
        if (match.lobbyDeadline && match.lobbyDeadline <= now) {
          throw new AppError(409, 'LOBBY_EXPIRED', 'The ready lobby has expired; join matchmaking again');
        }
        await tx.matchPlayer.updateMany({ where: { matchId, userId }, data: {
          readyAt: me.readyAt ?? now, lastActiveAt: now, disconnectedAt: null
        } });
        const fresh = await tx.match.findUnique({ where: { id: matchId }, include: { players: true } });
        let activated = false;
        if (fresh?.status === 'PENDING' && fresh.players.length === 2 && fresh.players.every(player => player.readyAt)) {
          const started = await tx.match.updateMany({
            where: { id: matchId, status: 'PENDING' },
            data: { status: 'ACTIVE', startedAt: now, lobbyDeadline: null }
          });
          activated = started.count === 1;
          if (activated) await tx.matchReservation.updateMany({ where: { matchId }, data: { expiresAt: null } });
        }
        return { match: serializeMatch(await publicMatchById(tx, matchId)), activated };
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      if (!retryableConflict(error) || attempt === 2) throw error;
    }
  }
}

// A lobby whose ready window ended without both presses is CANCELLED: no
// rating change, no penalty, reservations released. The deadline is persisted,
// so a restarted or additional server instance sweeps the same lobby exactly.
export async function sweepExpiredLobbies(prisma, now = new Date()) {
  const rows = await prisma.match.findMany({
    where: { status: 'PENDING', lobbyDeadline: { lte: now } },
    select: { id: true, players: { select: { userId: true } } }
  });
  const cancelled = [];
  for (const row of rows) {
    try {
      const done = await prisma.$transaction(async tx => {
        const claimed = await tx.match.updateMany({
          where: { id: row.id, status: 'PENDING', lobbyDeadline: { lte: now } },
          data: { status: 'CANCELLED', completedAt: now, lobbyDeadline: null }
        });
        if (claimed.count !== 1) return false;
        await releaseReservations(tx, row.id);
        return true;
      }, { isolationLevel: 'Serializable' });
      if (done) cancelled.push({ matchId: row.id, userIds: row.players.map(player => player.userId) });
    } catch (error) {
      if (!retryableConflict(error)) throw error;
    }
  }
  return cancelled;
}

// Reading a match or its state is itself evidence that the player is present:
// a reload restores over REST without ever opening a match socket. Persist that
// activity and clear a stale socket-disconnect badge.
async function touchMatchActivity(prisma, { matchId, userId }, now = new Date()) {
  const { count } = await prisma.matchPlayer.updateMany({
    where: { matchId, userId, match: { status: { in: ['PENDING', 'ACTIVE'] } } },
    data: { lastActiveAt: now, disconnectedAt: null }
  });
  return count > 0;
}

export async function touchActiveMatch(prisma, userId, now = new Date()) {
  const { count } = await prisma.matchPlayer.updateMany({
    where: { userId, match: { status: 'ACTIVE' } },
    data: { lastActiveAt: now, disconnectedAt: null }
  });
  return count > 0;
}

export async function getMatchForUser(prisma, matchId, userId) {
  const match = await prisma.match.findFirst({ where: { id: matchId, players: { some: { userId } } }, select: publicMatchSelect });
  if (!match) throw new AppError(404, 'BATTLE_NOT_FOUND', 'Battle not found');
  if (await touchMatchActivity(prisma, { matchId, userId })) {
    const me = match.players?.find(player => player.userId === userId);
    if (me) me.disconnectedAt = null;
  }
  return serializeMatch(match);
}

// A socket is one live client. The last socket leaving marks the player as
// disconnected for the current ACTIVE match; any activity clears the badge.
// AFK settlement uses lastActiveAt, not this flag.
export async function markMatchDisconnected(prisma, userId, now = new Date()) {
  const { count } = await prisma.matchPlayer.updateMany({
    where: { userId, match: { status: 'ACTIVE' } },
    data: { disconnectedAt: now }
  });
  return count > 0;
}

export async function markMatchConnected(prisma, userId, now = new Date()) {
  return touchActiveMatch(prisma, userId, now);
}

async function settleRankedMatch(tx, matchId, winnerId) {
  await lockMatch(tx, matchId);
  const match = await loadActiveMatch(tx, matchId);
  if (!match || match.type !== 'RANKED') return false;
  const winner = match.players.find(p => p.userId === winnerId);
  const loser = match.players.find(p => p.userId !== winnerId);
  if (!winner || !loser) return false;
  const [winnerState, loserState] = await Promise.all([preMatchState(tx, winner), preMatchState(tx, loser)]);
  const outcome = rankedWin({
    winnerRating: winnerState.points, loserRating: loserState.points,
    winnerMatchesPlayed: winnerState.matchesPlayed, loserMatchesPlayed: loserState.matchesPlayed,
    winnerStreak: winnerState.streak
  });
  const now = new Date();
  const claimed = await tx.match.updateMany({ where: { id: matchId, type: 'RANKED', status: 'ACTIVE' },
    data: { status: 'COMPLETED', winnerId, completedAt: now, endReason: 'SOLVED' } });
  if (claimed.count !== 1) return false;
  await releaseReservations(tx, matchId);
  const season = await ensureSeason(tx, now);
  const winnerResult = await applyPlayerOutcome(tx, winner.userId, season.id, 'WIN', outcome.winnerDelta);
  const loserResult = await applyPlayerOutcome(tx, loser.userId, season.id, 'LOSS', outcome.loserDelta);
  await markMatchPlayer(tx, matchId, winner.userId, { ratingBefore: winnerState.points, ratingDelta: winnerResult.delta });
  await markMatchPlayer(tx, matchId, loser.userId, { ratingBefore: loserState.points, ratingDelta: loserResult.delta });
  return true;
}

// A draw keeps both ratings untouched and is recorded in Rating.draws. It must
// wait for in-flight attempts: their verdict can still win the match, so a
// submission that was sent before the deadline is judged even after it.
async function settleDrawMatch(tx, matchId, now = new Date()) {
  const match = await tx.match.findUnique({ where: { id: matchId }, include: { players: true } });
  if (!match || match.status !== 'ACTIVE' || !['RANKED', 'FRIENDLY'].includes(match.type) || match.players.length !== 2) return false;
  if (match.players.some(player => (player.pendingAttempts ?? 0) > 0)) return false;
  await lockMatch(tx, matchId);
  const [first, second] = match.players;
  const ranked = match.type === 'RANKED';
  const [firstState, secondState] = ranked
    ? await Promise.all([preMatchState(tx, first), preMatchState(tx, second)])
    : [null, null];
  const claimed = await tx.match.updateMany({
    where: { id: matchId, status: 'ACTIVE' },
    data: { status: 'COMPLETED', completedAt: now, endReason: 'DRAW' }
  });
  if (claimed.count !== 1) return false;
  await releaseReservations(tx, matchId);
  if (ranked) {
    const season = await ensureSeason(tx, now);
    const firstResult = await applyPlayerOutcome(tx, first.userId, season.id, 'DRAW', 0);
    const secondResult = await applyPlayerOutcome(tx, second.userId, season.id, 'DRAW', 0);
    await markMatchPlayer(tx, matchId, first.userId, { ratingBefore: firstState.points, ratingDelta: firstResult.delta });
    await markMatchPlayer(tx, matchId, second.userId, { ratingBefore: secondState.points, ratingDelta: secondResult.delta });
  }
  return true;
}

async function settleForfeitMatch(tx, matchId, { winnerId, quitterId, reason = 'FORFEIT', now = new Date() }) {
  await lockMatch(tx, matchId);
  const match = await loadActiveMatch(tx, matchId);
  if (!match) return false;
  const winner = match.players.find(p => p.userId === winnerId);
  const quitter = match.players.find(p => p.userId === quitterId);
  if (!winner || !quitter) return false;
  const ranked = match.type === 'RANKED';
  const [winnerState, quitterState] = ranked
    ? await Promise.all([preMatchState(tx, winner), preMatchState(tx, quitter)])
    : [null, null];
  const outcome = ranked ? rankedAbandon({
    winnerRating: winnerState.points, loserRating: quitterState.points,
    winnerMatchesPlayed: winnerState.matchesPlayed, loserMatchesPlayed: quitterState.matchesPlayed,
    winnerStreak: winnerState.streak
  }) : null;
  const claimed = await tx.match.updateMany({ where: { id: matchId, status: 'ACTIVE' },
    data: { status: 'COMPLETED', winnerId, completedAt: now, endReason: reason } });
  if (claimed.count !== 1) return false;
  await releaseReservations(tx, matchId);
  if (ranked) {
    const season = await ensureSeason(tx, now);
    const winnerResult = await applyPlayerOutcome(tx, winner.userId, season.id, 'WIN', outcome.winnerDelta);
    const quitterResult = await applyPlayerOutcome(tx, quitter.userId, season.id, 'LOSS', outcome.loserDelta, { abandon: true });
    await markMatchPlayer(tx, matchId, winner.userId, { ratingBefore: winnerState.points, ratingDelta: winnerResult.delta });
    await markMatchPlayer(tx, matchId, quitter.userId, { ratingBefore: quitterState.points, ratingDelta: quitterResult.delta });
  }
  return true;
}

// Both sides were AFK (no submission and disconnected): no winner, both lose
// the double-abandon penalty. Friendly matches settle without a rating change.
async function settleDoubleAbandon(tx, matchId, now = new Date()) {
  await lockMatch(tx, matchId);
  const match = await loadActiveMatch(tx, matchId);
  if (!match) return false;
  const claimed = await tx.match.updateMany({ where: { id: matchId, status: 'ACTIVE' },
    data: { status: 'COMPLETED', winnerId: null, completedAt: now, endReason: 'AFK' } });
  if (claimed.count !== 1) return false;
  await releaseReservations(tx, matchId);
  if (match.type !== 'RANKED') return true;
  const season = await ensureSeason(tx, now);
  const penalty = doubleAbandonPenalty();
  for (const player of match.players) {
    const result = await applyPlayerOutcome(tx, player.userId, season.id, 'PENALTY', penalty);
    await markMatchPlayer(tx, matchId, player.userId, { ratingDelta: result.delta });
  }
  return true;
}

/**
 * The 30-minute limit is settled lazily by the sweep: zero submissions AND no
 * recorded activity for the AFK window is an AFK forfeit; both AFK is a double
 * abandon, otherwise a draw with no rating change. Socket disconnect alone is
 * not enough, so a reload or a short navigation cannot cause a false forfeit.
 */
export async function settleExpiredMatch(prisma, matchId, now = new Date()) {
  return withSerializableRetry(prisma, async tx => {
    await lockMatch(tx, matchId);
    const match = await loadActiveMatch(tx, matchId);
    if (!match) return false;
    // A verdict still being judged can change the result, so neither an AFK
    // forfeit nor a draw may settle around it.
    if (match.players.some(player => (player.pendingAttempts ?? 0) > 0)) return false;
    const cutoff = now.getTime() - AFK_INACTIVITY_MS;
    const inactive = match.players.filter(player => {
      if ((player.submissionsUsed ?? 0) > 0) return false;
      const lastActive = player.lastActiveAt ?? match.startedAt ?? match.createdAt;
      return Boolean(lastActive) && new Date(lastActive).getTime() <= cutoff;
    });
    if (inactive.length === 2) return settleDoubleAbandon(tx, matchId, now);
    if (inactive.length === 1) {
      const winner = match.players.find(player => player.userId !== inactive[0].userId);
      return settleForfeitMatch(tx, matchId, {
        winnerId: winner.userId, quitterId: inactive[0].userId, reason: 'AFK', now
      });
    }
    return settleDrawMatch(tx, matchId, now);
  });
}

export async function forfeitBattleMatch(prisma, { matchId, userId }) {
  const now = new Date();
  try {
    return await withSerializableRetry(prisma, async tx => {
      await lockMatch(tx, matchId);
      const match = await tx.match.findUnique({ where: { id: matchId }, include: { players: true } });
      if (!match || !match.players.some(player => player.userId === userId)) {
        throw new AppError(404, 'ACTIVE_MATCH_NOT_FOUND', 'Active battle not found');
      }
      if (match.status === 'PENDING') {
        // Leaving a ready lobby cancels it: no winner and no rating change.
        const cancelled = await tx.match.updateMany({
          where: { id: matchId, status: 'PENDING' },
          data: { status: 'CANCELLED', completedAt: now, endReason: 'LOBBY_CANCELLED', lobbyDeadline: null }
        });
        if (cancelled.count !== 1) throw new AppError(409, 'MATCH_ALREADY_SETTLED', 'The battle has already been settled');
        await releaseReservations(tx, matchId);
        return { match: serializeMatch(await publicMatchById(tx, matchId)), cancelled: true };
      }
      if (match.status !== 'ACTIVE' || match.players.length !== 2) {
        throw new AppError(409, 'MATCH_ALREADY_SETTLED', 'The battle has already been settled');
      }
      const opponent = match.players.find(player => player.userId !== userId);
      const settled = await settleForfeitMatch(tx, matchId, {
        winnerId: opponent.userId, quitterId: userId, reason: 'FORFEIT', now
      });
      if (!settled) throw new AppError(409, 'MATCH_ALREADY_SETTLED', 'The battle has already been settled');
      return { match: serializeMatch(await publicMatchById(tx, matchId)), cancelled: false };
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    // A serialization conflict that survived retries (including P2010 meta
    // 40001/40P01 from the FOR UPDATE lock) means the concurrent submit already
    // settled the match; surface the domain error, never a raw Prisma failure.
    if (['P2002','P2034','23505','40001','40P01'].includes(error?.code) ||
        ['40001','40P01'].includes(error?.meta?.code)) {
      throw new AppError(409, 'MATCH_ALREADY_SETTLED', 'The battle has already been settled');
    }
    throw error;
  }
}

/**
 * Settle matches whose 30-minute limit has elapsed. Called by the Battle sweep
 * loop; every settlement is a conditional ACTIVE -> COMPLETED transition, so a
 * concurrent accepted solution still wins exactly once.
 */
export async function sweepExpiredMatches(prisma, now = new Date()) {
  // A process killed while judging never clears its marker (or its claim row).
  // Treat pending as a lease: markers and unjudged claims older than the judge's
  // worst-case run are released here so the match can settle and the same code
  // can be submitted again.
  await sweepStaleBattleClaims(prisma, now);
  await prisma.matchPlayer.updateMany({
    where: { pendingAttempts: { gt: 0 }, pendingSince: { lte: new Date(now.getTime() - PENDING_ATTEMPT_TTL_MS) } },
    data: { pendingAttempts: 0, pendingSince: null }
  });
  const cutoff = new Date(now.getTime() - MATCH_RULES.timeLimitMinutes * 60_000);
  const expired = await prisma.match.findMany({
    where: { status: 'ACTIVE', startedAt: { not: null, lte: cutoff } },
    select: { id: true }
  });
  const settled = [];
  for (const row of expired) {
    try {
      const done = await settleExpiredMatch(prisma, row.id, now);
      if (done) settled.push(row.id);
    } catch (error) {
      if (!retryableConflict(error)) throw error;
    }
  }
  return settled;
}

// The cap is enforced by this atomic claim, not by the earlier read: parallel
// requests either win the increment or see the limit already reached, so the
// judge is never called for more attempts than the limit allows. pendingAttempts
// marks the attempt as still being judged so it cannot trigger an exhaustion draw.
async function reserveSubmissionAttempt(prisma, { matchId, userId }) {
  const reserved = await prisma.matchPlayer.updateMany({
    where: { matchId, userId, submittedAt: null, submissionsUsed: { lt: MATCH_RULES.submissionLimit } },
    data: { submissionsUsed: { increment: 1 }, pendingAttempts: { increment: 1 }, pendingSince: new Date() }
  });
  if (reserved.count === 1) return;
  const current = await prisma.match.findUnique({ where: { id: matchId }, include: { players: true } });
  if (!current || current.status !== 'ACTIVE') throw new AppError(404, 'ACTIVE_MATCH_NOT_FOUND', 'Active battle not found');
  const me = current.players.find(p => p.userId === userId);
  if (!me) throw new AppError(404, 'ACTIVE_MATCH_NOT_FOUND', 'Active battle not found');
  if (me.submittedAt) throw new AppError(409, 'ALREADY_SOLVED', 'You have already submitted an accepted solution');
  throw new AppError(409, 'SUBMISSION_LIMIT_REACHED', `All ${MATCH_RULES.submissionLimit} submissions are used`);
}

// Judge infrastructure failures are not attempts, so both counters are returned.
async function releaseSubmissionAttempt(prisma, { matchId, userId }) {
  await prisma.matchPlayer.updateMany({
    where: { matchId, userId, pendingAttempts: { gt: 0 } },
    data: { submissionsUsed: { decrement: 1 }, pendingAttempts: { decrement: 1 } }
  });
}

// The attempt was judged and counts as used; only its in-flight marker is cleared.
async function clearPendingAttempt(prisma, { matchId, userId }) {
  await prisma.matchPlayer.updateMany({
    where: { matchId, userId, pendingAttempts: { gt: 0 } },
    data: { pendingAttempts: { decrement: 1 } }
  });
}

// Every judged attempt counts, including compile/runtime errors and case
// timeouts. The attempt was already reserved before judging, so this only
// clears the in-flight marker and records the verdict. When both players have
// spent all submissions, none is still being judged, and no accepted solution
// arrived, the match is settled as a draw.
async function recordRejectedSubmission(prisma, { matchId, userId, status }) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(async tx => {
        const lock = await tx.match.updateMany({ where: { id: matchId, status: 'ACTIVE' }, data: { status: 'ACTIVE' } });
        // The attempt counts even if the match was already settled while judging.
        await tx.matchPlayer.updateMany({
          where: { matchId, userId, pendingAttempts: { gt: 0 } },
          data: { pendingAttempts: { decrement: 1 } }
        });
        if (lock.count !== 1) return { completed: false, submissionsUsed: 0 };
        const updated = await tx.matchPlayer.updateMany({
          where: { matchId, userId, submittedAt: null },
          data: { verdict: status }
        });
        const current = await tx.match.findUnique({ where: { id: matchId }, include: { players: true } });
        if (!current || current.status !== 'ACTIVE' || current.players.length !== 2) return { completed: false, submissionsUsed: 0 };
        const me = current.players.find(p => p.userId === userId);
        const submissionsUsed = Math.min(me?.submissionsUsed ?? MATCH_RULES.submissionLimit, MATCH_RULES.submissionLimit);
        const bothExhausted = current.players.every(player =>
          !player.submittedAt && (player.submissionsUsed ?? 0) >= MATCH_RULES.submissionLimit &&
          (player.pendingAttempts ?? 0) === 0);
        const completed = updated?.count === 1 && bothExhausted ? await settleDrawMatch(tx, matchId) : false;
        return { completed, submissionsUsed };
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      if (!retryableConflict(error) || attempt === 2) throw error;
    }
  }
}

async function sweepStaleBattleClaims(prisma, now) {
  await prisma.battleSubmission.deleteMany({
    where: { judgedAt: null, submittedAt: { lte: new Date(now.getTime() - PENDING_ATTEMPT_TTL_MS) } }
  });
}

/** A repeated identical code returns its stored result without judging again. */
async function duplicateSubmissionResult(prisma, { matchId, userId, duplicate }) {
  const [match, player] = await Promise.all([
    prisma.match.findUnique({ where: { id: matchId }, select: { status: true, winnerId: true } }),
    prisma.matchPlayer.findUnique({ where: { matchId_userId: { matchId, userId } }, select: { submissionsUsed: true } })
  ]);
  const used = player?.submissionsUsed ?? 0;
  return {
    status: duplicate.verdict, passedCases: duplicate.passedCases, totalCases: duplicate.totalCases,
    runtimeMs: duplicate.runtimeMs, memoryBytes: duplicate.memoryBytes,
    cases: duplicate.cases.map(row => ({ position: row.position, status: row.status, timeMs: row.timeMs })),
    duplicate: true, settled: false,
    matchCompleted: match?.status === 'COMPLETED', winnerId: match?.winnerId || null,
    submissionsUsed: used, submissionsRemaining: Math.max(0, MATCH_RULES.submissionLimit - used)
  };
}

export async function submitBattleSolution(prisma, { matchId, userId, sourceCode, judge = judgeLearning }) {
  assertCode(sourceCode);
  const match = await prisma.match.findFirst({ where: { id: matchId, players: { some: { userId } } }, include: { players: true } });
  if (!match) throw new AppError(404, 'ACTIVE_MATCH_NOT_FOUND', 'Active battle not found');
  if (match.status === 'PENDING') {
    throw new AppError(409, 'MATCH_NOT_READY', 'Both players must press Ready before submissions open');
  }
  if (match.status !== 'ACTIVE') throw new AppError(404, 'ACTIVE_MATCH_NOT_FOUND', 'Active battle not found');
  if (match.players.length !== 2) throw new AppError(409, 'MATCH_NOT_READY', 'Battle is waiting for the second player');
  const player = match.players.find(p => p.userId === userId);
  if (!player) throw new AppError(404, 'ACTIVE_MATCH_NOT_FOUND', 'Active battle not found');
  if (player.submittedAt) throw new AppError(409, 'ALREADY_SOLVED', 'You have already submitted an accepted solution');
  if (isMatchExpired(match)) {
    // Expiry settlement is best-effort here; a concurrent submit or sweeper
    // may already hold the serializable match lock. Either way this request is
    // no longer eligible for judging and must return the domain-level expiry
    // response instead of leaking a Prisma 500.
    try {
      await settleExpiredMatch(prisma, matchId);
    } catch (error) {
      if (!retryableConflict(error)) throw error;
    }
    throw new AppError(409, 'MATCH_EXPIRED', `The ${MATCH_RULES.timeLimitMinutes}-minute match limit has ended; this submission was not accepted`);
  }
  await touchMatchActivity(prisma, { matchId, userId });
  if ((player.submissionsUsed ?? 0) >= MATCH_RULES.submissionLimit) {
    throw new AppError(409, 'SUBMISSION_LIMIT_REACHED', `All ${MATCH_RULES.submissionLimit} submissions are used`);
  }
  const problem = await getJudgableProblem(prisma, match.problemId);
  if (!BATTLE_LANGUAGES.includes(problem.language) || !Array.isArray(problem.testCases) || !problem.testCases.length) throw new AppError(503, 'JUDGE_UNAVAILABLE', 'No usable judge is available for this problem');
  // The claim row is created before judging; its unique (match, player, code)
  // key rejects an exact repeat without running the judge or spending an
  // attempt, and parallel identical requests still judge only once.
  const claim = await claimBattleSubmission(prisma, {
    matchId, userId, language: problem.language, sourceCode
  });
  if (claim.duplicate) return duplicateSubmissionResult(prisma, { matchId, userId, duplicate: claim.duplicate });
  const record = claim.submission;
  // Reserve the attempt before the external judge runs; the read above can be
  // stale under parallel requests, this conditional increment cannot.
  try {
    await reserveSubmissionAttempt(prisma, { matchId, userId });
  } catch (error) {
    await discardBattleSubmission(prisma, record.id);
    throw error;
  }
  let measured = null;
  try {
    // Judge failures propagate. They never become a win or a stored ACCEPTED
    // verdict, and the claim is dropped so no attempt is consumed.
    const verdict = await judge({ language: problem.language, sourceCode, functionName: problem.functionName, cases: problem.testCases });
    if (!JUDGE_VERDICTS.includes(verdict?.status)) {
      throw new AppError(503, 'JUDGE_UNAVAILABLE', 'Judge returned an untrusted verdict');
    }
    measured = await finishBattleSubmission(prisma, {
      submissionId: record.id, verdict, totalCases: problem.testCases.length
    });
    if (!measured) throw new AppError(409, 'SUBMISSION_IN_FLIGHT', 'This exact code is still being judged');
  } catch (error) {
    if (!measured) {
      await discardBattleSubmission(prisma, record.id);
      await releaseSubmissionAttempt(prisma, { matchId, userId });
    }
    throw error;
  }
  logLimitViolation(measured.verdict, { userId, matchId, language: problem.language });
  const status = STORED_VERDICT[measured.verdict] ?? measured.verdict;
  const metrics = { runtimeMs: measured.runtimeMs, memoryBytes: measured.memoryBytes, cases: measured.cases };
  if (status !== 'ACCEPTED') {
    const outcome = await recordRejectedSubmission(prisma, { matchId, userId, status });
    return { status: measured.verdict, passedCases: measured.passedCases, totalCases: measured.totalCases, ...metrics,
      matchCompleted: outcome.completed, winnerId: null, settled: outcome.completed,
      submissionsUsed: outcome.submissionsUsed,
      submissionsRemaining: Math.max(0, MATCH_RULES.submissionLimit - outcome.submissionsUsed) };
  }
  let claimed = null;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
    try {
      claimed = await prisma.$transaction(async tx => {
    // Serialize accepted submissions on the match row before either transaction
    // claims a MatchPlayer row. Without this gate, opposite winners can lock
    // opposite player rows and deadlock while each settles the same match.
    const lock = await tx.match.updateMany({
      where: { id: matchId, status: 'ACTIVE' },
      data: { status: 'ACTIVE' }
    });
    if (lock.count !== 1) return null;
    // The match may complete while the external judge is running.
    const current = await tx.match.findUnique({ where: { id: matchId }, include: { players: true } });
    if (!current || current.status !== 'ACTIVE' || current.type !== match.type ||
        current.players.length !== 2 || !current.players.some(p => p.userId === userId)) return null;
    // The attempt (and its submissionsUsed increment) was reserved before judging;
    // this claims only the accepted verdict.
    const update = await tx.matchPlayer.updateMany({
      where: { matchId, userId, submittedAt: null },
      data: { submittedAt: new Date(), verdict: 'ACCEPTED', pendingAttempts: { decrement: 1 } }
    });
    if (update.count !== 1) return null;
    const me = current.players.find(p => p.userId === userId);
    let settled = false;
    if (current.type === 'RANKED') {
      settled = await settleRankedMatch(tx, matchId, userId);
    } else if (current.type === 'FRIENDLY') {
      const ended = await tx.match.updateMany({
        where: { id: matchId, type: 'FRIENDLY', status: 'ACTIVE' },
        data: { status: 'COMPLETED', winnerId: userId, completedAt: new Date(), endReason: 'SOLVED' }
      });
      settled = ended.count === 1;
      if (settled) await releaseReservations(tx, matchId);
    }

    // The ACCEPTED claim above must never commit unless match settlement commits too.
    // Throwing aborts the interactive transaction and rolls back submittedAt/verdict.
    if (!settled) {
      const conflict = new Error('Battle settlement lost its conditional update');
      conflict.code = 'BATTLE_SETTLEMENT_CONFLICT';
      throw conflict;
    }
    return { submissionsUsed: me?.submissionsUsed ?? Math.min((player.submissionsUsed ?? 0) + 1, MATCH_RULES.submissionLimit) };
      }, { isolationLevel: 'Serializable' });
      break;
    } catch (error) {
      if (error?.code === 'BATTLE_SETTLEMENT_CONFLICT') {
        claimed = null;
        break;
      }
      if (!retryableConflict(error) || attempt === 2) throw error;
    }
  }
  } finally {
    // A judged accepted attempt that lost settlement still used its submission;
    // only the in-flight marker is released.
    if (claimed === null) await clearPendingAttempt(prisma, { matchId, userId });
  }
  const latest = await prisma.match.findUnique({ where: { id: matchId }, select: { status: true, winnerId: true } });
  if (!claimed && latest?.status === 'ACTIVE') {
    throw new AppError(409, 'SUBMISSION_ALREADY_PROCESSED', 'Another accepted submission was processed first');
  }
  const submissionsUsed = claimed?.submissionsUsed ?? Math.min((player.submissionsUsed ?? 0) + 1, MATCH_RULES.submissionLimit);
  return { status: 'ACCEPTED', passedCases: measured.passedCases, totalCases: measured.totalCases, ...metrics,
    matchCompleted: latest?.status === 'COMPLETED', winnerId: latest?.winnerId || null, settled: claimed !== null,
    submissionsUsed, submissionsRemaining: Math.max(0, MATCH_RULES.submissionLimit - submissionsUsed) };
}

export async function getActiveMatchForUser(prisma, userId) {
  // PENDING is included so a page refresh restores the ready lobby, not just a
  // started match. The lobby payload withholds the problem id (see serializeMatch).
  const match = await prisma.match.findFirst({
    where: { status: { in: ['PENDING', 'ACTIVE'] }, players: { some: { userId } } },
    orderBy: { startedAt: 'desc' },
    select: publicMatchSelect
  });
  if (match && await touchMatchActivity(prisma, { matchId: match.id, userId })) {
    const me = match.players?.find(player => player.userId === userId);
    if (me) me.disconnectedAt = null;
  }
  return serializeMatch(match);
}

const leaderboardSelect = {
  points: true, wins: true, losses: true, draws: true, matchesPlayed: true,
  winStreak: true, bestStreak: true, abandons: true,
  user: { select: { id: true, nickname: true, avatarUrl: true } }
};

function leaderboardRow(row) {
  const league = rankForPoints(row.points).name;
  return { ...row, rank: league, league };
}

export async function getLeaderboard(prisma, take = 20, { season } = {}) {
  const limit = Math.min(Math.max(Number(take) || 20, 1), 100);
  if (season === 'all') {
    const rows = await prisma.rating.findMany({
      where: { matchesPlayed: { gt: 0 } }, take: limit,
      orderBy: [{ points: 'desc' }, { updatedAt: 'asc' }], select: leaderboardSelect
    });
    return { season: 'all', items: rows.map(leaderboardRow) };
  }
  const window = season ? seasonWindowFromId(season) : seasonWindow();
  if (!window) throw new AppError(400, 'INVALID_SEASON', 'Season must be "all" or a value like 2026-Q4');
  // Only ranked settlement writes SeasonRating, so friendly battles never appear here.
  const rows = await prisma.seasonRating.findMany({
    where: { seasonId: window.id, matchesPlayed: { gt: 0 } }, take: limit,
    orderBy: [{ points: 'desc' }, { updatedAt: 'asc' }], select: leaderboardSelect
  });
  return { season: { id: window.id, name: window.name, startsAt: window.startsAt, endsAt: window.endsAt },
    items: rows.map(leaderboardRow) };
}

const myRatingSelect = {
  points: true, wins: true, losses: true, draws: true, matchesPlayed: true,
  winStreak: true, bestStreak: true, abandons: true
};

export async function getMyRating(prisma, userId, now = new Date()) {
  const rating = await prisma.rating.upsert({ where: { userId }, create: { userId }, update: {}, select: myRatingSelect });
  const window = seasonWindow(now);
  await prisma.season.upsert({
    where: { id: window.id },
    create: { id: window.id, name: window.name, startsAt: window.startsAt, endsAt: window.endsAt },
    update: {}
  });
  const season = await prisma.seasonRating.upsert({
    where: { seasonId_userId: { seasonId: window.id, userId } },
    create: { seasonId: window.id, userId }, update: {}, select: myRatingSelect
  });
  const league = rankForPoints(rating.points).name;
  return {
    ...rating, rank: league, league,
    season: {
      id: window.id, name: window.name, startsAt: window.startsAt, endsAt: window.endsAt,
      ...season, rank: rankForPoints(season.points).name, league: rankForPoints(season.points).name
    }
  };
}

export function newQueueTicket(userId, rating = 1000) {
  return { userId, ticketId: randomUUID(), joinedAt: Date.now(), rating };
}
