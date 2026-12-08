/** Elo helpers and the ranked rating policy. Pure functions, independent from Prisma. */
export function expectedScore(playerRating, opponentRating) {
  if (!Number.isFinite(playerRating) || !Number.isFinite(opponentRating)) {
    throw new TypeError('Ratings must be finite numbers');
  }
  return 1 / (1 + 10 ** ((opponentRating - playerRating) / 400));
}

export function calculateElo(ratingA, ratingB, scoreA, kFactor = 32) {
  if (![ratingA, ratingB].every(Number.isFinite) ||
      ![0, 0.5, 1].includes(scoreA) ||
      !Number.isFinite(kFactor) || kFactor <= 0) {
    throw new TypeError('Invalid rating input');
  }
  // The two players' changes must be exact opposites. Independent rounding can
  // otherwise create or destroy one rating point at half-point boundaries.
  const deltaA = Math.round(kFactor * (scoreA - expectedScore(ratingA, ratingB)));
  const deltaB = -deltaA;
  return { deltaA, deltaB };
}

export const RATING_POLICY = Object.freeze({
  BASE_K: 32,
  PROVISIONAL_K: 64,
  PROVISIONAL_MATCHES: 10,
  STREAK_BONUS_FROM: 3,
  STREAK_BONUS_STEP: 2,
  STREAK_BONUS_CAP: 6,
  GAP_FREE: 200,
  GAP_SCALE: 1200,
  GAP_MIN_FACTOR: 0.5,
  ABANDON_MULTIPLIER: 1.5,
  ABANDON_MIN_LOSS: 10,
  DOUBLE_ABANDON_LOSS: 10,
});

/** Provisional players (< 10 ranked matches) move twice as fast. */
export function kFactorFor(matchesPlayed) {
  if (!Number.isFinite(matchesPlayed) || matchesPlayed < 0) {
    throw new TypeError('matchesPlayed must be a non-negative finite number');
  }
  return matchesPlayed < RATING_POLICY.PROVISIONAL_MATCHES
    ? RATING_POLICY.PROVISIONAL_K
    : RATING_POLICY.BASE_K;
}

/**
 * Large rating gaps reduce the stake for both sides so an upset cannot swing an
 * unlimited number of points. Within 200 points the full Elo stake applies.
 */
export function gapDamping(ratingA, ratingB) {
  if (!Number.isFinite(ratingA) || !Number.isFinite(ratingB)) {
    throw new TypeError('Ratings must be finite numbers');
  }
  const gap = Math.abs(ratingA - ratingB);
  if (gap <= RATING_POLICY.GAP_FREE) return 1;
  return Math.max(
    RATING_POLICY.GAP_MIN_FACTOR,
    1 - (gap - RATING_POLICY.GAP_FREE) / RATING_POLICY.GAP_SCALE
  );
}

/** Bonus grows from the third consecutive win: +2, +4, then capped at +6. */
export function streakBonus(streakBefore) {
  const streak = Math.max(0, Math.trunc(streakBefore || 0));
  if (streak + 1 < RATING_POLICY.STREAK_BONUS_FROM) return 0;
  const steps = streak - (RATING_POLICY.STREAK_BONUS_FROM - 2);
  return Math.min(RATING_POLICY.STREAK_BONUS_CAP, RATING_POLICY.STREAK_BONUS_STEP * steps);
}

export function rankedWin({
  winnerRating, loserRating,
  winnerMatchesPlayed = 0, loserMatchesPlayed = 0, winnerStreak = 0,
}) {
  const expected = expectedScore(winnerRating, loserRating);
  const damping = gapDamping(winnerRating, loserRating);
  // A decisive Elo outcome can round to zero at extreme gaps; keep one point of movement.
  const gain = Math.max(1, Math.round(kFactorFor(winnerMatchesPlayed) * (1 - expected) * damping));
  const loss = Math.max(1, Math.round(kFactorFor(loserMatchesPlayed) * (1 - expected) * damping));
  return { winnerDelta: gain + streakBonus(winnerStreak), loserDelta: -loss };
}

export function rankedDraw({
  ratingA, ratingB, matchesPlayedA = 0, matchesPlayedB = 0,
}) {
  const expectedA = expectedScore(ratingA, ratingB);
  const damping = gapDamping(ratingA, ratingB);
  const deltaA = Math.round(kFactorFor(matchesPlayedA) * (0.5 - expectedA) * damping);
  const deltaB = Math.round(kFactorFor(matchesPlayedB) * (0.5 - (1 - expectedA)) * damping);
  return { deltaA, deltaB };
}

/** The quitter still loses; the winner is credited normally. */
export function rankedAbandon({
  winnerRating, loserRating,
  winnerMatchesPlayed = 0, loserMatchesPlayed = 0, winnerStreak = 0,
}) {
  const { winnerDelta, loserDelta } = rankedWin({
    winnerRating, loserRating, winnerMatchesPlayed, loserMatchesPlayed, winnerStreak,
  });
  const penalty = Math.max(
    RATING_POLICY.ABANDON_MIN_LOSS,
    Math.round(Math.abs(loserDelta) * RATING_POLICY.ABANDON_MULTIPLIER)
  );
  return { winnerDelta, loserDelta: -penalty };
}

export function doubleAbandonPenalty() {
  return -RATING_POLICY.DOUBLE_ABANDON_LOSS;
}

const SEASON_ID = /^(\d{4})-Q([1-4])$/;

export function seasonWindow(date = new Date()) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError('seasonWindow requires a valid Date');
  }
  const year = date.getUTCFullYear();
  const quarter = Math.floor(date.getUTCMonth() / 3) + 1;
  const startMonth = (quarter - 1) * 3;
  return {
    id: `${year}-Q${quarter}`,
    name: `Season ${year} Q${quarter}`,
    startsAt: new Date(Date.UTC(year, startMonth, 1)),
    endsAt: new Date(Date.UTC(year, startMonth + 3, 1)),
  };
}

export function seasonWindowFromId(seasonId) {
  const match = typeof seasonId === 'string' ? SEASON_ID.exec(seasonId) : null;
  if (!match) return null;
  const year = Number(match[1]);
  const quarter = Number(match[2]);
  const startMonth = (quarter - 1) * 3;
  return {
    id: seasonId,
    name: `Season ${year} Q${quarter}`,
    startsAt: new Date(Date.UTC(year, startMonth, 1)),
    endsAt: new Date(Date.UTC(year, startMonth + 3, 1)),
  };
}
