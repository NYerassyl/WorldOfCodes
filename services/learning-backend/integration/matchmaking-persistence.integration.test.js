import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { MatchmakingQueue } from '../src/battle/matchmaking.js';
import { createMatch, createFriendlyInvite, joinFriendlyInvite, markMatchReady, submitBattleSolution } from '../src/battle/service.js';

const database = new URL(process.env.DATABASE_URL || 'http://missing');
if (!['localhost','127.0.0.1'].includes(database.hostname)
  || database.pathname !== '/worldofcodes_integration_test') {
  throw new Error('Refusing to run matchmaking integration tests outside the isolated local worldofcodes_integration_test database');
}
const prisma = new PrismaClient();

async function createAccount(label) {
  const id = randomUUID();
  const suffix = id.replaceAll('-', '').slice(0, 12);
  // Username policy is ^[a-z]{3,24}$; use a compact random lowercase handle.
  const usernameSuffix = suffix.replace(/[0-9]/g, digit => String.fromCharCode(97 + Number(digit)));
  const nickname = 'woc' + usernameSuffix;
  const user = await prisma.user.create({ data: {
    id, email: label + '-' + suffix + '@example.test',
    passwordHash: 'integration-only-password-hash',
    nickname, normalizedNickname: nickname,
  }});
  const token = randomUUID() + randomUUID();
  const session = await prisma.authSession.create({ data: {
    userId: id, tokenHash: createHash('sha256').update(token).digest('hex'),
    expiresAt: new Date(Date.now() + 60 * 60_000),
  }});
  return { user, session, token };
}

async function createJudgeableProblem() {
  const id = 'mm-' + randomUUID();
  return prisma.problem.create({ data: {
    id, title: 'Matchmaking integration problem', statement: 'Return 1.',
    language: 'python', topicSlug: 'arrays', difficulty: 'EASY',
    functionName: 'solve', isPublished: true,
    testCases: { create: [{ id: 'tc-' + randomUUID(), position: 0, argsJson: '[]', expectedJson: '1', isSample: true }] },
  }});
}

function connection(account, connectionId) {
  return account.user.id + ':' + connectionId;
}
function queueContext(account, connectionId, options = {}) {
  return {
    sessionId: account.session.id,
    connectionId: connection(account, connectionId),
    region: options.region || 'integration-local',
    pingMs: options.pingMs === undefined ? 24 : options.pingMs,
    preferences: options.preferences || { language: 'python', topicSlug: 'arrays', difficulty: 'EASY' },
  };
}

test('PostgreSQL matchmaking persistence, concurrency, session lifecycle and reservations', { timeout: 120_000 }, async t => {
  const suffix = randomUUID().replaceAll('-', '').slice(0, 10);
  let users = [];
  let problem;
  try {
    await prisma.$connect();
    const [alice,bob,carol,dave,erin,frank,grace] = await Promise.all([
      createAccount('alice'+suffix), createAccount('bob'+suffix),
      createAccount('carol'+suffix), createAccount('dave'+suffix),
      createAccount('erin'+suffix), createAccount('frank'+suffix), createAccount('grace'+suffix),
    ]);
    users = [alice,bob,carol,dave,erin,frank,grace];
    problem = await createJudgeableProblem();

    await t.test('queue survives MatchmakingQueue instance restart', async () => {
      const first = new MatchmakingQueue(prisma);
      const ticket = await first.join(alice.user.id, queueContext(alice,'tab-a-'+suffix,{region:'alice-isolated'}));
      const recovered = new MatchmakingQueue(prisma);
      const status = await recovered.getStatus(alice.user.id);
      assert.equal(status.status, 'QUEUED');
      assert.equal(status.ticketId, ticket.ticketId);
      assert.equal(await prisma.matchQueueTicket.count({ where: { userId: alice.user.id } }), 1);
    });

    await t.test('concurrent joins for separate tabs preserve exactly one ticket and two presences', async () => {
      const queue = new MatchmakingQueue(prisma);
      const [first,second] = await Promise.all([
        queue.join(bob.user.id, queueContext(bob,'tab-a-'+suffix,{region:'bob-isolated'})),
        queue.join(bob.user.id, queueContext(bob,'tab-b-'+suffix,{region:'bob-isolated'})),
      ]);
      assert.equal(first.ticketId, second.ticketId);
      assert.equal(await prisma.matchQueueTicket.count({ where: { userId: bob.user.id } }), 1);
      assert.equal(await prisma.matchQueuePresence.count({ where: { ticketId: first.ticketId } }), 2);
    });

    await t.test('heartbeat and disconnect use exact session and connection identities', async () => {
      const queue = new MatchmakingQueue(prisma);
      const ticket = await prisma.matchQueueTicket.findUnique({ where: { userId: bob.user.id } });
      await assert.rejects(queue.heartbeat(bob.user.id, {
        ticketId: ticket.id, sessionId: alice.session.id, connectionId: connection(bob,'tab-a-'+suffix),
      }), error => error.code === 'SESSION_INVALID');
      const heartbeat = await queue.heartbeat(bob.user.id, {
        ticketId: ticket.id, sessionId: bob.session.id, connectionId: connection(bob,'tab-a-'+suffix),
      });
      assert.equal(heartbeat.status, 'QUEUED');
      const oneDisconnect = await queue.disconnect(bob.user.id, {
        ticketId: ticket.id, sessionId: bob.session.id, connectionId: connection(bob,'tab-a-'+suffix),
      });
      assert.equal(oneDisconnect.status, 'OTHER_TAB_CONNECTED');
      const lastDisconnect = await queue.disconnect(bob.user.id, {
        ticketId: ticket.id, sessionId: bob.session.id, connectionId: connection(bob,'tab-b-'+suffix),
      });
      assert.equal(lastDisconnect.status, 'DISCONNECT_GRACE');
      const reconnected = await queue.heartbeat(bob.user.id, {
        ticketId: ticket.id, sessionId: bob.session.id, connectionId: connection(bob,'tab-c-'+suffix),
      });
      assert.equal(reconnected.status, 'QUEUED');
    });

    await t.test('heartbeat, disconnect and sweep serialize without reviving a disconnected socket', async () => {
      const queue = new MatchmakingQueue(prisma);
      const ticket = await queue.join(dave.user.id, queueContext(dave,'race-socket-'+suffix,{region:'race-isolated'}));
      const outcomes = await Promise.allSettled([
        queue.heartbeat(dave.user.id, { ticketId: ticket.ticketId, sessionId: dave.session.id, connectionId: connection(dave,'race-socket-'+suffix) }),
        queue.disconnect(dave.user.id, { ticketId: ticket.ticketId, sessionId: dave.session.id, connectionId: connection(dave,'race-socket-'+suffix) }),
        queue.sweep(),
      ]);
      const persisted = await prisma.matchQueueTicket.findUnique({ where: { id: ticket.ticketId } });
      const tombstone = await prisma.matchQueuePresence.findUnique({ where: { connectionId: connection(dave,'race-socket-'+suffix) } });
      assert.ok(persisted, 'disconnect grace must keep the same queue ticket temporarily');
      assert.ok(tombstone?.disconnectedAt, 'disconnect must leave a tombstone against delayed heartbeat resurrection');
      assert.ok(persisted.disconnectAt, 'the ticket must be in disconnect grace');
      assert.ok(outcomes.some(row => row.status === 'fulfilled'));
      await queue.leave(dave.user.id,{sessionId:dave.session.id,ticketId:ticket.ticketId});
    });

    await t.test('queue timeout and revoked AuthSession clean up tickets', async () => {
      const queue = new MatchmakingQueue(prisma);
      const aliceTicket = await prisma.matchQueueTicket.findUnique({ where: { userId: alice.user.id } });
      await prisma.matchQueueTicket.update({ where: { id: aliceTicket.id }, data: {
        expiresAt: new Date(Date.now()-1000),
      }});
      await queue.sweep();
      assert.equal(await prisma.matchQueueTicket.count({ where: { userId: alice.user.id } }), 0);

      const bobTicket = await prisma.matchQueueTicket.findUnique({ where: { userId: bob.user.id } });
      await prisma.authSession.update({ where: { id: bob.session.id }, data: { revokedAt: new Date() } });
      await queue.sweep();
      assert.equal(await prisma.matchQueueTicket.count({ where: { userId: bob.user.id } }), 0);
      await prisma.authSession.update({ where: { id: bob.session.id }, data: {
        revokedAt: null, expiresAt: new Date(Date.now()+60*60_000),
      }});
    });

    await t.test('Ranked and Friendly reservation races cannot put one user in two matches', async () => {
      const queue = new MatchmakingQueue(prisma);
      const results = await Promise.allSettled([
        createMatch(prisma, { userIds: [carol.user.id, dave.user.id], problemId: problem.id }),
        createFriendlyInvite(prisma, carol.user.id),
      ]);
      const fulfilled = results.filter(row => row.status === 'fulfilled');
      assert.equal(fulfilled.length, 1);
      assert.equal(await prisma.matchReservation.count({ where: { userId: carol.user.id } }), 1);
      const reservation = await prisma.matchReservation.findUnique({ where: { userId: carol.user.id } });
      assert.ok(reservation);
      if (reservation.kind === 'RANKED') {
        assert.equal(await prisma.matchPlayer.count({ where: { userId: carol.user.id, match: { status: 'ACTIVE' } } }), 1);
      } else {
        assert.equal(await prisma.friendBattle.count({ where: { matchId: reservation.matchId } }), 1);
      }
    });

    await t.test('reservation insert failure rolls back the newly-created match', async () => {
      const trigger = 'woc_fail_mm_' + suffix;
      const fn = trigger + '_fn';
      const before = await prisma.match.count({ where: { problemId: problem.id } });
      await prisma.$executeRawUnsafe(`CREATE FUNCTION "${fn}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced matchmaking reservation failure'; END; $$`);
      await prisma.$executeRawUnsafe(`CREATE TRIGGER "${trigger}" BEFORE INSERT ON "MatchReservation" FOR EACH ROW EXECUTE FUNCTION "${fn}"()`);
      try {
        await assert.rejects(
          createMatch(prisma, { userIds: [alice.user.id, bob.user.id], problemId: problem.id }),
          /forced matchmaking reservation failure|reservation|transaction/i
        );
        assert.equal(await prisma.match.count({ where: { problemId: problem.id } }), before);
        assert.equal(await prisma.matchReservation.count({ where: { userId: { in: [alice.user.id,bob.user.id] } } }), 0);
      } finally {
        await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trigger}" ON "MatchReservation"`);
        await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${fn}"()`);
      }
    });

    await t.test('terminal Ranked match releases reservations and keeps existing rating deltas', async () => {
      const match = await createMatch(prisma, { userIds: [alice.user.id,bob.user.id], problemId: problem.id });
      const beforeWinner = await prisma.rating.findUnique({ where: { userId: alice.user.id } });
      const beforeLoser = await prisma.rating.findUnique({ where: { userId: bob.user.id } });
      const result = await submitBattleSolution(prisma, {
        matchId: match.id, userId: alice.user.id, sourceCode: 'def solve(): return 1',
        judge: async () => ({ status: 'ACCEPTED', passedCases: 1, totalCases: 1 }),
      });
      assert.equal(result.matchCompleted, true);
      assert.equal(await prisma.matchReservation.count({ where: { userId: { in: [alice.user.id,bob.user.id] } } }), 0);
      const afterWinner = await prisma.rating.findUnique({ where: { userId: alice.user.id } });
      const afterLoser = await prisma.rating.findUnique({ where: { userId: bob.user.id } });
      // Both accounts are provisional (fewer than 10 ranked matches): K = 64,
      // so an equal-rated win moves the winner +32 and the loser -32.
      assert.equal(afterWinner.points, beforeWinner.points + 32);
      assert.equal(afterLoser.points, beforeLoser.points - 32);
    });

    await t.test('sweep tries the next policy-compatible opponent when the closest has no judgeable problem', async () => {
      const queue = new MatchmakingQueue(prisma);
      await prisma.rating.upsert({ where: { userId: grace.user.id },
        create: { userId: grace.user.id, points: 1050 }, update: { points: 1050 } });
      const flexible = { language: 'python', topicSlug: null, difficulty: null };
      const missing = { language: 'python', topicSlug: 'no-such-judgeable-topic', difficulty: 'EASY' };
      const available = { language: 'python', topicSlug: 'arrays', difficulty: 'EASY' };
      await queue.join(erin.user.id, queueContext(erin,'fallback-a-'+suffix,{region:'fallback-isolated',preferences:flexible}));
      await queue.join(frank.user.id, queueContext(frank,'fallback-b-'+suffix,{region:'fallback-isolated',preferences:missing}));
      await queue.join(grace.user.id, queueContext(grace,'fallback-c-'+suffix,{region:'fallback-isolated',preferences:available}));
      const { matches } = await queue.sweep();
      assert.equal(matches.length, 1);
      const participants = matches[0].players.map(player=>player.userId).sort();
      assert.deepEqual(participants,[erin.user.id,grace.user.id].sort());
      assert.equal((await queue.getStatus(frank.user.id)).status,'QUEUED');
    });

    await t.test('stale expiry and leave operations cannot delete a replacement ticket', async () => {
      const queue = new MatchmakingQueue(prisma);
      // Frank intentionally remains queued from the previous fallback test.
      // A live ticket must not silently switch to a different region/ping pool.
      const old = await queue.getStatus(frank.user.id);
      assert.equal(old.status, 'QUEUED');
      assert.equal(old.region, 'fallback-isolated');
      await assert.rejects(queue.join(frank.user.id, queueContext(frank,'wrong-region-'+suffix,{region:'stale-isolated'})),
        error => error.code === 'QUEUE_TRANSPORT_MISMATCH');
      await assert.rejects(queue.heartbeat(frank.user.id, {
        ticketId: old.ticketId, sessionId: frank.session.id, connectionId: connection(frank,'fallback-b-'+suffix),
        region: 'fallback-isolated', pingMs: null,
      }), error => error.code === 'QUEUE_TRANSPORT_MISMATCH');
      const updated = await queue.heartbeat(frank.user.id, {
        ticketId: old.ticketId, sessionId: frank.session.id, connectionId: connection(frank,'fallback-b-'+suffix),
        region: 'fallback-isolated', pingMs: 70,
      });
      assert.equal(updated.pingMs, 70);
      await prisma.matchQueueTicket.update({ where: { id: old.ticketId }, data: {
        expiresAt: new Date(Date.now()-2_000), presenceUntil: new Date(Date.now()-1_000),
      }});
      const [joined] = await Promise.all([
        queue.join(frank.user.id, queueContext(frank,'stale-new-'+suffix,{region:'stale-isolated'})),
        queue.sweep(),
      ]);
      const current = await prisma.matchQueueTicket.findUnique({ where: { userId: frank.user.id } });
      assert.equal(current.id, joined.ticketId);
      assert.notEqual(current.id, old.ticketId);
      const staleLeave = await queue.leave(frank.user.id,{sessionId:frank.session.id,ticketId:old.ticketId});
      assert.equal(staleLeave.removed,false);
      assert.equal((await prisma.matchQueueTicket.findUnique({where:{userId:frank.user.id}})).id,joined.ticketId);
    });

    await t.test('Friendly invite, join and completion reserve and release both players', async () => {
      const invite = await createFriendlyInvite(prisma, alice.user.id);
      const joined = await joinFriendlyInvite(prisma, bob.user.id, invite.inviteCode);
      assert.equal(joined.id, invite.matchId);
      assert.equal(joined.status, 'PENDING');
      assert.equal(joined.problemId, undefined);
      assert.equal(await prisma.matchReservation.count({ where: { userId: { in: [alice.user.id,bob.user.id] } } }), 2);
      const creatorReady = await markMatchReady(prisma, { matchId: invite.matchId, userId: alice.user.id });
      assert.equal(creatorReady.activated, false);
      const guestReady = await markMatchReady(prisma, { matchId: invite.matchId, userId: bob.user.id });
      assert.equal(guestReady.activated, true);
      assert.equal(guestReady.match.status, 'ACTIVE');
      const result = await submitBattleSolution(prisma, {
        matchId: invite.matchId, userId: bob.user.id, sourceCode: 'def solve(): return 1',
        judge: async () => ({ status: 'ACCEPTED', passedCases: 1, totalCases: 1 }),
      });
      assert.equal(result.matchCompleted, true);
      assert.equal(await prisma.matchReservation.count({ where: { userId: { in: [alice.user.id,bob.user.id] } } }), 0);
    });
  } finally {
    if (users.length) {
      const userIds = users.map(row => row.user.id);
      const relatedMatches = await prisma.match.findMany({
        where: { players: { some: { userId: { in: userIds } } } }, select: { id: true }
      });
      const matchIds = relatedMatches.map(row => row.id);
      if (matchIds.length) {
        await prisma.friendBattle.deleteMany({ where: { matchId: { in: matchIds } } });
        await prisma.matchReservation.deleteMany({ where: { matchId: { in: matchIds } } });
        await prisma.matchPlayer.deleteMany({ where: { matchId: { in: matchIds } } });
        await prisma.match.deleteMany({ where: { id: { in: matchIds } } });
      }
      await prisma.matchQueueTicket.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.authSession.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    if (problem) await prisma.problem.deleteMany({ where: { id: problem.id } });
    await prisma.$disconnect();
  }
});
