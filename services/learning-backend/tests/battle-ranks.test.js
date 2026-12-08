import test from 'node:test';
import assert from 'node:assert/strict';
import { RANKS, rankForPoints, leagueForPoints } from '../src/battle/ranks.js';

test('seven league thresholds cover the requested ladder contiguously', () => {
  assert.deepEqual(RANKS.map(rank => rank.name), [
    'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Master', 'Grandmaster',
  ]);
  for (let index = 1; index < RANKS.length; index++) {
    assert.equal(RANKS[index].min, RANKS[index - 1].max + 1, RANKS[index].name);
  }
  const cases = [
    [0, 'Bronze'], [1000, 'Bronze'], [1099, 'Bronze'],
    [1100, 'Silver'], [1249, 'Silver'], [1250, 'Gold'], [1399, 'Gold'],
    [1400, 'Platinum'], [1549, 'Platinum'], [1550, 'Diamond'], [1699, 'Diamond'],
    [1700, 'Master'], [1849, 'Master'], [1850, 'Grandmaster'], [4000, 'Grandmaster'],
  ];
  for (const [points, name] of cases) assert.equal(rankForPoints(points).name, name, String(points));
});

test('league lookup is also exported under the new name', () => {
  assert.equal(leagueForPoints, rankForPoints);
  assert.equal(leagueForPoints(1000).name, 'Bronze');
});

test('league lookup rejects unusable point values and floors negatives', () => {
  assert.throws(() => rankForPoints(Number.NaN), TypeError);
  assert.throws(() => rankForPoints(Infinity), TypeError);
  assert.equal(rankForPoints(-50).name, 'Bronze');
});
