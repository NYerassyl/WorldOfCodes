import { Prisma } from '@prisma/client';
import { AppError } from '../lib/errors.js';
import { createMatchTx, ensureRating, getBattleProblem } from './service.js';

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
 * Elo window a ticket accepts after waiting `waitedMs`. Pure so the pairing
 * policy can be tested without a database.
 */
export function ratingTolerance(waitedMs, cfg = DEFAULT_MATCHMAKING_CONFIG) {
  const steps = Math.max(0, Math.floor(waitedMs / cfg.expandEveryMs));
  return Math.min(cfg.baseTolerance + steps * cfg.expandBy, cfg.maxTolerance);
}

/**
 * Pick the closest-rated waiting opponent whose (possibly widened) window admits
 * the joining player's rating. The joining player just arrived, so its own window
 * is `baseTolerance`; an opponent qualifies when the gap fits within the wider of
 * the two windows. `candidates` may be in any order. Pure — no I/O.
 */
export function selectOpponent(candidates, { rating, now, cfg = DEFAULT_MATCHMAKING_CONFIG }) {
  let best = null;
  let bestGap = Infinity;
  for (const candidate of candidates) {
    const gap = Math.abs(candidate.rating - rating);
    const waitedMs = now - new Date(candidate.joinedAt).getTime();
    const tolerance = Math.max(cfg.baseTolerance, ratingTolerance(waitedMs, cfg));
    if (gap <= tolerance && gap < bestGap) {
      best = candidate;
      bestGap = gap;
    }
  }
  return best;
}

/**
 * PostgreSQL-backed ranked queue. Tickets live in the `QueueTicket` table, so the
 * queue survives restarts and multiple processes share it. Pairing scans the pool
 * with `FOR UPDATE SKIP LOCKED`, so concurrent joins never claim the same opponent
 * and never block each other.
 */
export class MatchmakingQueue {
  constructor(prisma, config = {}) {
    this.prisma = prisma;
    this.config = { ...DEFAULT_MATCHMAKING_CONFIG, ...config };
  }

  async join(userId) {
    const cfg = this.config;
    try {
      return await this.prisma.$transaction(async tx => {
        await this.#pruneExpired(tx);

        const existing = await tx.queueTicket.findUnique({ where: { userId }, select: { id: true } });
        if (existing) throw new AppError(409, 'ALREADY_QUEUED', 'You are already waiting for an opponent');

        const { points: rating } = await ensureRating(tx, userId);
        const opponent = await this.#claimOpponent(tx, { userId, rating });

        if (!opponent) {
          const ticket = await tx.queueTicket.create({ data: { userId, rating }, select: { id: true } });
          return { status: 'QUEUED', ticketId: ticket.id };
        }

        await tx.queueTicket.delete({ where: { id: opponent.id } });
        // Resolve the problem on the same tx so pairing and match creation commit together.
        const problemId = await getBattleProblem(tx);
        const match = await createMatchTx(tx, { userIds: [opponent.userId, userId], type: 'RANKED', problemId });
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

  /** Remove tickets that have waited past `maxWaitMs`. Safe to call repeatedly. */
  async prune() {
    const cutoff = new Date(Date.now() - this.config.maxWaitMs);
    const { count } = await this.prisma.queueTicket.deleteMany({ where: { joinedAt: { lt: cutoff } } });
    return count;
  }

  async #pruneExpired(tx) {
    const cutoff = new Date(Date.now() - this.config.maxWaitMs);
    await tx.queueTicket.deleteMany({ where: { joinedAt: { lt: cutoff } } });
  }

  /**
   * Lock the nearest-rated waiting tickets within the widest possible window and
   * return the best eligible opponent, or null. SKIP LOCKED lets parallel joins
   * pick different opponents instead of serialising behind one lock.
   */
  async #claimOpponent(tx, { userId, rating }) {
    const cfg = this.config;
    const candidates = await tx.$queryRaw`
      SELECT "id", "userId", "rating", "joinedAt"
      FROM "QueueTicket"
      WHERE "userId" <> ${userId}
        AND ABS("rating" - ${rating}) <= ${cfg.maxTolerance}
      ORDER BY ABS("rating" - ${rating}) ASC, "joinedAt" ASC
      LIMIT 50
      FOR UPDATE SKIP LOCKED
    `;
    return selectOpponent(candidates, { rating, now: Date.now(), cfg });
  }
}
