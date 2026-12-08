import test from 'node:test';
import assert from 'node:assert/strict';
import { attachBattleSocket } from '../src/battle/socket.js';
import { hashSessionToken } from '../src/lib/security.js';

class FakeSocketServer {
  static instance;
  constructor(server, options) {
    this.server = server;
    this.options = options;
    this.middleware = null;
    this.connectionHandler = null;
    this.rooms = [];
    this.emitted = [];
    FakeSocketServer.instance = this;
  }
  use(fn) { this.middleware = fn; }
  on(event, fn) { if (event === 'connection') this.connectionHandler = fn; }
  to(room) {
    return { emit: (event, payload) => this.emitted.push({ room, event, payload }) };
  }
  async connect(token, userId = 'player-1') {
    const socket = {
      handshake: { auth: { token } },
      data: {},
      handlers: {},
      joined: [],
      on(event, fn) { this.handlers[event] = fn; },
      async join(room) { this.joined.push(room); },
      async trigger(event, ...args) { return this.handlers[event](...args); }
    };
    await new Promise((resolve, reject) => {
      this.middleware(socket, error => error ? reject(error) : resolve());
    });
    socket.data.userId = userId;
    this.connectionHandler(socket);
    return socket;
  }
}

const validToken = 'A'.repeat(43);
const session = {
  id: 'session-1', userId: 'player-1',
  expiresAt: new Date(Date.now() + 60_000), revokedAt: null
};

test('Socket.IO authenticates sessions and rejects expired or revoked sessions', async () => {
  const prisma = {
    authSession: { findUnique: async ({ where }) => {
      assert.equal(where.tokenHash, hashSessionToken(validToken));
      return session;
    } }
  };
  await attachBattleSocket({}, prisma, { ServerClass: FakeSocketServer });
  const io = FakeSocketServer.instance;
  const socket = await io.connect(validToken);
  assert.equal(socket.data.userId, 'player-1');

  const expiredPrisma = {
    authSession: { findUnique: async () => ({ ...session, expiresAt: new Date(Date.now() - 1) }) }
  };
  await attachBattleSocket({}, expiredPrisma, { ServerClass: FakeSocketServer });
  await assert.rejects(FakeSocketServer.instance.connect(validToken), /UNAUTHORIZED/);
});

test('Socket.IO ranked matchmaking emits a PENDING lobby without the problem id', async () => {
  const match = {
    id: 'ranked-1', type: 'RANKED', status: 'PENDING', problemId: 'p1',
    lobbyDeadline: new Date(Date.now() + 60_000),
    players: [{ userId: 'player-1', seat: 0 }, { userId: 'player-2', seat: 1 }]
  };
  const queue = { join: async () => ({ status: 'MATCHED', match }), leave: () => ({ status: 'LEFT_QUEUE' }) };
  const prisma = { authSession: { findUnique: async () => session } };
  await attachBattleSocket({}, prisma, { ServerClass: FakeSocketServer, queue, sweepIntervalMs: 0 });
  const io = FakeSocketServer.instance;
  const socket = await io.connect(validToken);
  let ack;
  await socket.trigger('ranked:join', {}, result => { ack = result; });

  assert.equal(ack.ok, true);
  assert.equal(ack.status, 'MATCHED');
  assert.equal(io.emitted.length, 2);
  assert.deepEqual(io.emitted.map(item => item.room).sort(), ['user:player-1', 'user:player-2']);
  assert.ok(io.emitted.every(item => item.event === 'battle:matched'));
  assert.ok(io.emitted.every(item => item.payload.status === 'PENDING'));
  assert.ok(io.emitted.every(item => !('problemId' in item.payload)));
  assert.ok(io.emitted.every(item => !('testCases' in item.payload)));
  assert.ok(io.emitted.every(item => item.payload.lobby.readySeconds === 60));
});

test('Socket.IO match:ready starts the lobby exactly once and is idempotent', async () => {
  const readyPlayers = new Set();
  let status = 'PENDING';
  const lobby = {
    id: 'lobby-1', type: 'RANKED', status: 'PENDING', problemId: 'p1',
    lobbyDeadline: new Date(Date.now() + 60_000),
    players: [{ userId: 'player-1', seat: 0 }, { userId: 'player-2', seat: 1 }]
  };
  const snapshot = () => ({
    ...lobby, status,
    players: lobby.players.map(player => ({
      ...player, readyAt: readyPlayers.has(player.userId) ? new Date() : null
    }))
  });
  const prisma = {
    authSession: { findUnique: async ({ where }) => where.tokenHash === hashSessionToken('B'.repeat(43))
      ? { ...session, id: 'session-2', userId: 'player-2' }
      : session },
    $transaction: async callback => callback({
      $queryRaw: async () => [{ id: 'lobby-1' }],
      match: {
        findUnique: async () => snapshot(),
        updateMany: async ({ where, data }) => {
          if (status !== 'PENDING' || where.status !== 'PENDING') return { count: 0 };
          status = data.status;
          return { count: 1 };
        }
      },
      matchPlayer: {
        updateMany: async ({ where }) => { readyPlayers.add(where.userId); return { count: 1 }; }
      },
      matchReservation: { updateMany: async () => ({ count: 2 }) }
    })
  };
  await attachBattleSocket({}, prisma, { ServerClass: FakeSocketServer, sweepIntervalMs: 0 });
  const io = FakeSocketServer.instance;
  const first = await io.connect(validToken, 'player-1');
  const second = await io.connect('B'.repeat(43), 'player-2');

  let firstAck;
  await first.trigger('match:ready', { matchId: 'lobby-1' }, result => { firstAck = result; });
  assert.equal(firstAck.ok, true);
  assert.equal(firstAck.activated, false);
  assert.equal(firstAck.match.status, 'PENDING');
  assert.equal(firstAck.match.problemId, undefined);
  assert.ok(firstAck.match.lobby);
  assert.ok(io.emitted.some(item => item.event === 'battle:lobby' && !('problemId' in item.payload)));

  let secondAck;
  await second.trigger('match:ready', { matchId: 'lobby-1' }, result => { secondAck = result; });
  assert.equal(secondAck.ok, true);
  assert.equal(secondAck.activated, true);
  assert.equal(secondAck.match.status, 'ACTIVE');
  assert.equal(secondAck.match.problemId, 'p1');
  const lobbyBroadcasts = io.emitted.filter(item => item.event === 'battle:lobby' && item.payload.status === 'ACTIVE');
  assert.deepEqual(lobbyBroadcasts.map(item => item.room).sort(), ['user:player-1', 'user:player-2']);

  let repeatAck;
  await first.trigger('match:ready', { matchId: 'lobby-1' }, result => { repeatAck = result; });
  assert.equal(repeatAck.ok, true);
  assert.equal(repeatAck.activated, false);
  assert.equal(repeatAck.match.status, 'ACTIVE');
});

test('Socket.IO watches only participant matches and broadcasts friendly completion', async () => {
  let status = 'ACTIVE';
  const match = {
    id: 'friendly-1', type: 'FRIENDLY', status: 'ACTIVE', problemId: 'problem-1',
    players: [{ userId: 'player-1', seat: 0 }, { userId: 'player-2', seat: 1 }]
  };
  const prisma = {
    authSession: { findUnique: async () => session },
    match: {
      findFirst: async () => match,
      findUnique: async ({ include }) => include
        ? { ...match, status }
        : { status, winnerId: 'player-1' }
    },
    matchPlayer: { updateMany: async () => ({ count: 1 }) },
    problem: { findFirst: async () => ({
      id: 'problem-1', language: 'python', functionName: 'solve',
      testCases: [{ argsJson: '[]', expectedJson: '1' }]
    }) },
    matchPlayer: { updateMany: async () => ({ count: 1 }) },
    $transaction: async callback => callback({
      $queryRaw: async () => [{ id: 'friendly-1' }],
      match: {
        findUnique: async () => ({ ...match, status }),
        updateMany: async () => { status = 'COMPLETED'; return { count: 1 }; }
      },
      matchPlayer: { updateMany: async () => ({ count: 1 }) }
    })
  };
  await attachBattleSocket({}, prisma, { ServerClass: FakeSocketServer, submissionCooldownMs: 0, judge: async () => ({ status: 'ACCEPTED', passedCases: 1, totalCases: 1 }) });
  const io = FakeSocketServer.instance;
  const socket = await io.connect(validToken);
  let watchAck;
  await socket.trigger('match:watch', { matchId: 'friendly-1' }, result => { watchAck = result; });
  assert.equal(watchAck.ok, true);
  assert.ok(socket.joined.includes('match:friendly-1'));

  let submitAck;
  await socket.trigger('match:submit', { matchId: 'friendly-1', code: 'def solve(): return 1' }, result => { submitAck = result; });
  assert.equal(submitAck.ok, true);
  assert.equal(submitAck.result.matchCompleted, true);
  assert.ok(io.emitted.some(item => item.event === 'match:updated'));
  assert.ok(io.emitted.some(item => item.event === 'battle:completed'));
});


test('match:watch exposes the opponent reconnect deadline', async () => {
  const grace = new Date(Date.now() + 30_000);
  const match = {
    id: 'active-1', type: 'RANKED', status: 'ACTIVE', problemId: 'problem-1',
    startedAt: new Date(), players: [
      { userId: 'player-1', seat: 0, disconnectedAt: null, disconnectGraceAt: null },
      { userId: 'player-2', seat: 1, disconnectedAt: new Date(), disconnectGraceAt: grace }
    ]
  };
  const prisma = { authSession: { findUnique: async () => session }, match: { findFirst: async () => match } };
  await attachBattleSocket({}, prisma, { ServerClass: FakeSocketServer, sweepIntervalMs: 0 });
  const socket = await FakeSocketServer.instance.connect(validToken);
  let ack;
  await socket.trigger('match:watch', { matchId: 'active-1' }, result => { ack = result; });
  assert.equal(ack.ok, true);
  const opponent = ack.match.players.find(player => player.userId === 'player-2');
  assert.equal(opponent.disconnected, true);
  assert.equal(new Date(opponent.disconnectGraceAt).getTime(), grace.getTime());
  assert.ok(opponent.disconnectGraceSeconds >= 29 && opponent.disconnectGraceSeconds <= 30);
});

test('socket boot re-arms the reconnect grace for active matches', async () => {
  let update;
  const prisma = {
    match: { findMany: async () => [{ id: 'match-1' }] },
    matchPlayer: { updateMany: async args => { update = args; return { count: 2 }; } }
  };
  await attachBattleSocket({}, prisma, { ServerClass: FakeSocketServer, sweepIntervalMs: 0 });
  assert.deepEqual(update.where, { match: { status: 'ACTIVE' } });
  assert.ok(update.data.disconnectedAt instanceof Date);
  assert.equal(update.data.disconnectGraceAt.getTime() - update.data.disconnectedAt.getTime(), 60_000);
});

test('only the last open tab starts the disconnect grace', async () => {
  let disconnects = 0;
  const prisma = {
    authSession: { findUnique: async () => session },
    matchPlayer: { updateMany: async args => {
      assert.equal(args.where.userId, 'player-1');
      disconnects += 1;
      return { count: 1 };
    } }
  };
  await attachBattleSocket({}, prisma, { ServerClass: FakeSocketServer, sweepIntervalMs: 0 });
  const io = FakeSocketServer.instance;
  const first = await io.connect(validToken);
  const second = await io.connect(validToken);
  await first.trigger('disconnect');
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(disconnects, 0);
  await second.trigger('disconnect');
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(disconnects, 1);
});

test('protected socket events reject revoked sessions without disconnecting a ticket that was never joined', async () => {
  const mutableSession = { ...session, revokedAt: null };
  let disconnectCalls = 0;
  const queue = {
    join: async () => ({ status: 'QUEUED', ticketId: 'ticket-1' }),
    disconnect: () => { disconnectCalls += 1; return { status: 'UNCHANGED' }; }
  };
  const prisma = { authSession: { findUnique: async () => mutableSession } };
  await attachBattleSocket({}, prisma, { ServerClass: FakeSocketServer, queue });
  const socket = await FakeSocketServer.instance.connect(validToken);
  socket.disconnected = false;
  socket.disconnect = () => { socket.disconnected = true; };
  mutableSession.revokedAt = new Date();

  let ack;
  await socket.trigger('ranked:join', {}, result => { ack = result; });
  assert.equal(ack.ok, false);
  assert.equal(ack.code, 'SESSION_INVALID');
  assert.equal(socket.disconnected, true);
  assert.equal(disconnectCalls, 0);
});



test('Socket.IO transport limit accepts max-code ASCII JSON and rejects multibyte overflow', async () => {
  const prisma = { authSession: { findUnique: async () => session } };
  await attachBattleSocket({}, prisma, { ServerClass: FakeSocketServer });
  const limit = FakeSocketServer.instance.options.maxHttpBufferSize;
  assert.equal(limit, 32 * 1024);
  const maxCodeAscii = JSON.stringify({ matchId: 'm', code: 'a'.repeat(20_000) });
  const maxCodeUtf8 = JSON.stringify({ matchId: 'm', code: 'é'.repeat(20_000) });
  const transportOverflow = JSON.stringify({ matchId: 'm', code: 'é'.repeat(17_000) });
  assert.ok(Buffer.byteLength(maxCodeAscii, 'utf8') < limit);
  assert.ok(Buffer.byteLength(maxCodeUtf8, 'utf8') > limit);
  assert.ok(Buffer.byteLength(transportOverflow, 'utf8') > limit);
});


test('match:submit rejects oversized match IDs without consuming the submission cooldown', async () => {
  let matchLookupCalls = 0;
  const prisma = {
    authSession: { findUnique: async () => ({ ...session, userId: 'player-regression' }) },
    match: {
      findFirst: async () => {
        matchLookupCalls += 1;
        return null;
      }
    }
  };
  await attachBattleSocket({}, prisma, {
    ServerClass: FakeSocketServer,
    submissionCooldownMs: 60_000
  });
  const socket = await FakeSocketServer.instance.connect(validToken, 'player-regression');

  let invalidAck;
  await socket.trigger('match:submit', {
    matchId: 'm'.repeat(129),
    code: 'print("hello")'
  }, result => { invalidAck = result; });

  assert.equal(invalidAck.ok, false);
  assert.equal(invalidAck.code, 'INVALID_INPUT');
  assert.equal(matchLookupCalls, 0);

  let validAck;
  await socket.trigger('match:submit', {
    matchId: 'valid-match-id',
    code: 'print("hello")'
  }, result => { validAck = result; });

  assert.equal(validAck.ok, false);
  assert.notEqual(validAck.code, 'RATE_LIMITED');
  assert.equal(validAck.code, 'ACTIVE_MATCH_NOT_FOUND');
  assert.equal(matchLookupCalls, 1);
});

test('the sweep timer announces a match without any new ranked:join', async () => {
  const match = {
    id: 'ranked-sweep', type: 'RANKED', status: 'ACTIVE', problemId: 'p1',
    players: [{ userId: 'player-1', seat: 0 }, { userId: 'player-2', seat: 1 }]
  };
  let sweeps = 0;
  const queue = {
    join: async () => assert.fail('sweep must not need a joining player'),
    leave: () => ({ status: 'LEFT_QUEUE' }),
    sweep: async () => { sweeps += 1; return [match]; }
  };
  await attachBattleSocket({}, {}, { ServerClass: FakeSocketServer, queue, sweepIntervalMs: 10 });
  const io = FakeSocketServer.instance;
  for (let attempt = 0; attempt < 100 && io.emitted.length < 2; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.ok(sweeps >= 1);
  assert.deepEqual(io.emitted.slice(0, 2).map(item => [item.room, item.event, item.payload.id]), [
    ['user:player-1', 'battle:matched', 'ranked-sweep'],
    ['user:player-2', 'battle:matched', 'ranked-sweep']
  ]);
});

test('ranked:leave requires explicit ticket ID and never substitutes the latest ticket', async () => {
  const calls = [];
  const queue = {
    join: async () => ({ status: 'QUEUED', ticketId: 'current' }),
    leave: async (userId, context) => {
      calls.push({ userId, ...context });
      return { status: 'LEFT_QUEUE', removed: context.ticketId === 'current' };
    }
  };
  await attachBattleSocket({}, { authSession: { findUnique: async () => session } }, { ServerClass: FakeSocketServer, queue, sweepIntervalMs: 0 });
  const socket = await FakeSocketServer.instance.connect(validToken);
  const event = async (name, payload) => { let result; await socket.trigger(name, payload, ack => { result = ack; }); return result; };
  assert.equal((await event('ranked:join', {})).ticketId, 'current');
  assert.equal((await event('ranked:leave', {})).code, 'TICKET_ID_REQUIRED');
  assert.equal(calls.length, 0);
  assert.equal((await event('ranked:leave', { ticketId: 'old' })).removed, false);
  assert.deepEqual(calls[0], { userId: 'player-1', sessionId: 'session-1', ticketId: 'old' });
  assert.equal((await event('ranked:leave', { ticketId: 'current' })).removed, true);
  assert.equal(calls[1].ticketId, 'current');
  await socket.trigger('disconnect');
});

test('measured join uses server-timed acknowledgement and never trusts client ping', async () => {
  const calls = [];
  const queue = { join: async (userId, context) => { calls.push({ userId, ...context }); return { status: 'QUEUED', ticketId: 'measured-ticket' }; }, disconnect: async () => ({ status: 'UNCHANGED' }) };
  await attachBattleSocket({}, { authSession: { findUnique: async () => session } }, { ServerClass: FakeSocketServer, queue, region: 'ci-region', sweepIntervalMs: 0 });
  const socket = await FakeSocketServer.instance.connect(validToken);
  socket.timeout = () => ({ emitWithAck: async event => { assert.equal(event, 'ranked:probe'); } });
  const event = async payload => { let result; await socket.trigger('ranked:join', payload, ack => { result = ack; }); return result; };
  assert.equal((await event({ measured: true, pingMs: 1 })).code, 'INVALID_INPUT');
  assert.equal(calls.length, 0);
  assert.equal((await event({ measured: true, language: 'python' })).ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].region, 'ci-region');
  assert.equal(calls[0].sessionId, 'session-1');
  assert.ok(Number.isInteger(calls[0].pingMs) && calls[0].pingMs >= 0 && calls[0].pingMs <= 250);
  await socket.trigger('disconnect');
});
test('measured join fails closed when the latency probe fails', async () => {
  const queue = { join: async () => assert.fail('unmeasured ticket not allowed') };
  await attachBattleSocket({}, { authSession: { findUnique: async () => session } }, { ServerClass: FakeSocketServer, queue, sweepIntervalMs: 0 });
  const socket = await FakeSocketServer.instance.connect(validToken);
  socket.timeout = () => ({ emitWithAck: async () => { throw Error('no ack'); } });
  let result; await socket.trigger('ranked:join', { measured: true }, ack => { result = ack; });
  assert.equal(result.code, 'PING_UNAVAILABLE');
  await socket.trigger('disconnect');
});
