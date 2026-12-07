import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MatchmakingQueue } from '../src/battle/matchmaking.js';

/**
 * In-memory stand-in for the PostgreSQL-backed queue. It implements only the
 * Prisma surface the matchmaking transaction touches, sharing one ticket array so
 * reads and writes inside `$transaction` see each other.
 */
function fakePrisma({ ratings = {}, activeMatchUsers = [], problemCount = 5 } = {}) {
  const tickets = [];
  const active = new Set(activeMatchUsers);
  const pointsOf = userId => (userId in ratings ? ratings[userId] : 1000);

  const client = {
    tickets,
    queueTicket: {
      async findUnique({ where: { userId } }) {
        return tickets.find(t => t.userId === userId) || null;
      },
      async create({ data }) {
        const ticket = { id: randomUUID(), userId: data.userId, rating: data.rating,
          language: data.language ?? 'python', difficulty: data.difficulty ?? null,
          topicSlug: data.topicSlug ?? null, joinedAt: new Date() };
        tickets.push(ticket);
        return ticket;
      },
      async delete({ where: { id } }) {
        const i = tickets.findIndex(t => t.id === id);
        if (i >= 0) tickets.splice(i, 1);
        return {};
      },
      async deleteMany({ where = {} }) {
        let count = 0;
        for (let i = tickets.length - 1; i >= 0; i--) {
          const t = tickets[i];
          const byUser = where.userId !== undefined && t.userId === where.userId;
          const byAge = where.joinedAt?.lt !== undefined && t.joinedAt < where.joinedAt.lt;
          if (byUser || byAge) { tickets.splice(i, 1); count++; }
        }
        return { count };
      },
    },
    rating: {
      async upsert({ where: { userId } }) {
        return { userId, points: pointsOf(userId) };
      },
    },
    match: {
      async findFirst({ where }) {
        const userId = where?.players?.some?.userId;
        return userId && active.has(userId) ? { id: 'live-match' } : null;
      },
      async create({ data }) {
        return { id: 'match-1', type: data.type, status: data.status,
          players: data.players.create.map(p => ({ userId: p.userId, seat: p.seat })) };
      },
    },
    problem: {
      async count() { return problemCount; },
      async findMany() { return [{ id: 'problem-1' }]; },
      async findFirst() {
        return { id: 'problem-1', isPublished: true, language: 'python', functionName: 'solve',
          testCases: [{ argsJson: '[]', expectedJson: '0' }] };
      },
    },
    // Emulates the `FOR UPDATE SKIP LOCKED` scan: other waiting tickets in the same
    // language. The rating window and preference compatibility are re-applied by
    // selectOpponent, so a coarse return is enough here. Template values are
    // [selfUserId, language, rating, rating] from #claimOpponent.
    async $queryRaw(_strings, ...values) {
      const [selfId, language] = values;
      return tickets
        .filter(t => t.userId !== selfId && t.language === language)
        .map(t => ({ id: t.id, userId: t.userId, rating: t.rating, language: t.language,
          difficulty: t.difficulty, topicSlug: t.topicSlug, joinedAt: t.joinedAt }));
    },
    async $transaction(callback) { return callback(client); },
  };
  return client;
}

test('ranked queue enqueues the first player and rejects a duplicate join', async () => {
  const prisma = fakePrisma();
  const queue = new MatchmakingQueue(prisma);

  const queued = await queue.join('player-1');
  assert.equal(queued.status, 'QUEUED');
  assert.ok(queued.ticketId);
  assert.equal(prisma.tickets.length, 1);

  await assert.rejects(queue.join('player-1'), error => error.code === 'ALREADY_QUEUED');
});

test('ranked queue leaves the queue', async () => {
  const prisma = fakePrisma();
  const queue = new MatchmakingQueue(prisma);
  await queue.join('player-1');
  assert.deepEqual(await queue.leave('player-1'), { status: 'LEFT_QUEUE' });
  assert.equal(prisma.tickets.length, 0);
});

test('ranked queue pairs two close-rated players into an active match', async () => {
  const prisma = fakePrisma({ ratings: { 'player-1': 1000, 'player-2': 1040 } });
  const queue = new MatchmakingQueue(prisma);

  const first = await queue.join('player-1');
  assert.equal(first.status, 'QUEUED');

  const second = await queue.join('player-2');
  assert.equal(second.status, 'MATCHED');
  assert.equal(second.match.status, 'ACTIVE');
  assert.deepEqual(second.match.players.map(p => p.userId).sort(), ['player-1', 'player-2']);
  assert.equal(prisma.tickets.length, 0);
});

test('ranked queue keeps far-apart players waiting instead of pairing them', async () => {
  const prisma = fakePrisma({ ratings: { 'player-1': 1000, 'player-2': 1800 } });
  const queue = new MatchmakingQueue(prisma);

  await queue.join('player-1');
  const second = await queue.join('player-2');
  assert.equal(second.status, 'QUEUED');
  assert.equal(prisma.tickets.length, 2);
});

test('ranked queue drops tickets that waited past the timeout before pairing', async () => {
  const prisma = fakePrisma({ ratings: { 'player-1': 1000, 'player-2': 1010 } });
  const queue = new MatchmakingQueue(prisma, { maxWaitMs: 1 });

  await queue.join('player-1');
  prisma.tickets[0].joinedAt = new Date(Date.now() - 1000);

  const second = await queue.join('player-2');
  assert.equal(second.status, 'QUEUED');
  assert.equal(prisma.tickets.length, 1);
  assert.equal(prisma.tickets[0].userId, 'player-2');
});

test('ranked queue refuses to enqueue a player already in a live match', async () => {
  const prisma = fakePrisma({ activeMatchUsers: ['player-1'] });
  const queue = new MatchmakingQueue(prisma);
  await assert.rejects(queue.join('player-1'), error => error.code === 'ALREADY_IN_MATCH');
  assert.equal(prisma.tickets.length, 0);
});

test('ranked queue only pairs players who requested the same difficulty', async () => {
  const prisma = fakePrisma({ ratings: { easy: 1000, hard: 1010, alsoEasy: 1005 } });
  const queue = new MatchmakingQueue(prisma);

  await queue.join('easy', { difficulty: 'EASY' });
  const mismatch = await queue.join('hard', { difficulty: 'HARD' });
  assert.equal(mismatch.status, 'QUEUED');
  assert.equal(prisma.tickets.length, 2);

  const matched = await queue.join('alsoEasy', { difficulty: 'EASY' });
  assert.equal(matched.status, 'MATCHED');
  assert.deepEqual(matched.match.players.map(p => p.userId).sort(), ['alsoEasy', 'easy']);
  // The HARD ticket is still waiting.
  assert.deepEqual(prisma.tickets.map(t => t.userId), ['hard']);
});

test('ranked queue rejects preferences no battle problem can satisfy', async () => {
  const prisma = fakePrisma({ problemCount: 0 });
  const queue = new MatchmakingQueue(prisma);
  await assert.rejects(queue.join('player-1', { topicSlug: 'nonexistent' }),
    error => error.code === 'NO_MATCHING_PROBLEMS');
  assert.equal(prisma.tickets.length, 0);
});
