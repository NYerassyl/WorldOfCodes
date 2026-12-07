import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchmakingQueue } from '../src/battle/matchmaking.js';
import { commonPreferences, orderedOpponents } from '../src/battle/matchmaking-policy.js';

function matcher(expected, actual) {
  if (expected === undefined) return true;
  if (expected === null) return actual === null;
  if (expected instanceof Date) return actual instanceof Date && actual.getTime() === expected.getTime();
  if (Array.isArray(expected)) return expected.includes(actual);
  if (typeof expected !== 'object' || expected === null) return expected === actual;
  if (expected.gt !== undefined && !(actual > expected.gt)) return false;
  if (expected.gte !== undefined && !(actual >= expected.gte)) return false;
  if (expected.lt !== undefined && !(actual < expected.lt)) return false;
  if (expected.lte !== undefined && !(actual <= expected.lte)) return false;
  if (expected.in && !expected.in.includes(actual)) return false;
  if (expected.not !== undefined && matcher(expected.not, actual)) return false;
  if (expected.some !== undefined) return Array.isArray(actual) && actual.some(row => matcher(expected.some, row));
  if (expected.OR && !expected.OR.some(part => matcher(part, actual))) return false;
  for (const [key, value] of Object.entries(expected)) {
    if (['gt','gte','lt','lte','in','not','some','OR'].includes(key)) continue;
    if (!matcher(value, actual?.[key])) return false;
  }
  return true;
}

function clone(value) {
  if (value instanceof Date) return new Date(value);
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) => [k, clone(v)]));
  return value;
}

function createDatabase() {
  let state = {
    users: new Set(['alice','bob','carol']),
    sessions: [
      ...['alice','bob','carol'].map(userId => ({ id: 'session-' + userId, userId, revokedAt: null, expiresAt: new Date(Date.now()+60_000) }))
    ],
    ratings: new Map(),
    tickets: new Map(),
    presences: new Map(),
    reservations: new Map(),
    matchPlayers: [],
    matches: new Map(),
    invites: [],
    problems: [{ id:'problem-python', language:'python', isPublished:true, topicSlug:'arrays', difficulty:'EASY', lessonId:null }]
  };

  function delegate(list, key, snapshotState) {
    const rowsWithRelations = () => [...list.values ? list.values() : list].map(row => {
      if (key === 'tickets') return { ...row, presences: [...snapshotState.presences.values()].filter(p => p.ticketId === row.id) };
      if (key === 'reservations') return { ...row, match: snapshotState.matches.get(row.matchId) };
      return row;
    });
    const api = {
      findUnique: async ({where}) => rowsWithRelations().find(row =>
        Object.entries(where).every(([k,v]) => row[k] === v)) || null,
      findFirst: async ({where}) => rowsWithRelations().find(row => matcher(where,row)) || null,
      findMany: async ({where, orderBy, distinct} = {}) => {
        let rows = rowsWithRelations().filter(row => matcher(where,row));
        if (orderBy) {
          const terms = Array.isArray(orderBy) ? orderBy : [orderBy];
          rows.sort((a,b) => {
            for (const term of terms) for (const [field,direction] of Object.entries(term)) {
              const av=a[field], bv=b[field];
              const cmp=av instanceof Date ? av-bv : av < bv ? -1 : av > bv ? 1 : 0;
              if (cmp) return direction === 'desc' ? -cmp : cmp;
            }
            return 0;
          });
        }
        if (distinct?.length) {
          const seen=new Set();
          rows=rows.filter(row => { const k=distinct.map(field=>row[field]).join('|'); if(seen.has(k))return false;seen.add(k);return true; });
        }
        return rows.map(clone);
      },
      count: async ({where} = {}) => [...list.values ? list.values() : list].filter(row => matcher(where,row)).length,
      create: async ({data}) => {
        const row=clone(data);
        if (key === 'tickets') {
          if ([...list.values()].some(x=>x.userId===row.userId)) { const e=new Error('unique');e.code='P2002';throw e; }
          list.set(row.id,row);
        } else if (key === 'presences') {
          if (list.has(row.connectionId)) { const e=new Error('unique');e.code='P2002';throw e; }
          list.set(row.connectionId,row);
        } else if (key === 'reservations') {
          if (list.has(row.userId)) { const e=new Error('unique');e.code='P2002';throw e; }
          list.set(row.userId,row);
        } else if (key === 'matches') {
          row.id ||= 'match-' + (list.size+1);
          const nested=row.players?.create || [];
          delete row.players;
          list.set(row.id,row);
          for (const player of nested) snapshotState.matchPlayers.push({matchId:row.id,...clone(player)});
          return {...clone(row), players:nested.map(clone)};
        } else if (key === 'invites') list.push(row);
        else list.push(row);
        return clone(row);
      },
      update: async ({where,data}) => {
        const row=[...list.values ? list.values() : list].find(x=>matcher(where,x));
        if(!row) {const e=new Error('missing');e.code='P2025';throw e;}
        Object.assign(row,clone(data)); return clone(row);
      },
      updateMany: async ({where,data}) => {
        let count=0;
        for(const row of [...list.values ? list.values() : list]) if(matcher(where,row)){Object.assign(row,clone(data));count++;}
        return {count};
      },
      delete: async ({where}) => {
        const row=[...list.values ? list.values() : list].find(x=>matcher(where,x));
        if(!row){const e=new Error('missing');e.code='P2025';throw e;}
        if(key==='tickets'){list.delete(row.id);for(const [id,p] of snapshotState.presences)if(p.ticketId===row.id)snapshotState.presences.delete(id);}
        else if(key==='presences')list.delete(row.connectionId);
        else if(key==='reservations')list.delete(row.userId);
        else if(key==='matches')list.delete(row.id);
        else {const i=list.indexOf(row);if(i>=0)list.splice(i,1);}
        return clone(row);
      },
      deleteMany: async ({where} = {}) => {
        let count=0;
        for(const row of [...list.values ? list.values() : list]) if(matcher(where,row)){
          if(key==='tickets'){list.delete(row.id);for(const [id,p] of snapshotState.presences)if(p.ticketId===row.id)snapshotState.presences.delete(id);}
          else if(key==='presences')list.delete(row.connectionId);
          else if(key==='reservations')list.delete(row.userId);
          else {const i=list.indexOf(row);if(i>=0)list.splice(i,1);}
          count++;
        }
        return {count};
      },
      upsert: async ({where,create,update}) => {
        let row=rowsWithRelations().find(x=>matcher(where,x));
        if(row){
          const stored=[...list.values ? list.values() : list].find(x=>matcher(where,x));
          Object.assign(stored,clone(update)); return clone(stored);
        }
        return api.create({data:create});
      },
      aggregate: async ({where}) => {
        const rows=[...list.values ? list.values() : list].filter(row=>matcher(where,row));
        const dates=rows.map(r=>r.expiresAt).filter(Boolean);
        return {_max:{expiresAt:dates.length?new Date(Math.max(...dates.map(d=>d.getTime()))):null}};
      }
    };
    return api;
  }

  function buildClient(snapshot) {
    const methods={};
    const client={
      authSession: {
        findFirst: async ({where}) => snapshot.sessions.find(row=>matcher(where,row)) || null,
        findMany: async ({where}) => snapshot.sessions.filter(row=>matcher(where,row)).map(clone)
      },
      rating: {
        findUnique: async ({where}) => snapshot.ratings.has(where.userId)?{userId:where.userId,points:snapshot.ratings.get(where.userId)}:null,
        upsert: async ({where,create}) => { if(!snapshot.ratings.has(where.userId))snapshot.ratings.set(where.userId,create.points??1000); return {userId:where.userId,points:snapshot.ratings.get(where.userId)}; }
      },
      problem: { findMany: async ({where}) => snapshot.problems.filter(p=>p.isPublished && p.language===where.language && p.testCases?.length!==0 && (!where.topicSlug||p.topicSlug===where.topicSlug) && (!where.difficulty||p.difficulty===where.difficulty)).map(p=>({id:p.id})) },
      matchQueueTicket: delegate(snapshot.tickets,'tickets',snapshot),
      matchQueuePresence: delegate(snapshot.presences,'presences',snapshot),
      matchReservation: delegate(snapshot.reservations,'reservations',snapshot),
      matchPlayer: {
        findFirst: async ({where}) => snapshot.matchPlayers.find(p=>matcher(where,{...p,match:snapshot.matches.get(p.matchId)})) || null
      },
      friendBattle: delegate(snapshot.invites,'invites',snapshot),
      match: {
        create: async ({data,select}) => {
          const row={id:'match-'+(snapshot.matches.size+1),...clone(data)};
          const players=row.players?.create||[]; delete row.players;
          snapshot.matches.set(row.id,row);
          for(const p of players)snapshot.matchPlayers.push({matchId:row.id,...clone(p)});
          return {...clone(row),players:players.map(p=>({...clone(p),user:{nickname:p.userId,avatarUrl:null}}))};
        },
        findUnique: async ({where}) => snapshot.matches.get(where.id)||null,
        updateMany: async ({where,data}) => {const row=snapshot.matches.get(where.id);if(row&&matcher(where,row)){Object.assign(row,clone(data));return {count:1};}return {count:0};}
      },
      $queryRaw: async (_strings, id) => [{ id: id ?? 'row-lock' }]
    };
    client.$transaction=async callback=>{
      const working=clone(snapshot);
      // Rehydrate maps/sets lost by plain-object cloning.
      working.users=new Set(snapshot.users);
      working.ratings=new Map(snapshot.ratings);
      working.tickets=new Map([...snapshot.tickets].map(([k,v])=>[k,clone(v)]));
      working.presences=new Map([...snapshot.presences].map(([k,v])=>[k,clone(v)]));
      working.reservations=new Map([...snapshot.reservations].map(([k,v])=>[k,clone(v)]));
      working.matches=new Map([...snapshot.matches].map(([k,v])=>[k,clone(v)]));
      working.sessions=snapshot.sessions.map(clone);
      working.matchPlayers=snapshot.matchPlayers.map(clone);
      working.invites=snapshot.invites.map(clone);
      const tx=buildClient(working);
      const value=await callback(tx);
      snapshot.users.clear(); for (const value of working.users) snapshot.users.add(value);
      for (const key of ['ratings','tickets','presences','reservations','matches']) {
        snapshot[key].clear(); for (const [id,value] of working[key]) snapshot[key].set(id,value);
      }
      for (const key of ['sessions','matchPlayers','invites']) snapshot[key].splice(0,snapshot[key].length,...working[key]);
      return value;
    };
    return client;
  }
  const prisma=buildClient(state);
  return {prisma,getState:()=>state};
}

function context(userId, connectionId, overrides={}) {
  return {sessionId:'session-'+userId,connectionId,region:'eu-west',pingMs:32,
    preferences:{language:'python',topicSlug:'arrays',difficulty:'EASY'},...overrides};
}

test('queue join persists a durable ticket that a new queue instance can recover', async () => {
  const {prisma,getState}=createDatabase();
  const first=new MatchmakingQueue(prisma);
  const queued=await first.join('alice',context('alice','tab-a'));
  assert.equal(queued.status,'QUEUED');
  assert.equal(getState().tickets.size,1);
  const recovered=new MatchmakingQueue(prisma);
  const status=await recovered.getStatus('alice');
  assert.equal(status.status,'QUEUED');
  assert.equal(status.ticketId,queued.ticketId);
  assert.ok(status.expiresAt);
});

test('a second tab reuses the unique user ticket and gets an independent presence lease', async () => {
  const {prisma,getState}=createDatabase();
  const queue=new MatchmakingQueue(prisma);
  const first=await queue.join('alice',context('alice','tab-a'));
  const second=await queue.join('alice',context('alice','tab-b'));
  assert.equal(second.ticketId,first.ticketId);
  assert.equal(getState().tickets.size,1);
  assert.equal(getState().presences.size,2);
});

test('disconnecting one tab leaves the other tab present; final disconnect gets grace', async () => {
  const {prisma,getState}=createDatabase();
  const queue=new MatchmakingQueue(prisma);
  const ticket=await queue.join('alice',context('alice','tab-a'));
  await queue.join('alice',context('alice','tab-b'));
  const one=await queue.disconnect('alice',{ticketId:ticket.ticketId,sessionId:'session-alice',connectionId:'tab-a'});
  assert.equal(one.status,'OTHER_TAB_CONNECTED');
  assert.equal(getState().tickets.get(ticket.ticketId).disconnectAt,null);
  const last=await queue.disconnect('alice',{ticketId:ticket.ticketId,sessionId:'session-alice',connectionId:'tab-b'});
  assert.equal(last.status,'DISCONNECT_GRACE');
  assert.ok(getState().tickets.get(ticket.ticketId).disconnectAt instanceof Date);
});

test('heartbeat is bound to exact user, session and ticket identity', async () => {
  const {prisma}=createDatabase();
  const queue=new MatchmakingQueue(prisma);
  const ticket=await queue.join('alice',context('alice','tab-a'));
  await assert.rejects(queue.heartbeat('alice',{ticketId:ticket.ticketId,sessionId:'session-bob',connectionId:'tab-a'}),e=>e.code==='SESSION_INVALID');
  const result=await queue.heartbeat('alice',{ticketId:ticket.ticketId,sessionId:'session-alice',connectionId:'tab-a'});
  assert.equal(result.status,'QUEUED');
});

test('leave requires session identity and cannot remove another session ticket', async () => {
  const {prisma,getState}=createDatabase();
  const queue=new MatchmakingQueue(prisma);
  const ticket=await queue.join('alice',context('alice','tab-a'));
  await assert.rejects(queue.leave('alice'),e=>e.code==='SESSION_ID_REQUIRED');
  await assert.rejects(queue.leave('alice',{sessionId:'session-bob'}),e=>e.code==='TICKET_ID_REQUIRED');
  const stale=await queue.leave('alice',{sessionId:'session-bob',ticketId:ticket.ticketId});
  assert.equal(stale.removed,false);
  assert.equal(getState().tickets.size,1);
  const removed=await queue.leave('alice',{sessionId:'session-alice',ticketId:ticket.ticketId});
  assert.equal(removed.removed,true);
  assert.equal(getState().tickets.size,0);
});

test('revoked exact AuthSession is removed during queue sweep', async () => {
  const {prisma,getState}=createDatabase();
  const queue=new MatchmakingQueue(prisma);
  await queue.join('alice',context('alice','tab-a'));
  getState().sessions[0].revokedAt=new Date();
  await queue.sweep();
  assert.equal(getState().tickets.size,0);
});

test('queue policy chooses only compatible tickets and respects both preferences', () => {
  const now=Date.now();
  const base={userId:'a',ticketId:'a',rating:1000,joinedAt:now-65_000,language:'python',topicSlug:'arrays',
    difficulty:'EASY',region:'eu-west',pingMs:32};
  const compatible={...base,userId:'b',ticketId:'b',pingMs:70};
  const wrongRegion={...compatible,userId:'c',ticketId:'c',region:'us-east'};
  const wrongTopic={...compatible,userId:'d',ticketId:'d',topicSlug:'graphs'};
  assert.ok(commonPreferences(base,compatible,now));
  assert.equal(commonPreferences(base,wrongRegion,now),null);
  assert.equal(commonPreferences(base,wrongTopic,now),null);
  assert.equal(orderedOpponents([wrongRegion,wrongTopic,compatible],base,now)[0].userId,'b');
});

test('expired queue tickets are removed by the sweeper', async () => {
  const {prisma,getState}=createDatabase();
  const queue=new MatchmakingQueue(prisma);
  const ticket=await queue.join('alice',context('alice','tab-a'));
  const row=getState().tickets.get(ticket.ticketId);
  row.expiresAt=new Date(Date.now()-1);
  await queue.sweep();
  assert.equal(getState().tickets.size,0);
});

test('queue sweep reports timed-out tickets so the socket can notify them', async () => {
  const {prisma,getState}=createDatabase();
  const queue=new MatchmakingQueue(prisma);
  const ticket=await queue.join('alice',context('alice','tab-a'));
  getState().tickets.get(ticket.ticketId).expiresAt=new Date(Date.now()-1);
  const { matches, timedOut }=await queue.sweep();
  assert.deepEqual(matches,[]);
  assert.deepEqual(timedOut,['alice']);
  assert.equal(getState().tickets.size,0);
});
