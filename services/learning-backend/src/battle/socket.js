import { performance } from 'node:perf_hooks';
import { resolveAuthSession } from '../auth/session.js';
import { MatchmakingQueue } from './matchmaking.js';
import { MATCHMAKING_POLICY } from './matchmaking-policy.js';
import { AppError } from '../lib/errors.js';
import { getMatchForUser, markMatchConnected, markMatchDisconnected, markMatchReady, restartDisconnectGrace, submitBattleSolution, sweepDisconnectedMatches, sweepExpiredLobbies, sweepExpiredMatches } from './service.js';
import { MATCH_RULES } from './rules.js';

const USER_ROOM = userId => 'user:' + userId;
const MATCH_ROOM = matchId => 'match:' + matchId;
const USER_SUBMISSION_TIMES = new Map();
const CODE_LIMIT = 20_000;

function safeAck(ack, payload) {
  if (typeof ack === 'function') { try { ack(payload); } catch { /* Ignore client callback errors. */ } }
}
function originAllowed(origin, allowlist) {
  if (!origin) return false;
  if (typeof allowlist === 'function') return Boolean(allowlist(origin));
  return Array.isArray(allowlist) && allowlist.includes(origin);
}
function publicMatch(match) {
  if (!match || typeof match !== 'object') return null;
  const pending = match.status === 'PENDING';
  return {
    id: match.id, type: match.type, status: match.status,
    // A pending lobby exposes the rule card but never the problem id: the
    // public problem endpoint would reveal the exercise before both are ready.
    ...(pending ? {} : { problemId: match.problemId }),
    winnerId: match.winnerId || null, startedAt: match.startedAt || null, completedAt: match.completedAt || null,
    lobbyDeadline: match.lobbyDeadline || null, endReason: match.endReason || null,
    lobby: match.lobby ?? (pending
      ? { readySeconds: match.rules?.readySeconds ?? MATCH_RULES.readySeconds, deadline: match.lobbyDeadline || null }
      : null),
    rules: match.rules || null,
    players: (match.players || []).map(player => ({
      userId: player.userId, seat: player.seat, submittedAt: player.submittedAt || null,
      verdict: player.verdict || null, submissionsUsed: player.submissionsUsed ?? 0,
      ready: Boolean(player.ready ?? player.readyAt),
      disconnected: Boolean(player.disconnectedAt),
      disconnectGraceAt: player.disconnectGraceAt || null,
      disconnectGraceSeconds: player.disconnectGraceAt
        ? Math.max(0, Math.ceil((new Date(player.disconnectGraceAt).getTime() - Date.now()) / 1000))
        : null,
      ratingDelta: player.ratingDelta ?? null,
      user: player.user ? { nickname: player.user.nickname, avatarUrl: player.user.avatarUrl } : undefined
    }))
  };
}

export async function attachBattleSocket(server, prisma, {
  queue = new MatchmakingQueue(prisma), cors = {},
  allowedOrigins = Array.isArray(cors.origin) ? cors.origin : [],
  ServerClass, submissionCooldownMs = 1500, judge, notifier, sweepIntervalMs = 1000, region = 'primary'
} = {}) {
  const SocketServer = ServerClass || (await import('socket.io')).Server;
  const io = new SocketServer(server, {
    cors, serveClient: true, maxHttpBufferSize: 32 * 1024,
    allowRequest: (request, callback) => callback(null, originAllowed(request.headers?.origin, allowedOrigins))
  });

  // No client has a socket yet after a restart. Re-arm the full reconnect
  // window for every ACTIVE player so a deadline from before the restart can
  // never become an immediate forfeit.
  if (typeof prisma?.match?.findMany === 'function' && typeof prisma?.matchPlayer?.updateMany === 'function') {
    try { await restartDisconnectGrace(prisma); }
    catch (error) { console.error('Battle presence restart reset failed', error?.code || 'INTERNAL_ERROR'); }
  }

  const socketsByUser = new Map();
  const register = (userId, socket) => {
    if (!socketsByUser.has(userId)) socketsByUser.set(userId, new Set());
    const sockets = socketsByUser.get(userId);
    sockets.add(socket);
    return sockets.size;
  };
  const unregister = (userId, socket) => {
    const sockets = socketsByUser.get(userId);
    if (!sockets) return 0;
    sockets.delete(socket);
    if (!sockets.size) socketsByUser.delete(userId);
    return sockets.size;
  };
  const readSession = async token => {
    const session = await resolveAuthSession(prisma, token);
    return session;
  };

  io.use(async (socket, next) => {
    try {
      const session = await readSession(socket.handshake.auth?.token);
      if (!session) return next(new Error('UNAUTHORIZED'));
      socket.data.userId = session.userId;
      socket.data.sessionId = session.sessionId;
      socket.data.sessionToken = socket.handshake.auth.token;
      return next();
    } catch { return next(new Error('UNAUTHORIZED')); }
  });

  const unsubscribe = notifier?.subscribe(event => {
    if (!event || typeof event !== 'object') return;
    if (event.type === 'battle:matched') {
      const match = publicMatch(event.match);
      if (!match) return;
      for (const player of match.players) io.to(USER_ROOM(player.userId)).emit('battle:matched', match);
      io.to(MATCH_ROOM(match.id)).emit('match:updated', { matchId: match.id, status: match.status });
    } else if (event.type === 'battle:lobby') {
      const match = publicMatch(event.match);
      if (!match) return;
      for (const player of match.players) io.to(USER_ROOM(player.userId)).emit('battle:lobby', match);
      io.to(MATCH_ROOM(match.id)).emit('battle:lobby', match);
    } else if (event.type === 'battle:cancelled') {
      const payload = { matchId: event.matchId, reason: event.reason || 'LOBBY_EXPIRED' };
      for (const userId of event.userIds || []) io.to(USER_ROOM(userId)).emit('battle:cancelled', payload);
      io.to(MATCH_ROOM(event.matchId)).emit('battle:cancelled', payload);
    } else if (event.type === 'match:updated') {
      io.to(MATCH_ROOM(event.matchId)).emit('match:updated', {
        matchId: event.matchId, matchCompleted: Boolean(event.matchCompleted),
        winnerId: event.winnerId || null, verdict: event.verdict
      });
    } else if (event.type === 'battle:completed') {
      io.to(MATCH_ROOM(event.matchId)).emit('battle:completed', { matchId: event.matchId, winnerId: event.winnerId || null });
    } else if (event.type === 'ranked:timeout') {
      io.to(USER_ROOM(event.userId)).emit('ranked:timeout', { reason: 'QUEUE_TIMEOUT' });
    }
  });

  const announceForfeits = results => {
    for (const result of results) {
      const payload = { matchId: result.matchId, winnerId: result.winnerId ?? null, reason: result.reason };
      if (notifier) notifier.publish({ type: 'battle:completed', ...payload });
      else io.to(MATCH_ROOM(result.matchId)).emit('battle:completed', payload);
    }
  };

  io.on('connection', socket => {
    const userId = socket.data.userId;
    const token = socket.data.sessionToken;
    socket.join(USER_ROOM(userId));
    // The first live socket clears a disconnect mark left by an earlier tab.
    if (register(userId, socket) === 1) {
      Promise.resolve(markMatchConnected(prisma, userId)).catch(() => {});
    }

    const sessionId = socket.data.sessionId;
    const connectionId = 'socket:' + socket.id;
    let ticketId = null;
    let measured = false;
    let closed = false;
    let pingMs = null;
    let pingStarted = null;
    const onPing = packet => { if (packet.type === 'ping') pingStarted = performance.now(); };
    const onPong = packet => {
      if (packet.type === 'pong' && pingStarted !== null) {
        pingMs = Math.max(0, Math.round(performance.now() - pingStarted));
        pingStarted = null;
      }
    };
    socket.conn?.on('packetCreate', onPing);
    socket.conn?.on('packet', onPong);
    const context = () => ({ sessionId, connectionId, ticketId, region, pingMs: measured ? pingMs : null });
    const probe = async () => {
      const start = performance.now();
      try { await socket.timeout(1500).emitWithAck('ranked:probe'); }
      catch { throw new AppError(503, 'PING_UNAVAILABLE', 'Unable to measure connection latency'); }
      if (closed) throw new AppError(409, 'QUEUE_CONNECTION_CLOSED', 'Socket disconnected');
      pingMs = Math.round(performance.now() - start);
      if (pingMs > MATCHMAKING_POLICY.maxPingMs)
        throw new AppError(409, 'PING_TOO_HIGH', 'Connection latency is above the matchmaking limit');
    };
    const attachTicket = async result => {
      ticketId = result.status === 'QUEUED' ? result.ticketId : null;
      if (closed && ticketId) {
        await queue.disconnect(userId, context());
        ticketId = null;
        throw new AppError(409, 'QUEUE_CONNECTION_CLOSED', 'Socket disconnected');
      }
    };
    const disconnectInvalidSession = () => socket.disconnect(true);

    const guard = handler => async (...args) => {
      const ack = args[args.length - 1];
      let session;
      try {
        session = await readSession(token);
      } catch {
        safeAck(ack, { ok: false, code: 'SESSION_UNAVAILABLE', message: 'Session validation is temporarily unavailable' });
        disconnectInvalidSession();
        return;
      }
      if (!session || session.userId !== userId || session.sessionId !== sessionId) {
        safeAck(ack, { ok: false, code: 'SESSION_INVALID', message: 'Session expired or revoked' });
        disconnectInvalidSession();
        return;
      }
      try {
        await handler(...args);
      } catch (error) {
        safeAck(ack, { ok: false, code: error.code || 'INTERNAL_ERROR', message: error.message || 'Battle action failed' });
      }
    };

    socket.on('ranked:join', guard(async (payload = {}, ack) => {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
          Object.keys(payload).some(key => !['language','topicSlug','difficulty','measured'].includes(key))) {
        return safeAck(ack, { ok: false, code: 'INVALID_INPUT' });
      }
      const { measured: requested = false, ...preferences } = payload;
      if (typeof requested !== 'boolean') return safeAck(ack, { ok: false, code: 'INVALID_INPUT' });
      measured = requested;
      if (measured) await probe();
      if (closed) throw new AppError(409, 'QUEUE_CONNECTION_CLOSED', 'Socket disconnected');
      const result = await queue.join(userId, { ...context(), preferences });
      await attachTicket(result);
      if (result.status === 'MATCHED') {
        const match = publicMatch(result.match);
        if (notifier) notifier.publish({ type: 'battle:matched', match });
        else if (match) for (const player of match.players) io.to(USER_ROOM(player.userId)).emit('battle:matched', match);
      }
      safeAck(ack, { ok: true, ...result });
    }));
    socket.on('ranked:leave', guard(async (payload = {}, ack) => {
      const id = payload?.ticketId;
      // A delayed or missing payload must never fall back to a newer ticket.
      if (typeof id !== 'string' || !id.trim() || id.length > 128)
        return safeAck(ack, { ok: false, code: 'TICKET_ID_REQUIRED', message: 'The exact queue ticket identity is required' });
      const result = await queue.leave(userId, { sessionId, ticketId: id });
      if (id === ticketId) ticketId = null;
      safeAck(ack, { ok: true, ...result });
    }));
    socket.on('ranked:resume', guard(async (payload = {}, ack) => {
      if (typeof payload?.ticketId !== 'string' || !payload.ticketId || payload.ticketId.length > 128 ||
          (payload.measured !== undefined && typeof payload.measured !== 'boolean'))
        return safeAck(ack, { ok: false, code: 'INVALID_INPUT' });
      measured = payload.measured === true;
      if (measured) await probe();
      const result = await queue.heartbeat(userId, { ...context(), ticketId: payload.ticketId });
      await attachTicket(result);
      safeAck(ack, { ok: true, ...result });
    }));
    let refreshing = false;
    const heartbeat = setInterval(async () => {
      if (!ticketId || refreshing) return;
      refreshing = true;
      const id = ticketId;
      try {
        const session = await readSession(token);
        if (!session || session.sessionId !== sessionId || session.userId !== userId) { disconnectInvalidSession(); return; }
        if (measured) await probe();
        if (closed || ticketId !== id) return;
        const result = await queue.heartbeat(userId, { ...context(), ticketId: id });
        if (ticketId === id && result.status !== 'QUEUED') ticketId = null;
        if (closed && result.status === 'QUEUED') await queue.disconnect(userId, { ...context(), ticketId: id });
      } catch (error) {
        if (ticketId === id && ['QUEUE_TICKET_STALE','SESSION_INVALID','QUEUE_CONNECTION_CLOSED'].includes(error?.code)) ticketId = null;
        if (ticketId === id && ['PING_UNAVAILABLE','PING_TOO_HIGH'].includes(error?.code)) {
          // Remove just this presence, not another tab or an active match.
          await queue.disconnect(userId, { ...context(), ticketId: id }).catch(() => {});
          ticketId = null;
          socket.emit('ranked:connection-lost', { code: error.code, ticketId: id });
        }
      } finally { refreshing = false; }
    }, 10_000);
    heartbeat.unref?.();

    socket.on('match:watch', guard(async (payload = {}, ack) => {
      const matchId = payload?.matchId;
      if (typeof matchId !== 'string' || !matchId || matchId.length > 128) {
        safeAck(ack, { ok: false, code: 'INVALID_MATCH_ID' }); return;
      }
      const match = await getMatchForUser(prisma, matchId, userId);
      await socket.join(MATCH_ROOM(matchId));
      safeAck(ack, { ok: true, match: publicMatch(match) });
    }));

    socket.on('match:ready', guard(async (payload = {}, ack) => {
      const matchId = payload?.matchId;
      if (typeof matchId !== 'string' || !matchId || matchId.length > 128) {
        safeAck(ack, { ok: false, code: 'INVALID_MATCH_ID' }); return;
      }
      const { match, activated } = await markMatchReady(prisma, { matchId, userId });
      const lobby = publicMatch(match);
      await socket.join(MATCH_ROOM(matchId));
      if (notifier) notifier.publish({ type: 'battle:lobby', match: lobby });
      else for (const player of lobby.players) io.to(USER_ROOM(player.userId)).emit('battle:lobby', lobby);
      safeAck(ack, { ok: true, match: lobby, activated });
    }));

    socket.on('match:submit', guard(async (payload = {}, ack) => {
      const { matchId, code } = payload || {};
      if (typeof matchId !== 'string' || !matchId || matchId.length > 128 ||
          typeof code !== 'string' || code.length < 1 || code.length > CODE_LIMIT) {
        safeAck(ack, { ok: false, code: 'INVALID_INPUT', message: 'matchId and code are required; code limit is 20000 characters' });
        return;
      }
      const previous = USER_SUBMISSION_TIMES.get(userId) || 0;
      const now = Date.now();
      if (now - previous < submissionCooldownMs) {
        safeAck(ack, { ok: false, code: 'RATE_LIMITED', message: 'Please wait before submitting again' }); return;
      }
      USER_SUBMISSION_TIMES.set(userId, now);
      try {
        const result = await submitBattleSolution(prisma, { matchId, userId, sourceCode: code, judge });
        safeAck(ack, { ok: true, result });
        const update = {
          type: 'match:updated', matchId, matchCompleted: Boolean(result.matchCompleted),
          winnerId: result.winnerId || null, verdict: result.status
        };
        if (notifier) notifier.publish(update);
        else io.to(MATCH_ROOM(matchId)).emit('match:updated', {
          matchId, matchCompleted: update.matchCompleted, winnerId: update.winnerId, verdict: update.verdict
        });
        if (result.matchCompleted) {
          const completed = { type: 'battle:completed', matchId, winnerId: result.winnerId || null };
          if (notifier) notifier.publish(completed);
          else io.to(MATCH_ROOM(matchId)).emit('battle:completed', { matchId, winnerId: completed.winnerId });
        }
      } catch (error) {
        if (error.code === 'JUDGE_UNAVAILABLE' || error.status >= 500) USER_SUBMISSION_TIMES.delete(userId);
        throw error;
      }
    }));

    socket.on('disconnect', () => {
      closed = true;
      clearInterval(heartbeat);
      socket.conn?.off('packetCreate', onPing);
      socket.conn?.off('packet', onPong);
      unregister(userId, socket);
      // Only the last socket counts as disconnected; another tab keeps the
      // player online. This starts the persisted reconnect grace, and a
      // reconnect or Worker heartbeat cancels it.
      if (!socketsByUser.has(userId)) {
        Promise.resolve(markMatchDisconnected(prisma, userId)).catch(() => {});
      }
      if (ticketId) Promise.resolve(queue.disconnect(userId, context())).catch(() => {});
    });
  });

  const announceMatches = matches => {
    for (const match of matches) {
      const payload = publicMatch(match);
      if (!payload) continue;
      if (notifier) notifier.publish({ type: 'battle:matched', match: payload });
      else for (const player of payload.players) io.to(USER_ROOM(player.userId)).emit('battle:matched', payload);
    }
  };
  // Tell players whose queue ticket expired without a match that they timed out.
  const announceTimeouts = userIds => {
    for (const userId of userIds || []) {
      if (notifier) notifier.publish({ type: 'ranked:timeout', userId });
      else io.to(USER_ROOM(userId)).emit('ranked:timeout', { reason: 'QUEUE_TIMEOUT' });
    }
  };
  let sweepTimer = null;
  if (sweepIntervalMs > 0 && typeof queue.sweep === 'function') {
    let sweeping = false;
    sweepTimer = setInterval(async () => {
      if (sweeping) return;
      sweeping = true;
      try {
        const swept = await queue.sweep();
        const matches = Array.isArray(swept) ? swept : swept.matches;
        announceMatches(matches);
        if (!Array.isArray(swept)) announceTimeouts(swept.timedOut);
      } catch (error) {
        console.error('Battle sweep failed', error?.code || 'INTERNAL_ERROR');
      }
      // Ready lobbies whose 60-second window ended are cancelled without a
      // rating change. Runs on every instance; the conditional PENDING ->
      // CANCELLED update makes duplicate sweeps harmless. The persisted
      // deadline means a restart resumes the same window.
      try {
        const cancelledLobbies = await sweepExpiredLobbies(prisma);
        for (const lobby of cancelledLobbies) {
          if (notifier) notifier.publish({ type: 'battle:cancelled', matchId: lobby.matchId, userIds: lobby.userIds });
          else for (const userId of lobby.userIds) io.to(USER_ROOM(userId)).emit('battle:cancelled',
            { matchId: lobby.matchId, reason: 'LOBBY_EXPIRED' });
        }
      } catch (error) {
        console.error('Battle lobby sweep failed', error?.code || 'INTERNAL_ERROR');
      }
      // Matches past the advertised time limit settle as a draw. Isolated from
      // the queue sweep so neither failure silences the other.
      try {
        const expired = await sweepExpiredMatches(prisma);
        for (const matchId of expired) {
          if (notifier) notifier.publish({ type: 'battle:completed', matchId, winnerId: null });
          else io.to(MATCH_ROOM(matchId)).emit('battle:completed', { matchId, winnerId: null });
        }
      } catch (error) {
        console.error('Battle time-limit sweep failed', error?.code || 'INTERNAL_ERROR');
      }
      // Reconnect windows that ended settle immediately, without waiting for
      // the 30-minute limit. The same persisted deadline is used after restart.
      try {
        announceForfeits(await sweepDisconnectedMatches(prisma));
      } catch (error) {
        console.error('Battle disconnect sweep failed', error?.code || 'INTERNAL_ERROR');
      }
      finally { sweeping = false; }
    }, sweepIntervalMs);
    if (typeof sweepTimer.unref === 'function') sweepTimer.unref();
  }

  io.on('close', () => {
    if (sweepTimer) clearInterval(sweepTimer);
    if (typeof unsubscribe === 'function') unsubscribe();
  });
  return io;
}
