import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MATCHMAKING_CONFIG, normalizePreferences, ratingTolerance, resolveMatch, selectOpponent,
} from '../src/battle/matchmaking.js';

const cfg = DEFAULT_MATCHMAKING_CONFIG;
const anyPrefs = { language: 'python', difficulty: null, topicSlug: null };
const ticket = (over = {}) => ({ id: 'x', userId: 'u', rating: 1000, language: 'python',
  difficulty: null, topicSlug: null, joinedAt: new Date(), ...over });

test('ratingTolerance starts at the base window and widens with waiting', () => {
  assert.equal(ratingTolerance(0, cfg), cfg.baseTolerance);
  assert.equal(ratingTolerance(cfg.expandEveryMs - 1, cfg), cfg.baseTolerance);
  assert.equal(ratingTolerance(cfg.expandEveryMs, cfg), cfg.baseTolerance + cfg.expandBy);
  assert.equal(ratingTolerance(3 * cfg.expandEveryMs, cfg), cfg.baseTolerance + 3 * cfg.expandBy);
});

test('ratingTolerance never exceeds maxTolerance', () => {
  assert.equal(ratingTolerance(10 * 60_000, cfg), cfg.maxTolerance);
});

test('normalizePreferences defaults to python and "any", and upcases difficulty', () => {
  assert.deepEqual(normalizePreferences(), { language: 'python', difficulty: null, topicSlug: null });
  assert.deepEqual(normalizePreferences({ difficulty: 'easy', topicSlug: ' loops ' }),
    { language: 'python', difficulty: 'EASY', topicSlug: 'loops' });
});

test('normalizePreferences rejects unknown language and difficulty', () => {
  assert.throws(() => normalizePreferences({ language: 'rust' }), e => e.code === 'UNSUPPORTED_LANGUAGE');
  assert.throws(() => normalizePreferences({ difficulty: 'IMPOSSIBLE' }), e => e.code === 'INVALID_DIFFICULTY');
});

test('resolveMatch treats null as "any" and agrees on a concrete value', () => {
  assert.deepEqual(resolveMatch(anyPrefs, { language: 'python', difficulty: 'HARD', topicSlug: null }),
    { language: 'python', difficulty: 'HARD', topicSlug: null });
  assert.deepEqual(
    resolveMatch({ language: 'python', difficulty: 'EASY', topicSlug: 'loops' },
      { language: 'python', difficulty: null, topicSlug: 'loops' }),
    { language: 'python', difficulty: 'EASY', topicSlug: 'loops' });
});

test('resolveMatch rejects conflicting difficulty or topic', () => {
  assert.equal(resolveMatch({ language: 'python', difficulty: 'EASY', topicSlug: null },
    { language: 'python', difficulty: 'HARD', topicSlug: null }), null);
  assert.equal(resolveMatch({ language: 'python', difficulty: null, topicSlug: 'loops' },
    { language: 'python', difficulty: null, topicSlug: 'strings' }), null);
});

test('selectOpponent ignores opponents outside the rating window', () => {
  const now = Date.now();
  const candidates = [ticket({ userId: 'u-a', rating: 1500, joinedAt: new Date(now) })];
  assert.equal(selectOpponent(candidates, { rating: 1000, now, preferences: anyPrefs, cfg }), null);
});

test('selectOpponent admits a distant opponent once its window has widened', () => {
  const now = Date.now();
  const candidates = [ticket({ userId: 'u-a', rating: 1500, joinedAt: new Date(now - 50_000) })];
  const picked = selectOpponent(candidates, { rating: 1000, now, preferences: anyPrefs, cfg });
  assert.equal(picked?.ticket.userId, 'u-a');
});

test('selectOpponent prefers the closest rating among eligible opponents', () => {
  const now = Date.now();
  const candidates = [
    ticket({ userId: 'u-far', rating: 1080, joinedAt: new Date(now) }),
    ticket({ userId: 'u-near', rating: 1030, joinedAt: new Date(now) }),
  ];
  const picked = selectOpponent(candidates, { rating: 1000, now, preferences: anyPrefs, cfg });
  assert.equal(picked?.ticket.userId, 'u-near');
});

test('selectOpponent skips preference-incompatible opponents and returns the agreed constraints', () => {
  const now = Date.now();
  const candidates = [
    ticket({ userId: 'u-hard', rating: 1005, difficulty: 'HARD', joinedAt: new Date(now) }),
    ticket({ userId: 'u-easy', rating: 1010, difficulty: 'EASY', joinedAt: new Date(now) }),
  ];
  const picked = selectOpponent(candidates,
    { rating: 1000, now, preferences: { language: 'python', difficulty: 'EASY', topicSlug: null }, cfg });
  assert.equal(picked?.ticket.userId, 'u-easy');
  assert.equal(picked?.resolved.difficulty, 'EASY');
});
