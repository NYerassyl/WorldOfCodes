import { randomUUID } from 'node:crypto';
import { AppError } from '../lib/errors.js';
import { MATCHMAKING_POLICY, commonPreferences, orderedOpponents, ratingWindow } from './matchmaking-policy.js';
import { serializeMatch } from './service.js';
import { BATTLE_LANGUAGES, LOBBY_READY_TTL_MS } from './rules.js';

export const SEARCH_WINDOWS = Object.freeze([
  Object.freeze({ belowMs: 15_000, range: 100 }),
  Object.freeze({ belowMs: 30_000, range: 200 }),
  Object.freeze({ belowMs: 60_000, range: 400 }),
]);

// Compatibility exports remain thin wrappers around GPT1's single policy module.
export function searchWindow(waitedMs) {
  return ratingWindow(Number.isFinite(waitedMs) && waitedMs > 0 ? waitedMs : 0);
}
export function pairWindow(left, right, now = Date.now()) {
  return Math.min(searchWindow(now - left.joinedAt), searchWindow(now - right.joinedAt));
}

const ACTIVE = ['ACTIVE', 'PENDING'];
const DEFAULT_LANGUAGE = 'python';
const SELECT_MATCH = {
  id: true, type: true, status: true, problemId: true, winnerId: true,
  startedAt: true, completedAt: true, lobbyDeadline: true, endReason: true,
  problem: { select: { language: true, difficulty: true, _count: { select: { testCases: true } } } },
  players: { select: { userId: true, seat: true, submittedAt: true, verdict: true, submissionsUsed: true, readyAt: true, ratingDelta: true, disconnectedAt: true,
    ratingBefore: true, lastActiveAt: true,
    user: { select: { nickname: true, avatarUrl: true } } }, orderBy: { seat: 'asc' } }
};

function dateNow() { return new Date(); }
function normalizePreferences(value = {}) {
  const language = typeof value.language === 'string' ? value.language.trim().toLowerCase() : DEFAULT_LANGUAGE;
  if (!BATTLE_LANGUAGES.includes(language)) throw new AppError(400, 'UNSUPPORTED_LANGUAGE', `Supported battle languages: ${BATTLE_LANGUAGES.join(', ')}`);
  const topicSlug = value.topicSlug == null || value.topicSlug === '' ? null : String(value.topicSlug).trim();
  if (topicSlug !== null && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(topicSlug)) throw new AppError(400, 'INVALID_TOPIC', 'topicSlug is invalid');
  const difficulty = value.difficulty == null || value.difficulty === '' ? null : String(value.difficulty).toUpperCase();
  if (difficulty !== null && !['EASY', 'MEDIUM', 'HARD'].includes(difficulty)) throw new AppError(400, 'INVALID_DIFFICULTY', 'difficulty must be EASY, MEDIUM or HARD');
  return { language, topicSlug, difficulty };
}
function normalizeContext(context = {}) {
  if (!context.sessionId || !context.connectionId || !context.region) {
    throw new AppError(400, 'INVALID_QUEUE_CONTEXT', 'Verified session, connection and server region are required');
  }
  const pingMs = context.pingMs == null ? null : Number(context.pingMs);
  if (pingMs !== null && (!Number.isInteger(pingMs) || pingMs < 0 || pingMs > 60_000)) {
    throw new AppError(400, 'INVALID_PING', 'pingMs must be a non-negative integer');
  }
  return {
    sessionId: String(context.sessionId), connectionId: String(context.connectionId),
    region: String(context.region), pingMs, preferences: normalizePreferences(context.preferences || {})
  };
}
function toPolicy(ticket) {
  return {
    userId: ticket.userId, ticketId: ticket.id, rating: ticket.rating,
    joinedAt: ticket.joinedAt.getTime(), language: ticket.language,
    topicSlug: ticket.topicSlug, difficulty: ticket.difficulty,
    region: ticket.region, pingMs: ticket.pingMs
  };
}
function policyTicket(ticket) {
  return {
    ...ticket,
    joinedAt: ticket.joinedAt instanceof Date ? ticket.joinedAt.getTime() : Number(ticket.joinedAt),
    language: ticket.language ?? DEFAULT_LANGUAGE, topicSlug: ticket.topicSlug ?? null,
    difficulty: ticket.difficulty ?? null, region: ticket.region ?? 'legacy', pingMs: ticket.pingMs ?? null
  };
}
export function canPair(left, right, now = Date.now()) {
  return commonPreferences(policyTicket(left), policyTicket(right), now) !== null;
}
export function bestOpponent(tickets, candidate, now = Date.now()) {
  const best = orderedOpponents(tickets.map(policyTicket), policyTicket(candidate), now)[0];
  return best ? tickets.find(ticket => ticket.ticketId === best.ticketId) || null : null;
}
function publicTicket(ticket) {
  return {
    status: 'QUEUED', ticketId: ticket.id, joinedAt: ticket.joinedAt.toISOString(),
    expiresAt: ticket.expiresAt.toISOString(),
    region: ticket.region, pingMs: ticket.pingMs,
    preferences: { language: ticket.language, topicSlug: ticket.topicSlug, difficulty: ticket.difficulty }
  };
}
function serialization(error) {
  // Prisma surfaces interactive-transaction write conflicts as P2034, but a raw
  // `$queryRaw` (our FOR UPDATE locks) wraps the Postgres 40001/40P01 as P2010 with
  // the DB code/message in meta. Detect every form, including the exact Postgres
  // wording "could not serialize access", so the retry actually fires.
  const code = error?.code;
  const metaCode = error?.meta?.code;
  const text = `${error?.message || ''} ${error?.meta?.message || ''}`;
  return ['P2034', '40001', '40P01'].includes(code) ||
    ['40001', '40P01'].includes(metaCode) ||
    /could not serialize access|deadlock detected|serialization failure/i.test(text);
}
function duplicate(error) { return error?.code === 'P2002' || error?.code === '23505'; }
/**
 * Retry a Serializable transaction that lost a race (40001/40P01). Concurrent
 * join/heartbeat/disconnect/sweep operations touch the same ticket rows, so a
 * serialization failure is expected under load and must be retried, not surfaced.
 * Small randomized backoff keeps competing transactions from livelocking.
 */
async function withSerializableRetry(run, attempts = 6) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (serialization(error) && attempt < attempts - 1) {
        await new Promise(resolve => setTimeout(resolve, 5 * (attempt + 1) + Math.floor(Math.random() * 10)));
        continue;
      }
      throw error;
    }
  }
}
function mapConflict(error) {
  if (error instanceof AppError) return error;
  if (duplicate(error)) return new AppError(409, 'ACTIVE_MATCH_EXISTS', 'You already have a queue ticket or match reservation');
  if (serialization(error)) return new AppError(409, 'MATCHMAKING_CONFLICT', 'Matchmaking changed concurrently; retry the request');
  return error;
}
function problemWhere(preferences) {
  return {
    isPublished: true, isLessonExercise: false, language: preferences.language, testCases: { some: {} },
    ...(preferences.topicSlug ? { topicSlug: preferences.topicSlug } : {}),
    ...(preferences.difficulty ? { difficulty: preferences.difficulty } : {}),
    OR: [{ lessonId: null }, { lesson: { topic: { course: { isPublished: true } } } }]
  };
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
    const reservation = await tx.matchReservation.findFirst({
      where: { userId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }], match: { status: { in: ACTIVE } } },
      select: { userId: true }
    });
    if (reservation) return true;
    return Boolean(await tx.matchPlayer.findFirst({
      where: { userId, match: { status: { in: ACTIVE } } }, select: { userId: true }
    }));
  }

  async join(userId, rawContext = {}) {
    const context = normalizeContext(rawContext);
    if (!(await this.validateSession(userId, context.sessionId))) {
      throw new AppError(401, 'SESSION_INVALID', 'The exact authenticated session is not active');
    }
    const now = dateNow();
    const rating = await this.ratingOf(userId);
    try {
      return await withSerializableRetry(() => this.prisma.$transaction(async tx => {
          await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
          const exactSession = await tx.authSession.findFirst({
            where: { id: context.sessionId, userId, revokedAt: null, expiresAt: { gt: now } },
            select: { id: true }
          });
          if (!exactSession) throw new AppError(401, 'SESSION_INVALID', 'The exact authenticated session is no longer active');
          const expiredPending = await tx.matchReservation.findMany({
            where: { userId, expiresAt: { lte: now }, match: { status: 'PENDING', lobbyDeadline: null } }, select: { matchId: true }
          });
          for (const row of expiredPending) {
            await tx.match.updateMany({ where: { id: row.matchId, status: 'PENDING' },
              data: { status: 'EXPIRED', completedAt: now } });
            await tx.friendBattle.deleteMany({ where: { matchId: row.matchId } });
            await tx.matchReservation.deleteMany({ where: { userId, matchId: row.matchId } });
          }
          if (await this.hasLiveReservation(tx, userId, now)) {
            throw new AppError(409, 'ACTIVE_MATCH_EXISTS', 'You already have an active or pending match');
          }
          let old = await tx.matchQueueTicket.findUnique({ where: { userId } });
          if (old) {
            // Join/rejoin must serialize on the same ticket row as heartbeat,
            // disconnect and sweep before deciding whether to reuse or replace it.
            await tx.$queryRaw`SELECT "id" FROM "MatchQueueTicket"
              WHERE "id" = ${old.id} AND "userId" = ${userId} FOR UPDATE`;
            old = await tx.matchQueueTicket.findUnique({ where: { userId } });
          }
          if (old && old.expiresAt > now && old.presenceUntil > now &&
              await this.validateSession(userId, old.sessionId)) {
            if (old.sessionId !== context.sessionId) {
              throw new AppError(409, 'ALREADY_QUEUED', 'This account already has a queue ticket in another active session');
            }
            if (old.region !== context.region || (old.pingMs === null) !== (context.pingMs === null))
              throw new AppError(409, 'QUEUE_TRANSPORT_MISMATCH', 'Cancel the existing queue ticket before changing region or measurement mode');
            const existingPresence = await tx.matchQueuePresence.findUnique({ where: { connectionId: context.connectionId } });
            if (existingPresence?.disconnectedAt)
              throw new AppError(409, 'QUEUE_CONNECTION_CLOSED', 'Reconnect with a new connection identity');
            if (existingPresence && (existingPresence.ticketId !== old.id || existingPresence.sessionId !== context.sessionId)) {
              throw new AppError(409, 'CONNECTION_ID_IN_USE', 'This connection identity is already bound to another queue ticket');
            }
            const presenceExpiresAt = new Date(now.getTime() + this.presenceLeaseMs);
            await tx.matchQueuePresence.upsert({
              where: { connectionId: context.connectionId },
              create: { connectionId: context.connectionId, ticketId: old.id, sessionId: context.sessionId,
                expiresAt: presenceExpiresAt, disconnectedAt: null },
              update: { ticketId: old.id, sessionId: context.sessionId, expiresAt: presenceExpiresAt, disconnectedAt: null }
            });
            await tx.matchQueueTicket.update({ where: { id: old.id }, data: {
              presenceUntil: presenceExpiresAt, disconnectAt: null, pingMs: context.pingMs
            }});
            return publicTicket({ ...old, presenceUntil: presenceExpiresAt, pingMs: context.pingMs });
          }
          if (old) await tx.matchQueueTicket.deleteMany({ where: { id: old.id, userId } });
          const ticket = await tx.matchQueueTicket.create({ data: {
            id: randomUUID(), userId, sessionId: context.sessionId, rating,
            language: context.preferences.language, topicSlug: context.preferences.topicSlug,
            difficulty: context.preferences.difficulty, region: context.region, pingMs: context.pingMs,
            joinedAt: now, expiresAt: new Date(now.getTime() + this.maxWaitMs),
            presenceUntil: new Date(now.getTime() + this.presenceLeaseMs)
          }});
          await tx.matchQueuePresence.create({ data: {
            connectionId: context.connectionId, ticketId: ticket.id, sessionId: context.sessionId,
            expiresAt: new Date(now.getTime() + this.presenceLeaseMs), disconnectedAt: null
          }});
          return publicTicket(ticket);
        }, { isolationLevel: 'Serializable' }));
    } catch (error) {
      throw mapConflict(error);
    }
  }

  async leave(userId, context = {}) {
    if (!context.sessionId) throw new AppError(400, 'SESSION_ID_REQUIRED', 'Exact authenticated session identity is required to leave the queue');
    if (!context.ticketId) throw new AppError(400, 'TICKET_ID_REQUIRED', 'The exact queue ticket identity is required to leave the queue safely');
    const where = { id: context.ticketId, userId, sessionId: context.sessionId };
    const result = await this.prisma.matchQueueTicket.deleteMany({ where });
    return { status: 'LEFT_QUEUE', removed: result.count === 1 };
  }

  async getStatus(userId) {
    const now = dateNow();
    const reservation = await this.prisma.matchReservation.findFirst({
      where: { userId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }], match: { status: { in: ACTIVE } } },
      select: { matchId: true, kind: true }
    });
    if (reservation) return { status: 'MATCHED', matchId: reservation.matchId, matchType: reservation.kind };
    const ticket = await this.prisma.matchQueueTicket.findUnique({ where: { userId } });
    if (!ticket) return { status: 'NOT_QUEUED' };
    if (!(await this.validateSession(userId, ticket.sessionId))) {
      await this.prisma.matchQueueTicket.deleteMany({ where: { id: ticket.id, userId, sessionId: ticket.sessionId } });
      return { status: 'NOT_QUEUED' };
    }
    if (ticket.expiresAt <= now || ticket.presenceUntil <= now) {
      await this.prisma.matchQueueTicket.deleteMany({ where: {
        id: ticket.id, userId, sessionId: ticket.sessionId,
        OR: [{ expiresAt: { lte: now } }, { presenceUntil: { lte: now } }]
      }});
      return { status: 'NOT_QUEUED' };
    }
    const ahead = await this.prisma.matchQueueTicket.count({ where: {
      joinedAt: { lt: ticket.joinedAt }, expiresAt: { gt: now }, presenceUntil: { gt: now },
      language: ticket.language, region: ticket.region, topicSlug: ticket.topicSlug, difficulty: ticket.difficulty
    }});
    return { ...publicTicket(ticket), position: ahead + 1 };
  }

  async heartbeat(userId, context = {}) {
    if (!context.ticketId || !context.sessionId || !context.connectionId) {
      throw new AppError(400, 'TICKET_ID_REQUIRED', 'Ticket, session and connection identities are required');
    }
    if (!(await this.validateSession(userId, context.sessionId))) {
      throw new AppError(401, 'SESSION_INVALID', 'The exact authenticated session is not active');
    }
    const now = dateNow();
    const presenceExpiresAt = new Date(now.getTime() + this.presenceLeaseMs);
    try {
      await this.prisma.$transaction(async tx => {
        const locked = await tx.$queryRaw`SELECT "id" FROM "MatchQueueTicket"
          WHERE "id" = ${context.ticketId} AND "userId" = ${userId} AND "sessionId" = ${context.sessionId}
          FOR UPDATE`;
        if (!locked.length) throw new AppError(409, 'QUEUE_TICKET_STALE', 'Queue ticket is missing or expired');
        const ticket = await tx.matchQueueTicket.findFirst({ where: {
          id: context.ticketId, userId, sessionId: context.sessionId, expiresAt: { gt: now }, presenceUntil: { gt: now }
        }});
        if (!ticket) throw new AppError(409, 'QUEUE_TICKET_STALE', 'Queue ticket has expired or its lease ended');
        // Internal legacy callers may omit transport context; actual REST and
        // Socket.IO always provide it. Never move a ticket across pools/regions.
        if (context.region !== undefined && (ticket.region !== context.region ||
            (ticket.pingMs === null) !== (context.pingMs == null)))
          throw new AppError(409, 'QUEUE_TRANSPORT_MISMATCH', 'Cancel the ticket before changing region or measurement mode');
        const session = await tx.authSession.findFirst({ where: {
          id: context.sessionId, userId, revokedAt: null, expiresAt: { gt: now }
        }, select: { id: true }});
        if (!session) throw new AppError(401, 'SESSION_INVALID', 'The exact authenticated session is no longer active');
        const existing = await tx.matchQueuePresence.findUnique({ where: { connectionId: context.connectionId } });
        if (existing?.disconnectedAt) {
          throw new AppError(409, 'QUEUE_CONNECTION_CLOSED', 'This connection was already disconnected; reconnect with a new connection identity');
        }
        if (existing && (existing.ticketId !== ticket.id || existing.sessionId !== context.sessionId)) {
          throw new AppError(409, 'CONNECTION_ID_IN_USE', 'Connection identity belongs to another queue ticket');
        }
        await tx.matchQueuePresence.upsert({
          where: { connectionId: context.connectionId },
          create: { connectionId: context.connectionId, ticketId: ticket.id, sessionId: context.sessionId,
            expiresAt: presenceExpiresAt, disconnectedAt: null },
          update: { expiresAt: presenceExpiresAt }
        });
        const latest = await tx.matchQueuePresence.aggregate({
          where: { ticketId: ticket.id, sessionId: context.sessionId, disconnectedAt: null, expiresAt: { gt: now } },
          _max: { expiresAt: true }
        });
        await tx.matchQueueTicket.updateMany({
          where: { id: ticket.id, userId, sessionId: context.sessionId, expiresAt: { gt: now } },
          data: { presenceUntil: latest._max.expiresAt || presenceExpiresAt, disconnectAt: null,
            ...(context.region !== undefined && context.pingMs != null ? { pingMs: context.pingMs } : {}) }
        });
      }, { isolationLevel: 'Serializable' });
    } catch (error) { throw mapConflict(error); }
    return this.getStatus(userId);
  }

  async disconnect(userId, context = {}) {
    if (!context.ticketId || !context.sessionId || !context.connectionId) return { status: 'UNCHANGED' };
    const now = dateNow();
    const grace = new Date(now.getTime() + this.disconnectGraceMs);
    try {
      return await this.prisma.$transaction(async tx => {
        const locked = await tx.$queryRaw`SELECT "id" FROM "MatchQueueTicket"
          WHERE "id" = ${context.ticketId} AND "userId" = ${userId} AND "sessionId" = ${context.sessionId}
          FOR UPDATE`;
        if (!locked.length) return { status: 'UNCHANGED' };
        const presence = await tx.matchQueuePresence.findUnique({ where: { connectionId: context.connectionId } });
        if (!presence || presence.ticketId !== context.ticketId || presence.sessionId !== context.sessionId) {
          return { status: 'UNCHANGED' };
        }
        if (!presence.disconnectedAt) {
          await tx.matchQueuePresence.updateMany({
            where: { connectionId: context.connectionId, ticketId: context.ticketId,
              sessionId: context.sessionId, disconnectedAt: null },
            data: { disconnectedAt: now, expiresAt: (await tx.matchQueueTicket.findUnique({
              where: { id: context.ticketId }, select: { expiresAt: true }
            })).expiresAt }
          });
        }
        const latest = await tx.matchQueuePresence.aggregate({
          where: { ticketId: context.ticketId, sessionId: context.sessionId,
            disconnectedAt: null, expiresAt: { gt: now } }, _max: { expiresAt: true }
        });
        const until = latest._max.expiresAt || grace;
        const result = await tx.matchQueueTicket.updateMany({
          where: { id: context.ticketId, userId, sessionId: context.sessionId, expiresAt: { gt: now } },
          data: { disconnectAt: latest._max.expiresAt ? null : grace, presenceUntil: until }
        });
        return {
          status: result.count ? (latest._max.expiresAt ? 'OTHER_TAB_CONNECTED' : 'DISCONNECT_GRACE') : 'UNCHANGED',
          graceUntil: result.count && !latest._max.expiresAt ? grace.toISOString() : null
        };
      }, { isolationLevel: 'Serializable' });
    } catch (error) { throw mapConflict(error); }
  }

  async sweep(now = dateNow()) {
    const at = now instanceof Date ? now : new Date(now);
    // A ticket row lock is the serialization point shared by heartbeat, disconnect,
    // and sweep. No global presence delete runs ahead of these per-ticket locks.
    const candidates = await this.prisma.matchQueueTicket.findMany({
      where: { expiresAt: { gt: at } }, orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }]
    });
    for (const candidate of candidates) {
      try {
        await withSerializableRetry(() => this.prisma.$transaction(async tx => {
          const locked = await tx.$queryRaw`SELECT "id" FROM "MatchQueueTicket"
            WHERE "id" = ${candidate.id} AND "userId" = ${candidate.userId} AND "sessionId" = ${candidate.sessionId}
            FOR UPDATE`;
          if (!locked.length) return;
          const ticket = await tx.matchQueueTicket.findUnique({ where: { id: candidate.id } });
          if (!ticket || ticket.expiresAt <= at) return;
          const session = await tx.authSession.findFirst({
            where: { id: ticket.sessionId, userId: ticket.userId, revokedAt: null, expiresAt: { gt: at } },
            select: { id: true }
          });
          if (!session) {
            await tx.matchQueueTicket.deleteMany({ where: { id: ticket.id, userId: ticket.userId, sessionId: ticket.sessionId } });
            return;
          }
          await tx.matchQueuePresence.deleteMany({ where: { ticketId: ticket.id, expiresAt: { lte: at } } });
          const latest = await tx.matchQueuePresence.aggregate({
            where: { ticketId: ticket.id, sessionId: ticket.sessionId, disconnectedAt: null, expiresAt: { gt: at } },
            _max: { expiresAt: true }
          });
          if (latest._max.expiresAt) {
            await tx.matchQueueTicket.updateMany({ where: { id: ticket.id, sessionId: ticket.sessionId, expiresAt: { gt: at } },
              data: { presenceUntil: latest._max.expiresAt, disconnectAt: null } });
          } else if (ticket.presenceUntil <= at) {
            await tx.matchQueueTicket.deleteMany({ where: { id: ticket.id, userId: ticket.userId, sessionId: ticket.sessionId,
              expiresAt: { gt: at }, presenceUntil: { lte: at } } });
          }
        }, { isolationLevel: 'Serializable' }));
      } catch (error) {
        if (!serialization(error) && !duplicate(error)) throw error;
      }
    }

    // Capture whom to notify before dropping tickets that waited past expiresAt:
    // these players timed out without a match (revoked-session drops above are not
    // timeouts and keep expiresAt in the future, so they are excluded here).
    const timedOutRows = await this.prisma.matchQueueTicket.findMany({
      where: { expiresAt: { lte: at } }, select: { userId: true }
    });
    await withSerializableRetry(() => this.prisma.matchQueueTicket.deleteMany({ where: { expiresAt: { lte: at } } }));
    await withSerializableRetry(() => this.prisma.$transaction(async tx => {
      const rows = await tx.friendBattle.findMany({
        where: { expiresAt: { lte: at }, match: { status: 'PENDING' } }, select: { id: true, matchId: true }
      });
      for (const invite of rows) {
        await tx.match.updateMany({ where: { id: invite.matchId, status: 'PENDING' },
          data: { status: 'EXPIRED', completedAt: at } });
        await tx.friendBattle.deleteMany({ where: { id: invite.id } });
        await tx.matchReservation.deleteMany({ where: { matchId: invite.matchId } });
      }
    }, { isolationLevel: 'Serializable' }));

    const tickets = await this.prisma.matchQueueTicket.findMany({
      where: { expiresAt: { gt: at }, presenceUntil: { gt: at },
        presences: { some: { expiresAt: { gt: at }, disconnectedAt: null } } },
      orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }]
    });
    const matches = [];
    for (const first of tickets) {
      const currentFirst = await this.prisma.matchQueueTicket.findUnique({ where: { id: first.id } });
      if (!currentFirst || currentFirst.expiresAt <= at || currentFirst.presenceUntil <= at) continue;
      const pool = await this.prisma.matchQueueTicket.findMany({
        where: { id: { not: currentFirst.id }, expiresAt: { gt: at }, presenceUntil: { gt: at },
          presences: { some: { expiresAt: { gt: at }, disconnectedAt: null } } },
        orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }]
      });
      const opponents = orderedOpponents(pool.map(toPolicy), toPolicy(currentFirst), at.getTime());
      // Do not strand the first ticket when its closest opponent has no shared
      // judgeable exercise. Try the next compatible opponent in policy order.
      for (const opponent of opponents) {
        const second = pool.find(ticket => ticket.id === opponent.ticketId);
        if (!second) continue;
        try {
          const match = await this.createPair(currentFirst, second, at);
          if (match) { matches.push(match); break; }
        } catch (error) {
          if (!serialization(error) && !duplicate(error) && !(error instanceof AppError && error.status === 409)) throw error;
        }
      }
    }
    return { matches, timedOut: [...new Set(timedOutRows.map(row => row.userId))] };
  }

  async createPair(firstTicket, secondTicket, now = dateNow()) {
    const [left, right] = [firstTicket, secondTicket].sort((a, b) => a.userId.localeCompare(b.userId));
    const leftPolicy = toPolicy(left);
    const rightPolicy = toPolicy(right);
    const common = commonPreferences(leftPolicy, rightPolicy, now.getTime());
    if (!common) return null;
    const choices = await this.prisma.problem.findMany({
      where: problemWhere(common), select: { id: true }, orderBy: { id: 'asc' }, take: 100
    });
    if (!choices.length) return null;
    const problemIds = choices.map(row => row.id);
    const userIds = [left.userId, right.userId];
    try {
      return await this.prisma.$transaction(async tx => {
        // All battle creation paths take user locks in this deterministic order.
        for (const id of userIds) await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`;
        const lockedTickets = await tx.$queryRaw`SELECT "id" FROM "MatchQueueTicket"
          WHERE "id" IN (${left.id}, ${right.id})
          AND "expiresAt" > ${now} AND "presenceUntil" > ${now}
          ORDER BY "userId" FOR UPDATE`;
        if (lockedTickets.length !== 2) return null;
        const tickets = await tx.matchQueueTicket.findMany({ where: {
          id: { in: [left.id, right.id] }, expiresAt: { gt: now }, presenceUntil: { gt: now },
          presences: { some: { expiresAt: { gt: now }, disconnectedAt: null } }
        }});
        if (tickets.length !== 2) return null;
        // A heartbeat may have changed measured RTT since candidate selection.
        if (!commonPreferences(toPolicy(tickets[0]), toPolicy(tickets[1]), now.getTime())) return null;
        const sessions = await tx.authSession.findMany({ where: {
          OR: [{ id: left.sessionId, userId: left.userId }, { id: right.sessionId, userId: right.userId }],
          revokedAt: null, expiresAt: { gt: now }
        }, select: { id: true }});
        if (sessions.length !== 2) return null;
        const livePresences = await tx.matchQueuePresence.findMany({ where: {
          OR: [
            { ticketId: left.id, sessionId: left.sessionId, expiresAt: { gt: now }, disconnectedAt: null },
            { ticketId: right.id, sessionId: right.sessionId, expiresAt: { gt: now }, disconnectedAt: null }
          ]
        }, select: { ticketId: true }, distinct: ['ticketId'] });
        if (livePresences.length !== 2) return null;
        for (const userId of userIds) if (await this.hasLiveReservation(tx, userId, now)) {
          throw new AppError(409, 'ACTIVE_MATCH_EXISTS', 'A participant already has an active or pending match');
        }
        const selectedProblem = await tx.problem.findFirst({
          where: { id: { in: problemIds }, ...problemWhere(common) }, select: { id: true }, orderBy: { id: 'asc' }
        });
        if (!selectedProblem) return null;
        const ratings = await Promise.all(userIds.map(userId =>
          tx.rating.upsert({ where: { userId }, create: { userId }, update: {} })));
        const ratingRows = new Map(ratings.map(row => [row.userId, row]));
        // A found pair opens a ready lobby, not a live match: both clients can
        // inspect language/difficulty/test count and press Ready. startedAt is
        // set only when both are ready, so the 30-minute clock starts then.
        const lobbyDeadline = new Date(now.getTime() + LOBBY_READY_TTL_MS);
        const match = await tx.match.create({ data: {
          type: 'RANKED', status: 'PENDING', problemId: selectedProblem.id, startedAt: null, lobbyDeadline,
          players: { create: userIds.map((userId, seat) => {
            const rating = ratingRows.get(userId);
            return {
              userId, seat, ratingBefore: rating.points,
              matchesBefore: rating.matchesPlayed, streakBefore: rating.winStreak
            };
          }) }
        }, select: SELECT_MATCH });
        await tx.matchReservation.createMany({ data: userIds.map(userId => ({ userId, matchId: match.id, kind: 'RANKED', expiresAt: lobbyDeadline })) });
        const removed = await tx.matchQueueTicket.deleteMany({ where: {
          id: { in: [left.id, right.id] }, userId: { in: userIds },
          sessionId: { in: [left.sessionId, right.sessionId] }
        }});
        if (removed.count !== 2) throw new AppError(409, 'QUEUE_TICKET_STALE', 'Queue tickets changed during match creation');
        return serializeMatch(match);
      }, { isolationLevel: 'Serializable' });
    } catch (error) { throw mapConflict(error); }
  }
}
