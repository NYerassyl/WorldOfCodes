/** Ranked ladder: seven leagues shared by the API and the leaderboard. */
export const RANKS = Object.freeze([
  Object.freeze({ name: 'Bronze', min: 0, max: 1099 }),
  Object.freeze({ name: 'Silver', min: 1100, max: 1249 }),
  Object.freeze({ name: 'Gold', min: 1250, max: 1399 }),
  Object.freeze({ name: 'Platinum', min: 1400, max: 1549 }),
  Object.freeze({ name: 'Diamond', min: 1550, max: 1699 }),
  Object.freeze({ name: 'Master', min: 1700, max: 1849 }),
  Object.freeze({ name: 'Grandmaster', min: 1850, max: Infinity }),
]);

export function rankForPoints(points) {
  if (!Number.isFinite(points)) throw new TypeError('Rating points must be a finite number');
  const value = Math.max(0, Math.trunc(points));
  return RANKS.find(rank => value >= rank.min && value <= rank.max) || RANKS[0];
}

export const leagueForPoints = rankForPoints;
