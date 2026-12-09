import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import express from 'express';
import { PrismaClient } from '@prisma/client';
import {
  createAuthRouter, makeRequireAuth, createLearningRouter, createProblemsRouter,
  createCopyRouter, resolveAuthSession, judgePython, getJudgableProblem
} from '../src/index.js';
import { errorMiddleware } from '../src/lib/errors.js';
import { judgeStdio } from '../src/problems/stdioJudge.js';
import { pythonLessons, quizAnswers } from '../src/learning/pythonCourse.js';
import { createFriendlyInvite, createMatch, forfeitBattleMatch, joinFriendlyInvite, markMatchReady, submitBattleSolution } from '../src/battle/service.js';
import { listOwnBattleSubmissions } from '../src/battle/submissions.js';
import { rankForPoints } from '../src/battle/ranks.js';

const database = new URL(process.env.DATABASE_URL || 'http://missing');
if (!['localhost', '127.0.0.1'].includes(database.hostname)
  || database.pathname !== '/worldofcodes_integration_test') {
  throw new Error('Refusing to run on any non-local or non-isolated PostgreSQL test database');
}
const prisma = new PrismaClient();
const suffix = Array.from(randomBytes(8), n => String.fromCharCode(97 + n % 26)).join('');
const exec = promisify(execFile);

async function startApp() {
  const app = express();
  app.use(express.json({limit:'32kb'}));
  const auth = makeRequireAuth(prisma);
  app.use('/api',createAuthRouter(prisma));
  app.use('/api',createLearningRouter(prisma,auth));
  app.use('/api',createProblemsRouter(prisma,auth));
  app.use('/api',createCopyRouter(prisma,auth));
  app.use(errorMiddleware);
  const server=await new Promise(resolve=>{
    const listener=app.listen(0,'127.0.0.1',()=>resolve(listener));
  });
  return {server,url:'http://127.0.0.1:'+server.address().port+'/api'};
}

test('isolated PostgreSQL migrations, HTTP Auth, learning rewards and real Docker Judge', {timeout:240000}, async t=>{
  let server, url, token, user, alice, bob, carol, replyMessageId;
  async function request(path,{method='GET',data,auth=token}={}){
    const res=await fetch(url+path,{
      method,
      headers:{
        ...(auth?{authorization:'Bearer '+auth}:{}),
        ...(data!==undefined?{'content-type':'application/json'}:{})
      },
      body:data===undefined?undefined:JSON.stringify(data)
    });
    const body=res.status===204?null:await res.json();
    return {status:res.status,body};
  }
  try {
    await prisma.$connect();
    ({server,url}=await startApp());
    await t.test('all additive migration checksums match source and seed remains idempotent',async()=>{
      const names = readdirSync(new URL('../prisma/migrations/', import.meta.url))
        .filter(name => /^\d{14}_/.test(name)).sort();
      const entries=await prisma.$queryRawUnsafe('SELECT migration_name, checksum, finished_at FROM "_prisma_migrations" ORDER BY migration_name');
      assert.deepEqual(entries.map(x=>x.migration_name),names);
      for(const item of entries){
        assert.ok(item.finished_at);
        const sql=readFileSync(new URL('../prisma/migrations/'+item.migration_name+'/migration.sql',import.meta.url));
        assert.equal(createHash('sha256').update(sql).digest('hex'),item.checksum);
      }
      assert.equal(await prisma.course.count(),5);
      assert.equal(await prisma.lesson.count(),62);
      assert.equal(await prisma.problem.count(),187);
      assert.equal(await prisma.testCase.count(),320);
      assert.equal(await prisma.copyExercise.count(),3);
      for(const delegate of ['user','authSession','problem','testCase','submission','match','matchPlayer','rating','friendBattle','follow','directMessage','notification'])
        assert.equal(typeof prisma[delegate].findMany,'function',delegate);
    });
    await t.test('register/login, private profile and authorization',async()=>{
      const register=await request('/auth/register',{method:'POST',auth:null,data:{
        email:'first-'+suffix+'@example.com',password:'StrongTestPassword_123',nickname:'first'+suffix
      }});
      assert.equal(register.status,201);
      token=register.body.token;user=register.body.user;
      assert.ok(token.length>32);
      assert.equal(await prisma.authSession.count({where:{userId:user.id}}),1);
      const session=await prisma.authSession.findFirst({where:{userId:user.id}});
      assert.notEqual(session.tokenHash,token);
      assert.equal(session.tokenHash,createHash('sha256').update(token).digest('hex'));
      const me=await request('/users/me');
      assert.equal(me.status,200);assert.equal(me.body.id,user.id);assert.equal(me.body.coins,0);
      const second=await request('/auth/register',{method:'POST',auth:null,data:{
        email:'second-'+suffix+'@example.com',password:'StrongTestPassword_123',nickname:'second'+suffix
      }});
      assert.equal(second.status,201);
      assert.equal((await request('/users/me',{method:'PATCH',data:{userId:second.body.user.id,nickname:'attacker'}})).status,400);
      assert.equal((await request('/users/me',{method:'PATCH',data:{coins:9999,xp:9999}})).status,400);
      const pub=await request('/users/'+second.body.user.nickname,{auth:null});
      assert.equal(pub.status,200);
      assert.deepEqual(Object.keys(pub.body).sort(),['id','nickname','avatarUrl','xp','level','completedLessons','displayName','bio'].sort());
      assert.equal((await request('/users/me',{auth:null})).status,401);
      assert.equal((await request('/auth/login',{method:'POST',auth:null,data:{email:user.email,password:'wrong'}})).status,401);
      const renamed=await request('/users/me',{method:'PATCH',data:{nickname:'new'+suffix}});
      assert.equal(renamed.status,200);
      assert.equal(renamed.body.nextNicknameChange,'PAYMENT_REQUIRED');
      assert.equal((await request('/users/me',{method:'PATCH',data:{nickname:'again'+suffix}})).status,402);
      assert.deepEqual(await resolveAuthSession(prisma,token),{userId:user.id,sessionId:session.id});
    });
    await t.test('chat migration keeps pre-existing DirectMessage history',async()=>{
      await prisma.$executeRawUnsafe('DROP SCHEMA IF EXISTS chat_legacy_sim CASCADE');
      try{
        await prisma.$executeRawUnsafe('CREATE SCHEMA chat_legacy_sim');
        await prisma.$executeRawUnsafe('CREATE TABLE chat_legacy_sim."User" ("id" TEXT PRIMARY KEY)');
        await prisma.$executeRawUnsafe(`CREATE TABLE chat_legacy_sim."DirectMessage" (
          "id" TEXT PRIMARY KEY,
          "senderId" TEXT NOT NULL REFERENCES chat_legacy_sim."User"("id") ON DELETE CASCADE,
          "recipientId" TEXT NOT NULL REFERENCES chat_legacy_sim."User"("id") ON DELETE CASCADE,
          "body" TEXT NOT NULL,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`);
        await prisma.$executeRawUnsafe(`INSERT INTO chat_legacy_sim."User" ("id") VALUES ('legacy-a'),('legacy-b')`);
        await prisma.$executeRawUnsafe(`INSERT INTO chat_legacy_sim."DirectMessage"
          ("id","senderId","recipientId","body","createdAt")
          VALUES ('legacy-msg','legacy-a','legacy-b','hello before the chat migration',CURRENT_TIMESTAMP - INTERVAL '1 hour')`);
        const source=readFileSync(new URL('../prisma/migrations/20261117130000_chat_notifications/migration.sql',import.meta.url),'utf8');
        const scoped=source
          .replace(/"DirectMessage"/g,'chat_legacy_sim."DirectMessage"')
          .replace(/"NotificationType"/g,'chat_legacy_sim."NotificationType"')
          .replace(/"Notification"/g,'chat_legacy_sim."Notification"')
          .replace(/"User"/g,'chat_legacy_sim."User"');
        const statements=scoped.split('\n').filter(line=>!line.trim().startsWith('--')).join('\n')
          .split(';').map(part=>part.trim()).filter(Boolean);
        assert.ok(statements.length>=7,JSON.stringify(statements));
        for(const statement of statements) await prisma.$executeRawUnsafe(statement);
        const rows=await prisma.$queryRawUnsafe(
          'SELECT "id","senderId","recipientId","body","readAt" FROM chat_legacy_sim."DirectMessage"'
        );
        assert.equal(rows.length,1);
        assert.equal(rows[0].body,'hello before the chat migration');
        assert.equal(rows[0].readAt,null);
        const tables=await prisma.$queryRawUnsafe(
          `SELECT table_name FROM information_schema.tables WHERE table_schema='chat_legacy_sim' ORDER BY table_name`
        );
        assert.deepEqual(tables.map(row=>row.table_name),['DirectMessage','Notification','User']);
      }finally{
        await prisma.$executeRawUnsafe('DROP SCHEMA IF EXISTS chat_legacy_sim CASCADE');
      }
    });
    await t.test('chat inbox keeps legacy history, continues one conversation and isolates third accounts',async()=>{
      const register=async(name)=>{
        const response=await request('/auth/register',{method:'POST',auth:null,data:{
          email:name+'-'+suffix+'@example.com',password:'StrongTestPassword_123',nickname:name+suffix
        }});
        assert.equal(response.status,201,JSON.stringify(response.body));
        return response.body;
      };
      alice=await register('alice');bob=await register('bob');carol=await register('carol');
      const legacyId=randomBytes(16).toString('hex');
      await prisma.$executeRaw`INSERT INTO "DirectMessage" ("id","senderId","recipientId","body","createdAt")
        VALUES (${legacyId},${alice.user.id},${bob.user.id},${'hello from before the migration'},${new Date(Date.now()-3600000)})`;
      const bobInbox=await request('/chat/conversations',{auth:bob.token});
      assert.equal(bobInbox.status,200);
      const legacyConversation=bobInbox.body.items.find(item=>item.peer.id===alice.user.id);
      assert.ok(legacyConversation,'legacy message must appear in the new inbox');
      assert.equal(legacyConversation.lastMessage.body,'hello from before the migration');
      assert.equal(legacyConversation.lastMessage.readAt,null);
      assert.equal(legacyConversation.unread,1);
      const legacyThread=await request('/chat/'+alice.user.id+'/messages',{auth:bob.token});
      assert.deepEqual(legacyThread.body.messages.map(item=>item.body),['hello from before the migration']);
      const reply=await request('/chat/'+bob.user.id+'/messages',{method:'POST',auth:alice.token,data:{body:'reply after the migration'}});
      assert.equal(reply.status,201);
      replyMessageId=reply.body.message.id;
      const continued=await request('/chat/'+alice.user.id+'/messages',{auth:bob.token});
      assert.deepEqual(continued.body.messages.map(item=>item.body),['hello from before the migration','reply after the migration']);
      for(const [account,peer] of [[alice,bob],[bob,alice]]){
        const list=await request('/chat/conversations',{auth:account.token});
        assert.equal(list.body.items.filter(item=>item.peer.id===peer.user.id).length,1,'one conversation per person');
      }
      const foreign=await request('/chat/'+alice.user.id+'/messages',{auth:carol.token});
      assert.equal(foreign.status,200);
      assert.equal(foreign.body.messages.length,0,'a third account cannot read someone else\'s thread');
      assert.equal((await request('/chat/conversations',{auth:carol.token})).body.items.length,0);
    });
    await t.test('follow and message notifications are deduplicated, refundable and recipient-scoped',async()=>{
      const followRoute='/players/'+alice.user.id+'/follow';
      assert.equal((await request(followRoute,{method:'PUT',auth:bob.token})).status,204);
      assert.equal((await request(followRoute,{method:'PUT',auth:bob.token})).status,204);
      assert.equal(await prisma.follow.count({where:{followerId:bob.user.id,followedId:alice.user.id}}),1);
      const followNotes=()=>prisma.notification.count({where:{recipientId:alice.user.id,actorId:bob.user.id,type:'FOLLOW'}});
      assert.equal(await followNotes(),1,'a repeated follow must create exactly one notification');
      assert.equal(await prisma.notification.count({where:{dedupeKey:'message:'+replyMessageId}}),1);
      assert.equal(await prisma.notification.count({where:{entityId:replyMessageId,recipientId:bob.user.id,actorId:alice.user.id,type:'MESSAGE'}}),1);
      const aliceList=await request('/notifications',{auth:alice.token});
      assert.equal(aliceList.status,200);
      const followNote=aliceList.body.items.find(item=>item.type==='FOLLOW');
      assert.ok(followNote);
      assert.equal(followNote.actor.id,bob.user.id);
      assert.equal(followNote.readAt,null);
      const legacySend=await request('/players/'+alice.user.id+'/messages',{method:'POST',auth:bob.token,data:{body:'sent through the legacy endpoint'}});
      assert.equal(legacySend.status,201);
      assert.equal(await prisma.notification.count({where:{dedupeKey:'message:'+legacySend.body.id}}),1);
      assert.equal(await prisma.notification.count({where:{entityId:legacySend.body.id,recipientId:alice.user.id,actorId:bob.user.id,type:'MESSAGE'}}),1);
      const bobUnread=await request('/notifications/unread-count',{auth:bob.token});
      assert.deepEqual(bobUnread.body,{unreadCount:1});
      const foreignRead=await request('/notifications/read',{method:'POST',auth:carol.token,data:{ids:[followNote.id]}});
      assert.equal(foreignRead.status,200);
      assert.equal(foreignRead.body.updated,0,'another account cannot mark a notification read');
      assert.equal((await prisma.notification.findUnique({where:{id:followNote.id}})).readAt,null);
      const ownRead=await request('/notifications/read',{method:'POST',auth:alice.token,data:{ids:[followNote.id]}});
      assert.equal(ownRead.status,200);
      assert.equal(ownRead.body.updated,1);
      assert.equal(ownRead.body.unreadCount,1);
      assert.ok((await prisma.notification.findUnique({where:{id:followNote.id}})).readAt instanceof Date);
      assert.equal((await request(followRoute,{method:'PUT',auth:bob.token})).status,204);
      assert.ok((await prisma.notification.findUnique({where:{id:followNote.id}})).readAt instanceof Date,'repeat follow must not revive a read notification');
      assert.equal(await followNotes(),1);
      const markAll=await request('/notifications/read',{method:'POST',auth:alice.token,data:{all:true}});
      assert.equal(markAll.status,200);
      assert.equal(markAll.body.updated,1);
      assert.equal(markAll.body.unreadCount,0);
      assert.equal((await request(followRoute,{method:'DELETE',auth:bob.token})).status,204);
      assert.equal((await request(followRoute,{method:'PUT',auth:bob.token})).status,204);
      assert.equal(await followNotes(),1,'refollow updates the previous notification instead of adding one');
      const refreshed=await prisma.notification.findUnique({where:{id:followNote.id}});
      assert.equal(refreshed.readAt,null,'refollow sets the existing notification to unread');
      assert.ok(refreshed.createdAt.getTime()>=new Date(followNote.createdAt).getTime());
      assert.equal((await request('/notifications/unread-count',{auth:alice.token})).body.unreadCount,1);
      for(const body of [{},{ids:['missing'],all:true},{all:false},{ids:[]}]){
        assert.equal((await request('/notifications/read',{method:'POST',auth:alice.token,data:body})).status,400,JSON.stringify(body));
      }
    });
    await t.test('concurrent ranked ACCEPTED submissions settle once and update both rank ratings once', async () => {
      const rival = await prisma.user.create({ data: {
        email: 'battle-rival-' + suffix + '@example.com',
        passwordHash: 'integration-test-hash',
        nickname: 'rival' + suffix,
        normalizedNickname: ('rival' + suffix).toLowerCase()
      } });
      const problem = await prisma.problem.findUnique({ where: { id: 'algo-sort' } });
      assert.ok(problem, 'seeded battle problem must exist');
      await prisma.rating.upsert({ where: { userId: user.id }, create: { userId: user.id, points: 1200 }, update: { points: 1200 } });
      await prisma.rating.upsert({ where: { userId: rival.id }, create: { userId: rival.id, points: 1200 }, update: { points: 1200 } });
      const match = await prisma.match.create({ data: {
        type: 'RANKED', status: 'ACTIVE', problemId: problem.id, startedAt: new Date(),
        players: { create: [{ userId: user.id, seat: 0 }, { userId: rival.id, seat: 1 }] }
      } });
      const before = await prisma.rating.findMany({
        where: { userId: { in: [user.id, rival.id] } },
        orderBy: { userId: 'asc' }, select: { userId: true, points: true, wins: true, losses: true }
      });
      const judge = async () => ({ status: 'ACCEPTED', passedCases: 1, totalCases: 1 });
      const results = await Promise.allSettled([
        submitBattleSolution(prisma, { matchId: match.id, userId: user.id, sourceCode: 'def solve(): return 1', judge }),
        submitBattleSolution(prisma, { matchId: match.id, userId: rival.id, sourceCode: 'def solve(): return 1', judge })
      ]);
      const completed = await prisma.match.findUnique({
        where: { id: match.id }, include: { players: true }
      });
      assert.equal(completed.status, 'COMPLETED');
      assert.ok([user.id, rival.id].includes(completed.winnerId));
      assert.equal(completed.players.filter(player => player.verdict === 'ACCEPTED').length, 1);
      assert.equal(results.filter(item => item.status === 'fulfilled').length, 2, JSON.stringify(results));
      assert.equal(results.filter(item => item.status === 'fulfilled' && item.value.settled === true).length, 1);
      const after = await prisma.rating.findMany({
        where: { userId: { in: [user.id, rival.id] } },
        orderBy: { userId: 'asc' }, select: { userId: true, points: true, wins: true, losses: true }
      });
      const winnerBefore = before.find(item => item.userId === completed.winnerId);
      const loserId = completed.players.find(player => player.userId !== completed.winnerId).userId;
      const loserBefore = before.find(item => item.userId === loserId);
      const winnerAfter = after.find(item => item.userId === completed.winnerId);
      const loserAfter = after.find(item => item.userId === loserId);
      assert.equal(winnerAfter.wins, winnerBefore.wins + 1);
      assert.equal(loserAfter.losses, loserBefore.losses + 1);
      assert.equal(winnerAfter.points, winnerBefore.points + 32, 'provisional equal ratings move by the doubled K stake');
      assert.equal(loserAfter.points, loserBefore.points - 32, 'provisional loss is symmetric');
      assert.equal(completed.players.filter(player => player.ratingDelta !== null).length, 2);
    });
    await t.test('ranked points use the pre-match snapshot, apply provisional elo and skip friendly matches', async () => {
      const judge = async () => ({ status: 'ACCEPTED', passedCases: 1, totalCases: 1 });
      const makePlayer = async label => {
        const nickname = 'rank' + label + suffix;
        return prisma.user.create({ data: {
          email: 'rank-' + label + '-' + suffix + '@example.com',
          passwordHash: 'integration-test-hash',
          nickname, normalizedNickname: nickname
        } });
      };
      const setPoints = (userId, points) => prisma.rating.upsert({
        where: { userId }, create: { userId, points }, update: { points }
      });

      const winner = await makePlayer('winner');
      const novice = await makePlayer('novice');
      await setPoints(winner.id, 1000);
      await setPoints(novice.id, 1000);
      const protectedMatch = await createMatch(prisma, { userIds: [winner.id, novice.id], type: 'RANKED', problemId: 'algo-sort' });
      const snapshots = await prisma.matchPlayer.findMany({ where: { matchId: protectedMatch.id }, orderBy: { seat: 'asc' }, select: { ratingBefore: true } });
      assert.deepEqual(snapshots.map(row => row.ratingBefore), [1000, 1000]);
      await setPoints(winner.id, 1400);
      await setPoints(novice.id, 1500);
      const settled = await submitBattleSolution(prisma, {
        matchId: protectedMatch.id, userId: winner.id, sourceCode: 'def solve(): return 1', judge
      });
      assert.equal(settled.settled, true);
      const winnerAfter = await prisma.rating.findUnique({ where: { userId: winner.id } });
      const noviceAfter = await prisma.rating.findUnique({ where: { userId: novice.id } });
      assert.equal(winnerAfter.points, 1432, 'live 1400 plus the +32 provisional snapshot delta');
      assert.equal(noviceAfter.points, 1468, 'a provisional loss now costs the same stake');
      const deltas = await prisma.matchPlayer.findMany({ where: { matchId: protectedMatch.id }, orderBy: { seat: 'asc' }, select: { ratingBefore: true, ratingDelta: true } });
      assert.deepEqual(deltas.map(row => [row.ratingBefore, row.ratingDelta]), [[1000, 32], [1000, -32]]);
      await assert.rejects(
        submitBattleSolution(prisma, { matchId: protectedMatch.id, userId: novice.id, sourceCode: 'def solve(): return 1', judge }),
        error => error.code === 'ACTIVE_MATCH_NOT_FOUND'
      );
      assert.equal((await prisma.rating.findUnique({ where: { userId: winner.id } })).points, 1432, 'a repeated result must not settle twice');

      const silver = await makePlayer('silver');
      const bronze = await makePlayer('bronze');
      await setPoints(silver.id, 1300);
      await setPoints(bronze.id, 1100);
      const crossing = await createMatch(prisma, { userIds: [silver.id, bronze.id], type: 'RANKED', problemId: 'algo-sort' });
      await submitBattleSolution(prisma, { matchId: crossing.id, userId: silver.id, sourceCode: 'def solve(): return 1', judge });
      const silverAfter = await prisma.rating.findUnique({ where: { userId: silver.id } });
      const bronzeAfter = await prisma.rating.findUnique({ where: { userId: bronze.id } });
      assert.equal(silverAfter.points, 1315);
      assert.equal(bronzeAfter.points, 1085);
      assert.equal(rankForPoints(silverAfter.points).name, 'Gold');
      assert.equal(rankForPoints(bronzeAfter.points).name, 'Bronze', 'a 15-point loss keeps the bronze player in Bronze');

      const friendlyBefore = await prisma.rating.findMany({
        where: { userId: { in: [silver.id, bronze.id] } }, orderBy: { userId: 'asc' }, select: { points: true, wins: true, losses: true }
      });
      const invite = await createFriendlyInvite(prisma, silver.id);
      const friendly = await joinFriendlyInvite(prisma, bronze.id, invite.inviteCode);
      assert.equal(friendly.status, 'PENDING');
      await markMatchReady(prisma, { matchId: friendly.id, userId: silver.id });
      await markMatchReady(prisma, { matchId: friendly.id, userId: bronze.id });
      await submitBattleSolution(prisma, { matchId: friendly.id, userId: bronze.id, sourceCode: 'def solve(): return 1', judge });
      const friendlyAfter = await prisma.rating.findMany({
        where: { userId: { in: [silver.id, bronze.id] } }, orderBy: { userId: 'asc' }, select: { points: true, wins: true, losses: true }
      });
      assert.deepEqual(friendlyAfter, friendlyBefore, 'friendly battles never change ratings');
      assert.equal((await prisma.match.findUnique({ where: { id: friendly.id } })).status, 'COMPLETED');
    });

    await t.test('identical duel submissions are claimed once and the repeat spends no attempt', async () => {
      const makeDuelUser = label => prisma.user.create({ data: {
        email: 'duel-' + label + '-' + suffix + '@example.com', passwordHash: 'integration-test-hash',
        nickname: 'duel' + label + suffix, normalizedNickname: ('duel' + label + suffix).toLowerCase()
      } });
      const [one, two] = [await makeDuelUser('one'), await makeDuelUser('two')];
      const match = await prisma.match.create({ data: {
        type: 'RANKED', status: 'ACTIVE', problemId: 'algo-sort', startedAt: new Date(),
        players: { create: [{ userId: one.id, seat: 0 }, { userId: two.id, seat: 1 }] }
      } });
      const xpBefore = await prisma.user.findUnique({ where: { id: one.id }, select: { xp: true, coins: true } });
      let judged = 0;
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      let started;
      const began = new Promise(resolve => { started = resolve; });
      const judge = async () => {
        judged += 1;
        started();
        await gate;
        return { status: 'WRONG_ANSWER', passedCases: 0, totalCases: 1 };
      };
      const pending = submitBattleSolution(prisma, { matchId: match.id, userId: one.id, sourceCode: 'same-duel-code', judge });
      await began;
      await assert.rejects(
        submitBattleSolution(prisma, { matchId: match.id, userId: one.id, sourceCode: 'same-duel-code', judge }),
        error => error.code === 'SUBMISSION_IN_FLIGHT'
      );
      release();
      const first = await pending;
      assert.equal(first.status, 'WRONG_ANSWER');
      assert.equal(judged, 1, 'the duplicate must not reach the judge');
      const rows = await prisma.battleSubmission.findMany({ where: { matchId: match.id, userId: one.id } });
      assert.equal(rows.length, 1);
      assert.equal(rows[0].verdict, 'WRONG_ANSWER');
      const player = await prisma.matchPlayer.findUnique({
        where: { matchId_userId: { matchId: match.id, userId: one.id } }
      });
      assert.equal(player.submissionsUsed, 1);
      const repeat = await submitBattleSolution(prisma, { matchId: match.id, userId: one.id, sourceCode: 'same-duel-code', judge });
      assert.equal(repeat.duplicate, true);
      assert.equal(judged, 1);
      assert.deepEqual(
        await prisma.user.findUnique({ where: { id: one.id }, select: { xp: true, coins: true } }),
        xpBefore, 'duel submissions never touch learning XP or coins'
      );
    });

    await t.test('a completed duel rejects submissions and stores no extra attempt', async () => {
      const makeDuelUser = label => prisma.user.create({ data: {
        email: 'done-' + label + '-' + suffix + '@example.com', passwordHash: 'integration-test-hash',
        nickname: 'done' + label + suffix, normalizedNickname: ('done' + label + suffix).toLowerCase()
      } });
      const [solver, rival] = [await makeDuelUser('solver'), await makeDuelUser('rival')];
      const match = await createMatch(prisma, { userIds: [solver.id, rival.id], type: 'RANKED', problemId: 'algo-sort' });
      await submitBattleSolution(prisma, {
        matchId: match.id, userId: solver.id, sourceCode: 'solve-once',
        judge: async () => ({ status: 'ACCEPTED', passedCases: 1, totalCases: 1 })
      });
      const rowsBefore = await prisma.battleSubmission.count({ where: { matchId: match.id } });
      await assert.rejects(
        submitBattleSolution(prisma, { matchId: match.id, userId: solver.id, sourceCode: 'solve-twice',
          judge: async () => ({ status: 'ACCEPTED', passedCases: 1, totalCases: 1 }) }),
        // The accepted solution completed the match, so the re-submit is
        // rejected before any per-player submittedAt check.
        error => error.code === 'ACTIVE_MATCH_NOT_FOUND'
      );
      await assert.rejects(
        submitBattleSolution(prisma, { matchId: match.id, userId: rival.id, sourceCode: 'solve-late',
          judge: async () => ({ status: 'ACCEPTED', passedCases: 1, totalCases: 1 }) }),
        error => error.code === 'ACTIVE_MATCH_NOT_FOUND'
      );
      assert.equal(await prisma.battleSubmission.count({ where: { matchId: match.id } }), rowsBefore);
    });

    await t.test('forfeit and a simultaneous accepted submission settle once with one rating change', async () => {
      const makeDuelUser = label => prisma.user.create({ data: {
        email: 'race-' + label + '-' + suffix + '@example.com', passwordHash: 'integration-test-hash',
        nickname: 'race' + label + suffix, normalizedNickname: ('race' + label + suffix).toLowerCase()
      } });
      const [quitter, solver] = [await makeDuelUser('quitter'), await makeDuelUser('solver')];
      const match = await createMatch(prisma, { userIds: [quitter.id, solver.id], type: 'RANKED', problemId: 'algo-sort' });
      const xpBefore = await prisma.user.findMany({
        where: { id: { in: [quitter.id, solver.id] } }, orderBy: { id: 'asc' }, select: { xp: true, coins: true }
      });
      const results = await Promise.allSettled([
        forfeitBattleMatch(prisma, { matchId: match.id, userId: quitter.id }),
        submitBattleSolution(prisma, { matchId: match.id, userId: solver.id, sourceCode: 'race-solution',
          judge: async () => ({ status: 'ACCEPTED', passedCases: 1, totalCases: 1 }) })
      ]);
      const done = await prisma.match.findUnique({ where: { id: match.id }, include: { players: true } });
      assert.equal(done.status, 'COMPLETED');
      assert.ok([quitter.id, solver.id].includes(done.winnerId));
      assert.equal(done.players.filter(player => player.ratingDelta !== null).length, 2);
      const ratings = await prisma.rating.findMany({ where: { userId: { in: [quitter.id, solver.id] } } });
      assert.equal(ratings.reduce((sum, row) => sum + row.matchesPlayed, 0), 2, 'each player settles exactly once');
      assert.equal(ratings.reduce((sum, row) => sum + row.wins + row.losses + row.draws, 0), 2);
      assert.ok(results.filter(item => item.status === 'rejected')
        .every(item => item.reason.code === 'MATCH_ALREADY_SETTLED'), JSON.stringify(results));
      assert.ok(await prisma.battleSubmission.count({ where: { matchId: match.id, userId: solver.id } }) <= 1);
      assert.deepEqual(
        await prisma.user.findMany({ where: { id: { in: [quitter.id, solver.id] } }, orderBy: { id: 'asc' }, select: { xp: true, coins: true } }),
        xpBefore, 'duel settlement never touches learning XP or coins'
      );
    });

    await t.test('duel submission history is own-only and never stores hidden inputs', async () => {
      const makeDuelUser = label => prisma.user.create({ data: {
        email: 'history-' + label + '-' + suffix + '@example.com', passwordHash: 'integration-test-hash',
        nickname: 'history' + label + suffix, normalizedNickname: ('history' + label + suffix).toLowerCase()
      } });
      const [owner, opponent] = [await makeDuelUser('owner'), await makeDuelUser('opponent')];
      const match = await createMatch(prisma, { userIds: [owner.id, opponent.id], type: 'RANKED', problemId: 'algo-sort' });
      const hiddenArgs = 'HIDDEN_ARGS_' + suffix;
      const hiddenExpected = 'HIDDEN_EXPECTED_' + suffix;
      await submitBattleSolution(prisma, { matchId: match.id, userId: owner.id, sourceCode: 'history-code',
        judge: async () => ({
          status: 'WRONG_ANSWER', passedCases: 0, totalCases: 1, runtimeMs: 12.5, memoryBytes: 4096,
          cases: [{ position: 0, status: 'WRONG_ANSWER', timeMs: 12.5, argsJson: hiddenArgs, expectedJson: hiddenExpected }]
        }) });
      const own = await listOwnBattleSubmissions(prisma, { matchId: match.id, userId: owner.id });
      assert.equal(own.submissions.length, 1);
      assert.equal(own.submissions[0].verdict, 'WRONG_ANSWER');
      assert.equal(own.submissions[0].runtimeMs, 13);
      assert.equal(own.submissions[0].memoryBytes, 4096);
      assert.equal(own.submissions[0].cases[0].status, 'WRONG_ANSWER');
      assert.equal(own.submissions[0].cases[0].timeMs, 13);
      const serialized = JSON.stringify(own);
      assert.ok(!serialized.includes(hiddenArgs), 'hidden inputs are never stored or serialized');
      assert.ok(!serialized.includes(hiddenExpected), 'hidden expected values are never stored or serialized');
      const other = await listOwnBattleSubmissions(prisma, { matchId: match.id, userId: opponent.id });
      assert.equal(other.submissions.length, 0, 'one player cannot see the other player history');
    });

    await t.test('public API exposes starters and only sample cases; server can access hidden cases',async()=>{
      const all=await request('/problems',{auth:null});
      assert.equal(all.status,200);assert.equal(all.body.problems.length,22);
      // SQL keeps a query starter. Every other practice problem is a Codeforces-style
      // whole program: an empty editor, stdin/stdout samples, any of four languages.
      for(const p of all.body.problems){
        if(p.language==='sql'){
          assert.ok(p.starterCode.startsWith('SELECT'),'starter for '+p.id+' ('+p.language+')');
          assert.equal(p.format,'sql');
        }else{
          assert.equal(p.starterCode,'','empty starter for '+p.id);
          assert.equal(p.format,'stdio',p.id);
          assert.deepEqual(p.languages,['python','javascript','java','cpp'],p.id);
          assert.ok(p.examples.every(e=>typeof e.input==='string'&&typeof e.output==='string'),'sample text for '+p.id);
          assert.match(p.statement,/\n\n## Input\n[\s\S]+\n\n## Output\n/,'statement sections for '+p.id);
        }
        assert.equal(p.examples.length,p.id.startsWith('pack-')?2:1);
        assert.equal(Object.hasOwn(p,'testCases'),false);
        const item=await request('/problems/'+p.id,{auth:null});
        assert.equal(item.status,200);
        assert.deepEqual(item.body.problem.examples,p.examples);
        assert.equal(Object.hasOwn(item.body.problem,'testCases'),false);
        const hidden=await getJudgableProblem(prisma,p.id);
        assert.ok(hidden.testCases.length>1);
        assert.equal(Object.hasOwn(hidden,'starterCode'),false);
      }
      assert.equal((await request('/problems?topic=sorting&difficulty=EASY',{auth:null})).body.problems.length,1);
      const course=await request('/learning/courses',{auth:null});
      assert.equal(course.body.courses.find(c=>c.language==='python').topics.length,10);
      assert.equal(course.body.courses.find(c=>c.language==='sql').topics.length,1);
      assert.equal(course.body.courses.find(c=>c.id==='python-course').topics.reduce((n,topic)=>n+topic.exerciseCount,0),165);
    });
    await t.test('intro quizzes unlock the first exercise topic; wrong answers award nothing',async()=>{
      const intro=pythonLessons.slice(0,3);
      for(const lesson of intro){
        const quiz=await request(`/learning/lessons/${lesson.id}/quiz`,{method:'POST',data:{answers:quizAnswers(lesson.id)}});
        assert.equal(quiz.status,200,JSON.stringify(quiz.body));
        assert.equal(quiz.body.passed,true);
        assert.equal(quiz.body.rewarded,true);
        assert.equal(quiz.body.lessonCompleted,true);
      }
      assert.equal((await request('/users/me')).body.xp,60);
      const target=pythonLessons.find(lesson=>lesson.id==='pcc-ch02-first-program');
      const exercise=target.topic.exercises[0];
      assert.equal((await request(`/learning/lessons/${target.id}/start`,{method:'POST'})).status,200);
      const wrong=await request(`/problems/${exercise.id}/submit`,{method:'POST',data:{code:'print(0)\n'}});
      assert.equal(wrong.status,200);assert.equal(wrong.body.status,'WRONG_ANSWER');assert.equal(wrong.body.rewarded,false);
      const runtime=await request(`/problems/${exercise.id}/submit`,{method:'POST',data:{code:'raise ValueError()\n'}});
      assert.equal(runtime.body.status,'RUNTIME_ERROR');
      assert.equal((await request('/users/me')).body.xp,60);
      let progress=(await request('/learning/progress')).body.lessons.find(row=>row.lessonId===target.id);
      assert.equal(progress.state,'IN_PROGRESS');
      assert.equal(progress.quizPassed,false);
      assert.equal(progress.exercisesTotal,3);
      // The lesson only completes when the quiz is passed AND all exercises are
      // accepted, so pass it now; the reward lands but the lesson stays open.
      const quiz=await request(`/learning/lessons/${target.id}/quiz`,{method:'POST',data:{answers:quizAnswers(target.id)}});
      assert.equal(quiz.status,200,JSON.stringify(quiz.body));
      assert.equal(quiz.body.passed,true);
      assert.equal(quiz.body.rewarded,true);
      assert.equal(quiz.body.lessonCompleted,false);
      assert.equal((await request('/users/me')).body.xp,80);
      progress=(await request('/learning/progress')).body.lessons.find(row=>row.lessonId===target.id);
      assert.equal(progress.quizPassed,true);
      assert.equal(progress.state,'IN_PROGRESS');
    });
    await t.test('concurrent accepted exercise submissions give one reward and the lesson completes after all three',async()=>{
      const target=pythonLessons.find(lesson=>lesson.id==='pcc-ch02-first-program');
      const [first]=target.topic.exercises;
      const req=()=>request(`/problems/${first.id}/submit`,{method:'POST',data:{code:first.solution}});
      const responses=await Promise.all([req(),req()]);
      assert.ok(responses.every(x=>x.status===200),JSON.stringify(responses));
      assert.ok(responses.every(x=>x.body.status==='ACCEPTED'));
      assert.equal(responses.filter(x=>x.body.rewarded).length,1);
      assert.equal((await request('/users/me')).body.xp,90);
      let progress=(await request('/learning/progress')).body.lessons.find(row=>row.lessonId===target.id);
      assert.equal(progress.state,'IN_PROGRESS');
      assert.equal(progress.exercisesDone,1);
      const second=target.topic.exercises[1];
      const secondSubmit=await request(`/problems/${second.id}/submit`,{method:'POST',data:{code:second.solution}});
      assert.equal(secondSubmit.body.status,'ACCEPTED');
      progress=(await request('/learning/progress')).body.lessons.find(row=>row.lessonId===target.id);
      assert.equal(progress.state,'IN_PROGRESS');
      const third=target.topic.exercises[2];
      const thirdSubmit=await request(`/problems/${third.id}/submit`,{method:'POST',data:{code:third.solution}});
      assert.equal(thirdSubmit.body.status,'ACCEPTED');
      progress=(await request('/learning/progress')).body.lessons.find(row=>row.lessonId===target.id);
      assert.equal(progress.state,'COMPLETED');
      assert.equal(progress.exercisesDone,3);
      assert.equal((await request('/users/me')).body.xp,110);
      assert.equal(await prisma.rewardLedger.count({where:{userId:user.id,kind:'PROBLEM'}}),3);
      assert.equal(await prisma.rewardLedger.count({where:{userId:user.id,kind:'QUIZ'}}),4);
    });
    await t.test('copy mode exactness and simultaneous retries give a single reward',async()=>{
      const example=(await request('/copy-exercises/copy-if')).body.exercise;
      const send=code=>request('/copy-exercises/copy-if/submit',{method:'POST',data:{code}});
      assert.equal((await send(example.templateCode+' ')).body.isExact,false);
      const results=await Promise.all([send(example.templateCode),send(example.templateCode)]);
      assert.ok(results.every(x=>x.status===200),JSON.stringify(results));
      assert.equal(results.filter(x=>x.body.rewarded).length,1);
      assert.equal((await request('/users/me')).body.xp,115);
      assert.equal(await prisma.rewardLedger.count({where:{userId:user.id,kind:'COPY'}}),1);
    });
    await t.test('rating and battle models do not alter learning XP or coins',async()=>{
      const before=await prisma.user.findUnique({where:{id:user.id},select:{xp:true,coins:true}});
      const ratingsBefore=await prisma.rating.count();
      const rating=await prisma.rating.upsert({where:{userId:user.id},create:{userId:user.id},update:{}});
      assert.ok(rating.points > 0);
      const after=await prisma.user.findUnique({where:{id:user.id},select:{xp:true,coins:true}});
      assert.deepEqual(after,before);
      assert.equal(await prisma.rating.count(),ratingsBefore);
      const battle=await prisma.match.create({data:{type:'FRIENDLY',status:'PENDING',problemId:'algo-sort',players:{create:[{userId:user.id,seat:0}]}}});
      const afterBattle=await prisma.user.findUnique({where:{id:user.id},select:{xp:true,coins:true}});
      assert.deepEqual(afterBattle,before);
      const ratingAfter=await prisma.rating.findUnique({where:{userId:user.id}});
      assert.equal(ratingAfter.points,rating.points);
      assert.equal(battle.status,'PENDING');
    });
    await t.test('real Docker sandbox returns Accepted, Wrong Answer, Runtime Error and timeout',async t=>{
      const cases=[{argsJson:'[3]',expectedJson:'6'}];
      const run=sourceCode=>judgePython({sourceCode,functionName:'double',cases});
      assert.equal((await run('def double(n):\n    return n*2\n')).status,'ACCEPTED');
      assert.equal((await run('def double(n):\n    return 0\n')).status,'WRONG_ANSWER');
      assert.equal((await run('def double(n):\n    raise Exception()\n')).status,'RUNTIME_ERROR');
      const timed=await judgePython({sourceCode:'def hang():\n    while True: pass\n',functionName:'hang',
        cases:[{argsJson:'[]',expectedJson:'null'}],timeoutMs:1500});
      assert.equal(timed.status,'TIME_LIMIT');
      const active=await exec('docker',['ps','--filter','name=woc-judge-','--format','{{.Names}}'],{timeout:5000});
      assert.equal(active.stdout.trim(),'');
      // Verify the real CLI invocation carries every isolation flag, not the
      // source text: wrap docker with a logging shim and judge once through it.
      if(process.platform==='win32'){
        t.diagnostic('Skipping the docker-argument shim on Windows; covered by the Linux CI job.');
      }else{
        const realDocker=(await exec('sh',['-c','command -v docker'])).stdout.trim();
        const wrapperDir=await mkdtemp(join(tmpdir(),'woc-docker-args-'));
        const argLog=join(wrapperDir,'args.log');
        await writeFile(join(wrapperDir,'docker'),
          '#!/bin/sh\nfor a in "$@"; do printf \'%s\\n\' "$a"; done >> '+JSON.stringify(argLog)+'\nexec '+JSON.stringify(realDocker)+' "$@"\n',
          {mode:0o755});
        await chmod(join(wrapperDir,'docker'),0o755);
        const previousPath=process.env.PATH;
        process.env.PATH=wrapperDir+delimiter+(previousPath??'');
        try{
          assert.equal((await run('def double(n):\n    return n*2\n')).status,'ACCEPTED');
        }finally{
          if(previousPath===undefined)delete process.env.PATH;else process.env.PATH=previousPath;
        }
        const logged=(await readFile(argLog,'utf8')).split('\n');
        for(const opt of ['--network=none','--read-only','--cap-drop=ALL','--memory=128m','--memory-swap=128m','--cpus=0.5','--pids-limit=32','--label','woc.judge=1'])
          assert.ok(logged.includes(opt),'missing isolation flag '+opt);
      }
    });
    await t.test('missing Docker image causes 503 without accepted submission, reward, or winner',async()=>{
      const before=await prisma.submission.count({where:{userId:user.id}});
      const completedMatchesBefore=await prisma.match.count({where:{status:'COMPLETED'}});
      const beforeXp=(await request('/users/me')).body.xp;
      const failApp=express();
      failApp.use(express.json());
      failApp.use('/api',createProblemsRouter(prisma,makeRequireAuth(prisma),{
        judge:args=>judgeStdio({...args,image:'woc-nonexistent-image:never'})
      }));
      failApp.use(errorMiddleware);
      const otherServer=await new Promise(resolve=>{
        const srv=failApp.listen(0,'127.0.0.1',()=>resolve(srv));
      });
      try{
        const response=await fetch('http://127.0.0.1:'+otherServer.address().port+'/api/problems/pcc-ch02-first-program-1/submit',{
          method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
          body:JSON.stringify({code:'print("Hello, world!")\n# image failure run'})
        });
        assert.equal(response.status,503);
        assert.equal((await response.json()).error.code,'JUDGE_UNAVAILABLE');
      }finally{await new Promise(resolve=>otherServer.close(resolve))}
      assert.equal(await prisma.submission.count({where:{userId:user.id}}),before);
      assert.equal((await request('/users/me')).body.xp,beforeXp);
      assert.equal(await prisma.match.count({where:{status:'COMPLETED'}}),completedMatchesBefore);
    });
    await t.test('logout revokes the HTTP and Socket.IO session, progress persists after next login',async()=>{
      const before=(await request('/users/me')).body;
      const expiredToken=token;
      assert.equal((await request('/auth/logout',{method:'POST'})).status,204);
      assert.equal((await request('/users/me')).status,401);
      assert.equal(await resolveAuthSession(prisma,expiredToken),null);
      const login=await request('/auth/login',{method:'POST',auth:null,data:{
        email:user.email,password:'StrongTestPassword_123'
      }});
      assert.equal(login.status,200);token=login.body.token;
      assert.notEqual(token,expiredToken);
      const restored=(await request('/users/me')).body;
      assert.equal(restored.xp,before.xp);
      assert.equal(restored.coins,before.coins);
      // The three intro quizzes are quiz-only lessons, so passing them completes
      // them; the target lesson completes once its quiz and exercises are done.
      const completedLessons=await prisma.lessonProgress.count({where:{userId:user.id,completedAt:{not:null}}});
      assert.equal(completedLessons,4);
      assert.equal(restored.completedLessons,completedLessons);
      const session=await prisma.authSession.findFirst({where:{tokenHash:createHash('sha256').update(token).digest('hex')}});
      await prisma.authSession.update({where:{id:session.id},data:{expiresAt:new Date(Date.now()-1000)}});
      assert.equal((await request('/users/me')).status,401);
      assert.equal(await resolveAuthSession(prisma,token),null);
    });
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));
    await prisma.$disconnect();
  }
});
