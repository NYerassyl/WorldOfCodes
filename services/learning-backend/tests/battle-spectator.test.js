import test from 'node:test';
import assert from 'node:assert/strict';
import { createBattleRouter } from '../src/battle/router.js';
import { getSpectatorMatch, listSpectatableMatches } from '../src/battle/spectator.js';
import { submitBattleSolution } from '../src/battle/service.js';

const match = status => ({ id: 'match-1', status, winnerId: null, players: [{ userId: 'a' }, { userId: 'b' }] });

function fakePrisma(found, rows = []) {
  const seen = {};
  return {
    seen,
    match: {
      findFirst: async args => { seen.matchWhere = args.where; return found; },
      findMany: async args => { seen.listWhere = args.where; return found ? [found] : []; }
    },
    battleSubmission: {
      findMany: async args => { seen.submissionArgs = args; return rows.map(row => ({ ...row, ...(args.select.sourceCode ? {} : { sourceCode: undefined }) })); }
    }
  };
}

test('only ranked active or completed matches are spectatable', async () => {
  const prisma = fakePrisma(match('ACTIVE'));
  await listSpectatableMatches(prisma);
  assert.deepEqual(prisma.seen.listWhere, { type: 'RANKED', status: { in: ['ACTIVE', 'COMPLETED'] } });
  await getSpectatorMatch(prisma, 'match-1');
  assert.deepEqual(prisma.seen.matchWhere, { id: 'match-1', type: 'RANKED', status: { in: ['ACTIVE', 'COMPLETED'] } });
});

test('a private, pending or missing match returns the same 404', async () => {
  await assert.rejects(getSpectatorMatch(fakePrisma(null), 'friendly-1'),
    error => error.status === 404 && error.code === 'SPECTATE_NOT_AVAILABLE');
  await assert.rejects(getSpectatorMatch(fakePrisma(match('ACTIVE')), ''),
    error => error.code === 'SPECTATE_NOT_AVAILABLE');
});

test('code stays hidden during an active match and verdicts are visible', async () => {
  const rows = [{ id: 's1', userId: 'a', verdict: 'WRONG_ANSWER', passedCases: 1, totalCases: 3, sourceCode: 'secret' }];
  const prisma = fakePrisma(match('ACTIVE'), rows);
  const result = await getSpectatorMatch(prisma, 'match-1');
  assert.equal(result.codeVisible, false);
  assert.equal(prisma.seen.submissionArgs.select.sourceCode, false);
  assert.deepEqual(prisma.seen.submissionArgs.where, { matchId: 'match-1', judgedAt: { not: null } });
  assert.equal(result.submissions[0].verdict, 'WRONG_ANSWER');
  assert.equal(result.submissions[0].sourceCode, undefined);
  assert.ok(!JSON.stringify(result).includes('secret'));
});

test('code is revealed once the match is completed', async () => {
  const rows = [{ id: 's1', userId: 'a', verdict: 'ACCEPTED', sourceCode: 'def solve(): return 1' }];
  const result = await getSpectatorMatch(fakePrisma(match('COMPLETED'), rows), 'match-1');
  assert.equal(result.codeVisible, true);
  assert.equal(result.submissions[0].sourceCode, 'def solve(): return 1');
});

test('spectator routes are read-only and a spectator cannot submit', async () => {
  const router = createBattleRouter({}, (_req, _res, next) => next());
  const spectate = router.stack.filter(layer => layer.route?.path.startsWith('/battle/spectate'));
  assert.equal(spectate.length, 2);
  assert.ok(spectate.every(layer => Object.keys(layer.route.methods).join() === 'get'));
  const prisma = { match: { findFirst: async ({ where }) => (where.players.some.userId === 'spectator' ? null : match('ACTIVE')) } };
  await assert.rejects(
    submitBattleSolution(prisma, { matchId: 'match-1', userId: 'spectator', sourceCode: 'x', judge: async () => { throw new Error('judge must not run'); } }),
    error => error.code === 'ACTIVE_MATCH_NOT_FOUND'
  );
});
