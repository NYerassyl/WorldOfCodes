import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RATING_POLICY, kFactorFor, gapDamping, streakBonus, rankedWin, rankedDraw,
  rankedAbandon, doubleAbandonPenalty, seasonWindow, seasonWindowFromId,
} from '../src/battle/rating.js';

test('provisional players use a doubled K for their first ten ranked matches', () => {
  for (const matches of [0, 1, 9]) assert.equal(kFactorFor(matches), RATING_POLICY.PROVISIONAL_K);
  for (const matches of [10, 11, 250]) assert.equal(kFactorFor(matches), RATING_POLICY.BASE_K);
  assert.throws(() => kFactorFor(-1), TypeError);
  assert.throws(() => kFactorFor(Number.NaN), TypeError);
});

test('win streak bonus starts on the third consecutive win and caps at six', () => {
  const cases = [[0, 0], [1, 0], [2, 2], [3, 4], [4, 6], [9, 6]];
  for (const [before, bonus] of cases) assert.equal(streakBonus(before), bonus, `streak ${before}`);
});

test('rating gaps beyond 200 points damp the stake, never below half', () => {
  assert.equal(gapDamping(1000, 1000), 1);
  assert.equal(gapDamping(1000, 1200), 1);
  assert.ok(Math.abs(gapDamping(1000, 1400) - (1 - 200 / 1200)) < 1e-9);
  assert.equal(gapDamping(1000, 5000), RATING_POLICY.GAP_MIN_FACTOR);
  assert.equal(gapDamping(5000, 1000), RATING_POLICY.GAP_MIN_FACTOR);
});

test('equal provisional players trade a full doubled elo stake', () => {
  assert.deepEqual(rankedWin({ winnerRating: 1000, loserRating: 1000 }), {
    winnerDelta: 32, loserDelta: -32,
  });
});

test('established players trade the base stake, with streak bonus added to the winner', () => {
  assert.deepEqual(rankedWin({
    winnerRating: 1000, loserRating: 1000, winnerMatchesPlayed: 10, loserMatchesPlayed: 10,
  }), { winnerDelta: 16, loserDelta: -16 });
  assert.deepEqual(rankedWin({
    winnerRating: 1000, loserRating: 1000, winnerMatchesPlayed: 10, loserMatchesPlayed: 10, winnerStreak: 2,
  }), { winnerDelta: 18, loserDelta: -16 });
});

test('a big gap gives the favourite one point and dampens the upset win', () => {
  assert.deepEqual(rankedWin({
    winnerRating: 1800, loserRating: 1000, winnerMatchesPlayed: 10, loserMatchesPlayed: 10,
  }), { winnerDelta: 1, loserDelta: -1 });
  assert.deepEqual(rankedWin({
    winnerRating: 1000, loserRating: 1800, winnerMatchesPlayed: 0, loserMatchesPlayed: 0,
  }), { winnerDelta: 32, loserDelta: -32 });
});

test('winner gain and loser loss stay symmetric when both K factors match', () => {
  for (const [winnerRating, loserRating] of [[1000, 1100], [1400, 1250], [2000, 1000]]) {
    const { winnerDelta, loserDelta } = rankedWin({
      winnerRating, loserRating, winnerMatchesPlayed: 10, loserMatchesPlayed: 10,
    });
    assert.equal(winnerDelta, -loserDelta, `${winnerRating} vs ${loserRating}`);
  }
});

test('draws split the expected score, with equal rated players unchanged', () => {
  assert.deepEqual(rankedDraw({ ratingA: 1000, ratingB: 1000 }), { deltaA: 0, deltaB: 0 });
  const result = rankedDraw({
    ratingA: 1200, ratingB: 1000, matchesPlayedA: 10, matchesPlayedB: 10,
  });
  assert.deepEqual(result, { deltaA: -8, deltaB: 8 });
});

test('abandoning multiplies the loss but the opponent still gets the normal win', () => {
  assert.deepEqual(rankedAbandon({
    winnerRating: 1000, loserRating: 1000, winnerMatchesPlayed: 10, loserMatchesPlayed: 10,
  }), { winnerDelta: 16, loserDelta: -24 });
  assert.deepEqual(rankedAbandon({
    winnerRating: 1000, loserRating: 1000, winnerMatchesPlayed: 0, loserMatchesPlayed: 0,
  }), { winnerDelta: 32, loserDelta: -48 });
  assert.equal(doubleAbandonPenalty(), -RATING_POLICY.DOUBLE_ABANDON_LOSS);
});

test('season windows follow UTC quarters and parse back from the id', () => {
  const autumn = seasonWindow(new Date('2026-12-08T10:00:00Z'));
  assert.equal(autumn.id, '2026-Q4');
  assert.equal(autumn.name, 'Season 2026 Q4');
  assert.equal(autumn.startsAt.toISOString(), '2026-10-01T00:00:00.000Z');
  assert.equal(autumn.endsAt.toISOString(), '2027-01-01T00:00:00.000Z');
  assert.equal(seasonWindow(new Date('2026-01-15T00:00:00Z')).id, '2026-Q1');
  assert.equal(seasonWindow(new Date('2026-04-01T00:00:00Z')).id, '2026-Q2');
  assert.equal(seasonWindowFromId('2026-Q3').name, 'Season 2026 Q3');
  assert.equal(seasonWindowFromId('2026-Q5'), null);
  assert.equal(seasonWindowFromId('nonsense'), null);
});
