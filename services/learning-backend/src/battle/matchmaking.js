import { randomUUID } from 'node:crypto';
import { AppError } from '../lib/errors.js';
import { MATCHMAKING_POLICY, commonPreferences, orderedOpponents, ratingWindow } from './matchmaking-policy.js';

export const SEARCH_WINDOWS = Object.freeze([
  Object.freeze({ belowMs: 15_000, range: 100 }),
  Object.freeze({ belowMs: 30_000, range: 200 }),
  Object.freeze({ belowMs: 60_000, range: 400 }),
]);

// Backwards-compatible policy exports used by battle/index.js. All matching
// decisions are delegated to the single GPT1 policy module.
export function searchWindow(waitedMs) {
  return ratingWindow(Number.isFinite(waitedMs) && waitedMs > 0 ? waitedMs : 0);
}
export function pairWindow(left, right, now = Date.now()) {
  return Math.min(searchWindow(now - left.joinedAt), searchWindow(now - right.joinedAt));
}
function policyTicket(ticket) {
  return {
    ...ticket,
    joinedAt: ticket.joinedAt instanceof Date ? ticket.joinedAt.getTime() : Number(ticket.joinedAt),
    language: ticket.language ?? DEFAULT_LANGUAGE,
    topicSlug: ticket.topicSlug ?? null,
    difficulty: ticket.difficulty ?? null,
    region: ticket.region ?? 'legacy',
    pingMs: ticket.pingMs ?? null,
  };
}
export function canPair(left, right, now = Date.now()) {
  return commonPreferences(policyTicket(left), policyTicket(right), now) !== null;
}
export function bestOpponent(tickets, candidate, now = Date.now()) {
  const candidateTicket = policyTicket(candidate);
  const normalized = tickets.map(policyTicket);
  const best = orderedOpponents(normalized, candidateTicket, now)[0];
  return best ? tickets.find(ticket => ticket.ticketId === best.ticketId) || null : null;
}

const ACTIVE = ['ACTIVE', 'PENDING'];
const DEFAULT_LANGUAGE = 'python';
const SELECT_MATCH = {
  id: true, type: true, status: true, problemId: true, winnerId: true,
  startedAt: true, completedAt: true,
  players: { select: { userId: true, seat: true, submittedAt: true, verdict: true, ratingDelta: true,
    user: { select: { nickname: true, avatarUrl: true } } }, orderBy: { seat: 'asc' } }
};

function dateNow() { return new Date(); }
function normalizePreferences(value = {}) {
  const language = typeof value.language === 'string' ? value.language.trim().toLowerCase() : DEFAULT_LANGUAGE;
  if (language !== DEFAULT_LANGUAGE) throw new AppError(400, 'UNSUPPORTED_LANGUAGE', 'Only Python is supported by the current judge');
  const topicSlug = value.topicSlug == null || value.topicSlug === '' ? null : String(value.topicSlug).trim();
  if (topicSlug !== null && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(topicSlug)) throw new AppError(400, 'INVALID_TOPIC', 'topicSlug is invalid');
  const difficulty = value.difficulty == null || value.difficulty === '' ? null : String(value.difficulty).toUpperCase();
  if (difficulty !== null && !['EASY','MEDIUM','HARD'].includes(difficulty)) throw new AppError(400, 'INVALID_DIFFICULTY', 'difficulty must be EASY, MEDIUM or HARD');
  return { language, topicSlug, difficulty };
}
function normalizeContext(context = {}) {
  if (!context.sessionId || !context.connectionId || !context.region) {
    throw new AppError(400, 'INVALID_QUEUE_CONTEXT', 'Verified session, connection and server region are required');
  }
  const pingMs = context.pingMs == null ? null : Number(context.pingMs);
  if (pingMs !== null && (!Number.isInteger(pingMs) || pingMs < 0 || pingMs > 60_000)) throw new AppError(400, 'INVALID_PING', 'pingMs must be a non-negative integer');
  return { sessionId: String(context.sessionId), connectionId: String(context.connectionId), region: String(context.region), pingMs,
    preferences: normalizePreferences(context.preferences || {}) };
}
function toPolicy(ticket) {
  return { userId: ticket.userId, ticketId: ticket.id, rating: ticket.rating, joinedAt: ticket.joinedAt.getTime(),
    language: ticket.language, topicSlug: ticket.topicSlug, difficulty: ticket.difficulty, region: ticket.region, pingMs: ticket.pingMs };
}
function publicTicket(ticket) {
  return { status: 'QUEUED', ticketId: ticket.id, joinedAt: ticket.joinedAt.toISOString(), expiresAt: ticket.expiresAt.toISOString(),
    preferences: { language: ticket.language, topicSlug: ticket.topicSlug, difficulty: ticket.difficulty } };
}
function serialization(error) { return ['P2034','40001','40P01'].includes(error?.code) || /serialization failure|deadlock detected/i.test(String(error?.message || '')); }
function duplicate(error) { return error?.code === 'P2002' || error?.code === '23505'; }
function mapConflict(error) {
  if (error instanceof AppError) return error;
  if (duplicate(error)) return new AppError(409, 'ACTIVE_MATCH_EXISTS', 'You already have a queue ticket or match reservation');
  if (serialization(error)) return new AppError(409, 'MATCHMAKING_CONFLICT', 'Matchmaking changed concurrently; retry the request');
  return error;
}

export class MatchmakingQueue {
  constructor(prisma, {
    maxWaitMs = MATCHMAKING_POLICY.maxWaitMs, heartbeatMs = MATCHMAKING_POLICY.heartbeatMs,
    presenceLeaseMs = MATCHMAKING_POLICY.presenceLeaseMs, disconnectGraceMs = MATCHMAKING_POLICY.disconnectGraceMs,
    validateSession
  } = {}) {
    this.prisma = prisma;
    this.maxWaitMs = maxWaitMs;
    this.heartbeatMs = heartbeatMs;
    this.presenceLeaseMs = presenceLeaseMs;
    this.disconnectGraceMs = disconnectGraceMs;
    this.validateSession = validateSession || (async (userId, sessionId) => Boolean(await prisma.authSession.findFirst({
      where: { id: sessionId, userId, revokedAt: null, expiresAt: { gt: dateNow() } }, select: { id: true }
    })));
  }

  async ratingOf(userId) {
    const rating = await this.prisma.rating.findUnique({ where: { userId }, select: { points: true } });
    return Number.isInteger(rating?.points) ? rating.points : 1000;
  }

  async hasLiveReservation(tx, userId, now) {
    const reservation = await tx.matchReservation.findFirst({ where: { userId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      match: { status: { in: ACTIVE } } }, select: { userId: true } });
    if (reservation) return true;
    // Defensive check for legacy rows if migration ran on a database with pre-existing matches.
    return Boolean(await tx.matchPlayer.findFirst({ where: { userId, match: { status: { in: ACTIVE } } }, select: { userId: true } }));
  }

  async join(userId, rawContext = {}) {
    const context = normalizeContext(rawContext);
    if (!(await this.validateSession(userId, context.sessionId))) throw new AppError(401, 'SESSION_INVALID', 'The exact authenticated session is not active');
    const now = dateNow();
    const rating = await this.ratingOf(userId);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.prisma.$transaction(async tx => {
        await tx.$executeRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
        const expiredPending = await tx.matchReservation.findMany({
          where: { userId, expiresAt: { lte: now }, match: { status: 'PENDING' } },
          select: { matchId: true }
        });
        for (const row of expiredPending) {
          await tx.match.updateMany({ where: { id: row.matchId, status: 'PENDING' },
            data: { status: 'EXPIRED', completedAt: now } });
          await tx.friendBattle.deleteMany({ where: { matchId: row.matchId } });
          await tx.matchReservation.deleteMany({ where: { userId, matchId: row.matchId } });
        }
        const exactSession = await tx.authSession.findFirst({
          where: { id: context.sessionId, userId, revokedAt: null, expiresAt: { gt: now } },
          select: { id: true }
        });
        if (!exactSession) throw new AppError(401, 'SESSION_INVALID', 'The exact authenticated session is no longer active');
        if (await this.hasLiveReservation(tx, userId, now)) throw new AppError(409, 'ACTIVE_MATCH_EXISTS', 'You already have an active or pending match');
        const old = await tx.matchQueueTicket.findUnique({ where: { userId } });
        if (old && old.expiresAt > now && old.presenceUntil > now &&
            await this.validateSession(userId, old.sessionId)) {
          if (old.sessionId !== context.sessionId) {
            throw new AppError(409, 'ALREADY_QUEUED', 'This account already has a queue ticket in another active session');
          }
          // A second browser tab attaches its own presence to the same durable ticket.
          const presenceExpiresAt = new Date(now.getTime() + this.presenceLeaseMs);
          await tx.matchQueuePresence.upsert({
            where: { connectionId: context.connectionId },
            create: { connectionId: context.connectionId, ticketId: old.id,
              sessionId: context.sessionId, expiresAt: presenceExpiresAt },
            update: { ticketId: old.id, sessionId: context.sessionId, expiresAt: presenceExpiresAt }
          });
          await tx.matchQueueTicket.update({ where: { id: old.id }, data: {
            presenceUntil: presenceExpiresAt, disconnectAt: null
          }});
          return publicTicket({ ...old, presenceUntil: presenceExpiresAt });
        }
        if (old) await tx.matchQueueTicket.delete({ where: { userId } });
        const ticket = await tx.matchQueueTicket.create({ data: {
          id: randomUUID(), userId, sessionId: context.sessionId, rating,
          language: context.preferences.language, topicSlug: context.preferences.topicSlug,
          difficulty: context.preferences.difficulty, region: context.region, pingMs: context.pingMs,
          joinedAt: now, expiresAt: new Date(now.getTime() + this.maxWaitMs),
          presenceUntil: new Date(now.getTime() + this.presenceLeaseMs)
        }});
        await tx.matchQueuePresence.create({ data: {
          connectionId: context.connectionId, ticketId: ticket.id,
          sessionId: context.sessionId, expiresAt: new Date(now.getTime() + this.presenceLeaseMs)
        }});
        return publicTicket(ticket);
        }, { isolationLevel: 'Serializable' });
      } catch (error) {
        if (serialization(error) && attempt < 2) continue;
        throw mapConflict(error);
      }
    }
    throw new AppError(409, 'MATCHMAKING_CONFLICT', 'Could not join the queue after concurrent updates');
  }
  async leave(userId, context = {}) {
    if (!context.sessionId) throw new AppError(400, 'SESSION_ID_REQUIRED', 'Exact authenticated session identity is required to leave the queue');
    const where = { userId, sessionId: context.sessionId };
    if (context.ticketId) where.id = context.ticketId;
    const result = await this.prisma.matchQueueTicket.deleteMany({ where });
    return { status: 'LEFT_QUEUE', removed: result.count === 1 };
  }

  async getStatus(userId) {
    const now = dateNow();
    const reservation = await this.prisma.matchReservation.findFirst({ where: { userId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      match: { status: { in: ACTIVE } } }, select: { matchId: true, kind: true } });
    if (reservation) return { status: 'MATCHED', matchId: reservation.matchId, matchType: reservation.kind };
    const ticket = await this.prisma.matchQueueTicket.findUnique({ where: { userId } });
    if (ticket && !(await this.validateSession(userId, ticket.sessionId))) {
      await this.prisma.matchQueueTicket.deleteMany({ where: { id: ticket.id } });
      return { status: 'NOT_QUEUED' };
    }
    if (!ticket || ticket.expiresAt <= now || ticket.presenceUntil <= now) {
      if (ticket) await this.prisma.matchQueueTicket.deleteMany({ where: { id: ticket.id } });
      return { status: 'NOT_QUEUED' };
    }
    const ahead = await this.prisma.matchQueueTicket.count({ where: {
      joinedAt: { lt: ticket.joinedAt }, expiresAt: { gt: now }, presenceUntil: { gt: now },
      language: ticket.language, region: ticket.region, topicSlug: ticket.topicSlug, difficulty: ticket.difficulty
    }});
    return { ...publicTicket(ticket), position: ahead + 1 };
  }

  async heartbeat(userId, context = {}) {
    if (!context.ticketId || !context.sessionId || !context.connectionId) throw new AppError(400, 'TICKET_ID_REQUIRED', 'Ticket, session and connection identities are required');
    if (!(await this.validateSession(userId, context.sessionId))) throw new AppError(401, 'SESSION_INVALID', 'The exact authenticated session is not active');
    const now = dateNow();
    const expiresAt = new Date(now.getTime() + this.presenceLeaseMs);
    const ticket = await this.prisma.matchQueueTicket.findFirst({ where: {
      id: context.ticketId, userId, sessionId: context.sessionId, expiresAt: { gt: now }, presenceUntil: { gt: now }
    }, select: { id: true } });
    if (!ticket) throw new AppError(409, 'QUEUE_TICKET_STALE', 'Queue ticket is missing or expired');
    await this.prisma.matchQueuePresence.upsert({
      where: { connectionId: context.connectionId },
      create: { connectionId: context.connectionId, ticketId: ticket.id, sessionId: context.sessionId, expiresAt },
      update: { ticketId: ticket.id, sessionId: context.sessionId, expiresAt }
    });
    const latest = await this.prisma.matchQueuePresence.aggregate({
      where: { ticketId: ticket.id, expiresAt: { gt: now } }, _max: { expiresAt: true }
    });
    await this.prisma.matchQueueTicket.updateMany({
      where: { id: ticket.id, userId, sessionId: context.sessionId, expiresAt: { gt: now } },
      data: { presenceUntil: latest._max.expiresAt || expiresAt, disconnectAt: null }
    });
    return this.getStatus(userId);
  }
  async disconnect(userId, context = {}) {
    if (!context.ticketId || !context.sessionId || !context.connectionId) return { status: 'UNCHANGED' };
    const now = dateNow();
    await this.prisma.matchQueuePresence.deleteMany({
      where: { connectionId: context.connectionId, ticketId: context.ticketId, sessionId: context.sessionId }
    });
    const latest = await this.prisma.matchQueuePresence.aggregate({
      where: { ticketId: context.ticketId, expiresAt: { gt: now } }, _max: { expiresAt: true }
    });
    const grace = new Date(now.getTime() + this.disconnectGraceMs);
    const until = latest._max.expiresAt || grace;
    const result = await this.prisma.matchQueueTicket.updateMany({
      where: { id: context.ticketId, userId, sessionId: context.sessionId },
      data: { disconnectAt: latest._max.expiresAt ? null : grace, presenceUntil: until }
    });
    return {
      status: result.count ? (latest._max.expiresAt ? 'OTHER_TAB_CONNECTED' : 'DISCONNECT_GRACE') : 'UNCHANGED',
      graceUntil: result.count && !latest._max.expiresAt ? grace.toISOString() : null
    };
  }

  async sweep(now = dateNow()) {
    const at = now instanceof Date ? now : new Date(now);
    await this.prisma.matchQueuePresence.deleteMany({ where: { expiresAt: { lte: at } } });
    const candidates = await this.prisma.matchQueueTicket.findMany({
      where: { expiresAt: { gt: at }, presences: { some: { expiresAt: { gt: at } } } },
      orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }]
    });
    // Reconcile the durable ticket lease from all live tabs before expiring stale rows.
    for (const ticket of candidates) {
      if (!(await this.validateSession(ticket.userId, ticket.sessionId).catch(() => false))) {
        await this.prisma.matchQueueTicket.deleteMany({ where: { id: ticket.id, sessionId: ticket.sessionId } });
        continue;
      }
      const latest = await this.prisma.matchQueuePresence.aggregate({
        where: { ticketId: ticket.id, expiresAt: { gt: at } }, _max: { expiresAt: true }
      });
      if (latest._max.expiresAt) {
        await this.prisma.matchQueueTicket.updateMany({ where: { id: ticket.id, expiresAt: { gt: at } },
          data: { presenceUntil: latest._max.expiresAt, disconnectAt: null } });
      }
    }
    await this.prisma.matchQueueTicket.deleteMany({ where: {
      OR: [{ expiresAt: { lte: at } }, { presenceUntil: { lte: at } }]
    } });
    await this.prisma.$transaction(async tx => {
      const rows = await tx.friendBattle.findMany({ where: { expiresAt: { lte: at }, match: { status: 'PENDING' } },
        select: { id: true, matchId: true } });
      for (const invite of rows) {
        await tx.match.updateMany({ where: { id: invite.matchId, status: 'PENDING' },
          data: { status: 'EXPIRED', completedAt: at } });
        await tx.friendBattle.deleteMany({ where: { id: invite.id } });
        await tx.matchReservation.deleteMany({ where: { matchId: invite.matchId } });
      }
      return rows.length;
    }, { isolationLevel: 'Serializable' });
    const tickets = await this.prisma.matchQueueTicket.findMany({ where: {
      expiresAt: { gt: at }, presenceUntil: { gt: at }, presences: { some: { expiresAt: { gt: at } } }
    }, orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }] });
    const matches = [];
    for (const first of tickets) {
      const currentFirst = await this.prisma.matchQueueTicket.findUnique({ where: { id: first.id } });
      if (!currentFirst || currentFirst.expiresAt <= at || currentFirst.presenceUntil <= at) continue;
      const pool = await this.prisma.matchQueueTicket.findMany({ where: {
        id: { not: currentFirst.id }, expiresAt: { gt: at }, presenceUntil: { gt: at },
        presences: { some: { expiresAt: { gt: at } } }
      }, orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }] });
      const chosen = orderedOpponents(pool.map(toPolicy), toPolicy(currentFirst), at.getTime())[0];
      const second = chosen && pool.find(row => row.id === chosen.ticketId);
      if (!second) continue;
      try {
        const match = await this.createPair(currentFirst, second, at);
        if (match) matches.push(match);
      } catch (error) {
        if (!serialization(error) && !duplicate(error) && !(error instanceof AppError && error.status === 409)) throw error;
      }
    }
    return matches;
  }

  async createPair(firstTicket, secondTicket, now = dateNow()) {
    const [left, right] = [firstTicket, secondTicket].sort((a, b) => a.userId.localeCompare(b.userId));
    const validity = await Promise.all([
      this.validateSession(left.userId, left.sessionId), this.validateSession(right.userId, right.sessionId)
    ]);
    if (!validity[0] || !validity[1]) {
      const stale = [left, right].filter((ticket, i) => !validity[i]).map(ticket => ticket.id);
      await this.prisma.matchQueueTicket.deleteMany({ where: { id: { in: stale } } });
      return null;
    }
    const where = { isPublished: true, language: 'python', testCases: { some: {} },
      OR: [{ lessonId: null }, { lesson: { topic: { course: { isPublished: true } } } }] };
    if (left.topicSlug && right.topicSlug) where.topicSlug = left.topicSlug;
    else if (left.topicSlug || right.topicSlug) where.topicSlug = left.topicSlug || right.topicSlug;
    if (left.difficulty && right.difficulty) where.difficulty = left.difficulty;
    else if (left.difficulty || right.difficulty) where.difficulty = left.difficulty || right.difficulty;
    const choices = await this.prisma.problem.findMany({ where, select: { id: true }, orderBy: { id: 'asc' }, take: 100 });
    if (!choices.length) return null;
    const problemId = choices[Math.floor(Math.random() * choices.length)].id;
    const userIds = [left.userId, right.userId];
    try {
      return await this.prisma.$transaction(async tx => {
        for (const id of userIds) await tx.$executeRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`;
        const tickets = await tx.matchQueueTicket.findMany({ where: {
          id: { in: [left.id, right.id] }, expiresAt: { gt: now }, presenceUntil: { gt: now },
          presences: { some: { expiresAt: { gt: now } } }
        }});
        if (tickets.length !== 2) return null;
        const sessions = await tx.authSession.findMany({ where: {
          OR: [{ id: left.sessionId, userId: left.userId }, { id: right.sessionId, userId: right.userId }],
          revokedAt: null, expiresAt: { gt: now }
        }, select: { id: true }});
        if (sessions.length !== 2) return null;
        const presences = await tx.matchQueuePresence.findMany({ where: {
          OR: [
            { ticketId: left.id, sessionId: left.sessionId, expiresAt: { gt: now } },
            { ticketId: right.id, sessionId: right.sessionId, expiresAt: { gt: now } }
          ]
        }, select: { ticketId: true }, distinct: ['ticketId'] });
        if (presences.length !== 2) return null;
        for (const userId of userIds) if (await this.hasLiveReservation(tx, userId, now)) {
          throw new AppError(409, 'ACTIVE_MATCH_EXISTS', 'A participant already has an active or pending match');
        }
        const ratings = await Promise.all(userIds.map(userId => tx.rating.upsert({ where: { userId }, create: { userId }, update: {} })));
        const points = new Map(ratings.map(row => [row.userId, row.points]));
        const match = await tx.match.create({ data: {
          type: 'RANKED', status: 'ACTIVE', problemId, startedAt: now,
          players: { create: userIds.map((userId, seat) => ({ userId, seat, ratingBefore: points.get(userId) })) }
        }, select: SELECT_MATCH });
        await tx.matchReservation.createMany({ data: userIds.map(userId => ({ userId, matchId: match.id, kind: 'RANKED' })) });
        const removed = await tx.matchQueueTicket.deleteMany({ where: { id: { in: [left.id, right.id] } } });
        if (removed.count !== 2) throw new AppError(409, 'QUEUE_TICKET_STALE', 'Queue tickets changed during match creation');
        return match;
      }, { isolationLevel: 'Serializable' });
    } catch (error) { throw mapConflict(error); }
  }
}
