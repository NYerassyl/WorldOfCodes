import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, createFriendlyInvite, joinFriendlyInvite } from '../src/battle/service.js';

function problemMocks() {
  return {
    problem: {
      findMany: async () => [{ id: 'problem-1' }],
      findFirst: async () => ({
        id: 'problem-1', language: 'python', functionName: 'solve',
        testCases: [{ argsJson: '[]', expectedJson: '0' }]
      })
    }
  };
}

test('ranked match starts ACTIVE and initializes both ratings in one transaction', async () => {
  const calls = { ratings: [], match: null, isolation: null };
  const prisma = {
    ...problemMocks(),
    $transaction: async (callback, options) => {
      calls.isolation = options?.isolationLevel;
      return callback({
        $queryRaw: async (_strings, id) => [{ id: id ?? 'row-lock' }],
        matchQueueTicket: { findUnique: async () => null },
        matchReservation: {
          findMany: async () => [], findFirst: async () => null,
          createMany: async args => { calls.reservations = args.data; return { count: args.data.length }; }
        },
        matchPlayer: { findFirst: async () => null },
        friendBattle: { deleteMany: async () => ({count:0}) },
        rating: { upsert: async args => { calls.ratings.push(args.where.userId); return { userId: args.where.userId, points: 1000 }; } },
        match: { create: async args => { calls.match = args.data; return { id: 'ranked-1', ...args.data }; } }
      });
    }
  };

  await createMatch(prisma, { userIds: ['user-a', 'user-b'], problemId: 'problem-1' });
  assert.deepEqual(calls.ratings.sort(), ['user-a', 'user-b']);
  assert.equal(calls.match.type, 'RANKED');
  assert.equal(calls.match.status, 'ACTIVE');
  assert.ok(calls.match.startedAt instanceof Date);
  assert.equal(calls.isolation, 'Serializable');
  assert.deepEqual(calls.match.players.create.map(p => p.seat), [0, 1]);
  assert.deepEqual(calls.match.players.create.map(p => p.ratingBefore), [1000, 1000]);
  assert.deepEqual(calls.reservations.map(r=>r.userId).sort(), ['user-a','user-b']);
});

test('ranked match rejects duplicate players and non-ranked types', async () => {
  const prisma = problemMocks();
  await assert.rejects(
    createMatch(prisma, { userIds: ['same', 'same'], problemId: 'problem-1' }),
    error => error.code === 'INVALID_PLAYERS'
  );
  await assert.rejects(
    createMatch(prisma, { userIds: ['a', 'b'], type: 'FRIENDLY', problemId: 'problem-1' }),
    error => error.code === 'INVALID_MATCH_TYPE'
  );
});

test('friendly invite creates a PENDING one-player match', async () => {
  const calls = { match: null, invite: null, isolation: null };
  const prisma = {
    ...problemMocks(),
    $transaction: async (callback, options) => {
      calls.isolation = options?.isolationLevel;
      return callback({
        $queryRaw: async (_strings, id) => [{ id: id ?? 'row-lock' }],
        matchQueueTicket: { findUnique: async () => null },
        matchReservation: {
          findMany: async () => [], findFirst: async () => null,
          create: async args => { calls.reservation = args.data; return args.data; }
        },
        matchPlayer: { findFirst: async () => null },
        friendBattle: { create: async args => { calls.invite = args.data; return args.data; }, deleteMany: async()=>({count:0}) },
        match: { create: async args => { calls.match = args.data; return { id: 'friendly-1' }; } }
      });
    }
  };

  const result = await createFriendlyInvite(prisma, 'creator');
  await assert.rejects(createFriendlyInvite(prisma, 'creator', { language: 'sql' }), error => error.code === 'UNSUPPORTED_LANGUAGE');
  assert.equal(calls.match.type, 'FRIENDLY');
  assert.equal(calls.match.status, 'PENDING');
  assert.equal(calls.match.startedAt, null);
  assert.equal(calls.match.players.create.length, 1);
  assert.equal(calls.match.players.create[0].userId, 'creator');
  assert.equal(calls.match.players.create[0].seat, 0);
  assert.ok(calls.match.players.create[0].lastActiveAt instanceof Date);
  assert.equal(calls.invite.matchId, result.matchId);
  assert.equal(calls.reservation.matchId, result.matchId);
  assert.equal(calls.reservation.expiresAt.getTime(), calls.invite.expiresAt.getTime());
  assert.equal(calls.isolation, 'Serializable');
  assert.equal(result.expiresInSeconds, 1800);
});

test('joining a friendly invite opens a PENDING ready lobby for seat 1', async () => {
  const calls = { player: null, matchUpdate: null, deletedInvite: null, isolation: null };
  const invite = {
    id: 'invite-1', inviteCode: 'ABC123', matchId: 'friendly-1', createdById: 'creator',
    expiresAt: new Date(Date.now() + 60_000),
    match: { type: 'FRIENDLY', status: 'PENDING', players: [{ userId: 'creator', seat: 0 }] }
  };
  const prisma = {
    $transaction: async (callback, options) => {
      calls.isolation = options?.isolationLevel;
      return callback({
        $queryRaw: async (_strings, id) => [{ id: id ?? 'row-lock' }],
        matchQueueTicket: { findUnique: async () => null },
        matchReservation: {
          findMany: async()=>[], findUnique: async()=>null, findFirst: async()=>null,
          create: async args=>{calls.guestReservation=args.data;return args.data;},
          updateMany: async args=>{calls.reservationUpdate=args;return {count:2};},
          deleteMany: async()=>({count:0})
        },
        friendBattle: {
          findUnique: async () => invite,
          delete: async args => { calls.deletedInvite = args.where.id; },
          deleteMany: async()=>({count:0})
        },
        matchPlayer: {
          findFirst: async()=>null,
          create: async args => { calls.player = args.data; },
          updateMany: async args => { calls.activity = args; return { count: 2 }; }
        },
        match: {
          updateMany: async args => { calls.matchUpdate = args; return { count: 1 }; },
          findUnique: async () => ({ id: 'friendly-1', status: 'PENDING', type: 'FRIENDLY', players: [] })
        }
      });
    }
  };

  const match = await joinFriendlyInvite(prisma, 'guest', 'abc123');
  assert.equal(calls.player.matchId, 'friendly-1');
  assert.equal(calls.player.userId, 'guest');
  assert.equal(calls.player.seat, 1);
  assert.ok(calls.player.lastActiveAt instanceof Date);
  assert.deepEqual(calls.matchUpdate.where, { id: 'friendly-1', type: 'FRIENDLY', status: 'PENDING', lobbyDeadline: null });
  assert.ok(calls.matchUpdate.data.lobbyDeadline instanceof Date);
  assert.equal('status' in calls.matchUpdate.data, false, 'joining does not start the match');
  assert.equal('startedAt' in calls.matchUpdate.data, false, 'the timer waits for both ready presses');
  assert.equal(calls.deletedInvite, 'invite-1');
  assert.deepEqual(calls.guestReservation,{userId:'guest',matchId:'friendly-1',kind:'FRIENDLY'});
  assert.deepEqual(calls.reservationUpdate.data.expiresAt, calls.matchUpdate.data.lobbyDeadline);
  assert.equal(calls.isolation, 'Serializable');
  assert.equal(match.status, 'PENDING');
  assert.equal(match.problemId, undefined, 'the lobby never exposes the problem id');
});

test('friendly invite cannot be joined by its creator or after expiry', async () => {
  const baseInvite = {
    id: 'invite-1', matchId: 'friendly-1', createdById: 'creator',
    expiresAt: new Date(Date.now() + 60_000),
    match: { type: 'FRIENDLY', status: 'PENDING', players: [{ userId: 'creator', seat: 0 }] }
  };
  const makePrisma = invite => ({
    $transaction: callback => callback({
      $queryRaw: async (_strings, id) => [{ id: id ?? 'row-lock' }],
      matchQueueTicket: { findUnique: async()=>null },
      matchReservation: { deleteMany: async()=>({count:1}), findMany:async()=>[] },
      friendBattle: { findUnique: async () => invite, delete: async () => ({}), deleteMany:async()=>({count:1}) },
      matchPlayer: { findFirst:async()=>null, create: async () => assert.fail('must not add player') },
      match: { updateMany: async args => {
        assert.equal(args.where.status, 'PENDING');
        assert.equal(args.data.status, 'EXPIRED');
        return { count: 1 };
      } }
    })
  });

  await assert.rejects(
    joinFriendlyInvite(makePrisma(baseInvite), 'creator', 'invite-code'),
    error => error.code === 'CANNOT_JOIN_OWN_INVITE'
  );
  await assert.rejects(
    joinFriendlyInvite(makePrisma({ ...baseInvite, expiresAt: new Date(Date.now() - 1) }), 'guest', 'invite-code'),
    error => error.code === 'INVITE_NOT_FOUND'
  );
});
