import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MATCHMAKING_CONFIG, ratingTolerance, selectOpponent } from '../src/battle/matchmaking.js';

const cfg = DEFAULT_MATCHMAKING_CONFIG;

test('ratingTolerance starts at the base window and widens with waiting', () => {
  assert.equal(ratingTolerance(0, cfg), cfg.baseTolerance);
  assert.equal(ratingTolerance(cfg.expandEveryMs - 1, cfg), cfg.baseTolerance);
  assert.equal(ratingTolerance(cfg.expandEveryMs, cfg), cfg.baseTolerance + cfg.expandBy);
  assert.equal(ratingTolerance(3 * cfg.expandEveryMs, cfg), cfg.baseTolerance + 3 * cfg.expandBy);
});

test('ratingTolerance never exceeds maxTolerance', () => {
  assert.equal(ratingTolerance(10 * 60_000, cfg), cfg.maxTolerance);
});

test('selectOpponent ignores opponents outside the rating window', () => {
  const now = Date.now();
  const candidates = [{ id: 'a', userId: 'u-a', rating: 1500, joinedAt: new Date(now) }];
  // Joining player at 1000 vs a fresh 1500 ticket: gap 500 > base window 100.
  assert.equal(selectOpponent(candidates, { rating: 1000, now, cfg }), null);
});

test('selectOpponent admits a distant opponent once its window has widened', () => {
  const now = Date.now();
  // Waited 50s -> tolerance 100 + 5*100 = 600, so a 500 gap now qualifies.
  const candidates = [{ id: 'a', userId: 'u-a', rating: 1500, joinedAt: new Date(now - 50_000) }];
  const picked = selectOpponent(candidates, { rating: 1000, now, cfg });
  assert.equal(picked?.userId, 'u-a');
});

test('selectOpponent prefers the closest rating among eligible opponents', () => {
  const now = Date.now();
  const candidates = [
    { id: 'far', userId: 'u-far', rating: 1080, joinedAt: new Date(now) },
    { id: 'near', userId: 'u-near', rating: 1030, joinedAt: new Date(now) },
  ];
  const picked = selectOpponent(candidates, { rating: 1000, now, cfg });
  assert.equal(picked?.userId, 'u-near');
});
