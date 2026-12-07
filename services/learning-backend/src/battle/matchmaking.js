import { Prisma } from '@prisma/client';
import { AppError } from '../lib/errors.js';
import {
  countBattleProblems, createMatchTx, ensureRating, getBattleProblem, hasActiveMatch,
} from './service.js';

export const SUPPORTED_LANGUAGES = ['python'];
export const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'];

export const DEFAULT_MATCHMAKING_CONFIG = {
  // A waiting ticket older than this is dropped on the next queue touch.
  maxWaitMs: 60_000,
  // Rating window: start at ±baseTolerance and widen by expandBy every
  // expandEveryMs of waiting, capped at maxTolerance. The longer a player waits,
  // the wider the opponent rating gap they accept.
  baseTolerance: 100,
  expandBy: 100,
  expandEveryMs: 10_000,
  maxTolerance: 1000,
};

/**
 * Validate and normalise the player's queue preferences. `difficulty` and
 * `topicSlug` are optional; absent (null) means "any". `language` defaults to the
 * only judgable track. Throws AppError on malformed input.
 */
export function normalizePreferences(input = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError(400, 'INVALID_PREFERENCES', 'Queue preferences must be an object');
  }
  const language = input.language == null ? 'python' : String(input.language).toLowerCase();
  if (!SUPPORTED_LANGUAGES.includes(language)) {
    throw new AppError(400, 'UNSUPPORTED_LANGUAGE', `Supported languages: ${SUPPORTED_LANGUAGES.join(', ')}`);
  }
  const difficulty = input.difficulty == null ? null : String(input.difficulty).toUpperCase();
  if (difficulty !== null && !DIFFICULTIES.includes(difficulty)) {
    throw new AppError(400, 'INVALID_DIFFICULTY', `difficulty must be one of ${DIFFICULTIES.join(', ')}`);
  }
  const topicSlug = input.topicSlug == null ? null : String(input.topicSlug).trim();
  if (topicSlug !== null && (topicSlug.length === 0 || topicSlug.length > 80)) {
    throw new AppError(400, 'INVALID_TOPIC', 'topicSlug must be a non-empty slug');
  }
  return { language, difficulty, topicSlug };
}

// null means "any": two sides agree when equal, or at least one leaves it open.
function mergeField(a, b) {
  if (a == null) return { ok: true, value: b };
  if (b == null) return { ok: true, value: a };
  return a === b ? { ok: true, value: a } : { ok: false, value: null };
}

/**
 * Reconcile two players' preferences. Returns the agreed problem constraints
 * (language/difficulty/topicSlug) or null when they are incompatible. Pure.
 */
export function resolveMatch(self, candidate) {
  if (self.language !== candidate.language) return null;
  const difficulty = mergeField(self.difficulty, candidate.difficulty);
  if (!difficulty.ok) return null;
  const topicSlug = mergeField(self.topicSlug, candidate.topicSlug);
  if (!topicSlug.ok) return null;
  return { language: self.language, difficulty: difficulty.value, topicSlug: topicSlug.value };
}

/**
 * Elo window a ticket accepts after waiting `waitedMs`. Pure so the pairing
 * policy can be tested without a database.
 */
export function ratingTolerance(waitedMs, cfg = DEFAULT_MATCHMAKING_CONFIG) {
  const steps = Math.max(0, Math.floor(waitedMs / cfg.expandEveryMs));
  return Math.min(cfg.baseTolerance + steps * cfg.expandBy, cfg.maxTolerance);
}

/**
 * Pick the closest-rated waiting opponent whose preferences are compatible and
 * whose (possibly widened) rating window admits the joining player. Returns
 * `{ ticket, resolved }` with the agreed problem constraints, or null. Pure.
 */
export function selectOpponent(candidates, { rating, now, preferences, cfg = DEFAULT_MATCHMAKING_CONFIG }) {
  let best = null;
  let bestResolved = null;
  let bestGap = Infinity;
  for (const candidate of candidates) {
    const resolved = resolveMatch(preferences, {
      language: candidate.language, difficulty: candidate.difficulty, topicSlug: candidate.topicSlug,
    });
    if (!resolved) continue;
    const gap = Math.abs(candidate.rating - rating);
    const waitedMs = now - new Date(candidate.joinedAt).getTime();
    const tolerance = Math.max(cfg.baseTolerance, ratingTolerance(waitedMs, cfg));
    if (gap <= tolerance && gap < bestGap) {
      best = candidate;
      bestResolved = resolved;
      bestGap = gap;
    }
  }
  return best ? { ticket: best, resolved: bestResolved } : null;
}

/**
 * PostgreSQL-backed ranked queue. Tickets live in the `QueueTicket` table, so the
 * queue survives restarts and multiple processes share it. Pairing scans the pool
 * with `FOR UPDATE SKIP LOCKED`, matches on rating and preferences, and creates
 * the match in the same transaction, so concurrent joins never claim the same
 * opponent and never block each other.
 */
export class MatchmakingQueue {
  constructor(prisma, config = {}) {
    this.prisma = prisma;
    this.config = { ...DEFAULT_MATCHMAKING_CONFIG, ...config };
  }

  async join(userId, preferencesInput = {}) {
    const preferences = normalizePreferences(preferencesInput);
    try {
      return await this.prisma.$transaction(async tx => {
        // Expired tickets are not pruned here: a still-connected waiter is better
        // matched than dropped, and the background sweeper handles real timeouts.
        if (await hasActiveMatch(tx, userId)) {
          throw new AppError(409, 'ALREADY_IN_MATCH', 'Finish your current battle before queuing again');
        }
        const existing = await tx.queueTicket.findUnique({ where: { userId }, select: { id: true } });
        if (existing) throw new AppError(409, 'ALREADY_QUEUED', 'You are already waiting for an opponent');

        // A preference nobody can satisfy would wait forever; reject it up front.
        if (preferences.difficulty || preferences.topicSlug) {
          const available = await countBattleProblems(tx, preferences);
          if (available === 0) throw new AppError(409, 'NO_MATCHING_PROBLEMS', 'No battle problems match those preferences');
        }

        const { points: rating } = await ensureRating(tx, userId);
        const chosen = await this.#claimOpponent(tx, { userId, rating, preferences });

        if (!chosen) {
          const ticket = await tx.queueTicket.create({
            data: { userId, rating, language: preferences.language,
              difficulty: preferences.difficulty, topicSlug: preferences.topicSlug },
            select: { id: true },
          });
          return { status: 'QUEUED', ticketId: ticket.id };
        }

        await tx.queueTicket.delete({ where: { id: chosen.ticket.id } });
        const problemId = await getBattleProblem(tx, { constraints: chosen.resolved });
        const match = await createMatchTx(tx, { userIds: [chosen.ticket.userId, userId], type: 'RANKED', problemId });
        return { status: 'MATCHED', match };
      });
    } catch (error) {
      // A race on the per-user unique ticket means the player enqueued twice.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError(409, 'ALREADY_QUEUED', 'You are already waiting for an opponent');
      }
      throw error;
    }
  }

  async leave(userId) {
    await this.prisma.queueTicket.deleteMany({ where: { userId } });
    return { status: 'LEFT_QUEUE' };
  }

  /**
   * Remove tickets that have waited past `maxWaitMs` and return the userIds that
   * were dropped, so the caller can notify those players that their queue timed
   * out. A periodic caller (the Socket.IO layer) drives this.
   */
  async sweepExpired() {
    const cutoff = new Date(Date.now() - this.config.maxWaitMs);
    return this.prisma.$transaction(async tx => {
      const expired = await tx.queueTicket.findMany({
        where: { joinedAt: { lt: cutoff } }, select: { id: true, userId: true },
      });
      if (expired.length) {
        await tx.queueTicket.deleteMany({ where: { id: { in: expired.map(t => t.id) } } });
      }
      return expired.map(t => t.userId);
    });
  }

  /**
   * Lock the nearest-rated waiting tickets in the same language within the widest
   * possible window and return the best eligible opponent, or null. Preference and
   * rating-window checks run in selectOpponent. SKIP LOCKED lets parallel joins
   * pick different opponents instead of serialising behind one lock.
   */
  async #claimOpponent(tx, { userId, rating, preferences }) {
    const cfg = this.config;
    const candidates = await tx.$queryRaw`
      SELECT "id", "userId", "rating", "language", "difficulty", "topicSlug", "joinedAt"
      FROM "QueueTicket"
      WHERE "userId" <> ${userId}
        AND "language" = ${preferences.language}
        AND ABS("rating" - ${rating}) <= ${cfg.maxTolerance}
      ORDER BY ABS("rating" - ${rating}) ASC, "joinedAt" ASC
      LIMIT 50
      FOR UPDATE SKIP LOCKED
    `;
    return selectOpponent(candidates, { rating, now: Date.now(), preferences, cfg });
  }
}
