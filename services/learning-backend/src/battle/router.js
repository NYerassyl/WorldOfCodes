import { Router } from 'express';
import { createHash } from 'node:crypto';
import { asyncRoute, ensureKeys, AppError } from '../lib/errors.js';
import { createFriendlyInvite, forfeitBattleMatch, getActiveMatchForUser, getLeaderboard, getMatchForUser, getMyRating, joinFriendlyInvite, markMatchReady, submitBattleSolution, touchActiveMatch } from './service.js';
import { BATTLE_LANGUAGES, publicMatchRules } from './rules.js';
import { listOwnBattleSubmissions } from './submissions.js';
import { getSpectatorMatch, listSpectatableMatches } from './spectator.js';
import { MatchmakingQueue } from './matchmaking.js';

export function createBattleRouter(prisma, auth, { queue = new MatchmakingQueue(prisma), judge, notifier, region = 'primary' } = {}) {
  const router = Router();
  const publish = event => notifier?.publish(event);
  // Browser instance labels are scoped to the verified session; never trust client
  // rating, region or latency. REST is the explicitly unmeasured pool.
  const context = (req, label = 'legacy') => {
    if (typeof label !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(label))
      throw new AppError(400, 'INVALID_CONNECTION', 'Invalid connection label');
    return { sessionId: req.auth.sessionId, connectionId: 'rest:' + createHash('sha256').update(JSON.stringify([req.auth.sessionId, label])).digest('hex'), region, pingMs: null };
  };

  // Overall or per-season ladder over ranked settlement rows only.
  router.get('/battle/leaderboard', asyncRoute(async (req, res) => {
    const season = typeof req.query.season === 'string' ? req.query.season : undefined;
    res.json(await getLeaderboard(prisma, req.query.limit, { season }));
  }));
  // Rules shown before a match starts. `language` reflects the queue/invite
  // selection (python, javascript, java or cpp); difficulty and test count are
  // filled in by each match/invite payload once the problem is selected.
  router.get('/battle/rules', (req, res, next) => {
    const requested = typeof req.query.language === 'string' ? req.query.language.trim().toLowerCase() : '';
    if (requested && !BATTLE_LANGUAGES.includes(requested)) {
      return next(new AppError(400, 'UNSUPPORTED_LANGUAGE', `Supported battle languages: ${BATTLE_LANGUAGES.join(', ')}`));
    }
    res.json(publicMatchRules({ language: requested || undefined }));
  });
  router.get('/battle/rating/me', auth, asyncRoute(async (req, res) =>
    res.json(await getMyRating(prisma, req.auth.userId))));

  router.get('/battle/state', auth, asyncRoute(async (req, res) => {
    const userId = req.auth.userId;
    const [match, queueState] = await Promise.all([
      getActiveMatchForUser(prisma, userId),
      Promise.resolve(queue.getStatus(userId))
    ]);
    res.json({ match, queue: queueState });
  }));
  // Stable presence heartbeat while the player is on the site. It makes the
  // match clock's AFK rule independent of whether a Socket.IO connection is
  // open, so a reload or another page is not a forfeit.
  router.post('/battle/activity', auth, asyncRoute(async (req, res) => {
    ensureKeys(req.body || {}, []);
    res.json({ active: await touchActiveMatch(prisma, req.auth.userId) });
  }));

  router.post('/battle/ranked/queue', auth, asyncRoute(async (req, res) => {
    const body = req.body || {};
    ensureKeys(body, ['language', 'topicSlug', 'difficulty', 'connectionId']);
    const { language, topicSlug, difficulty, connectionId } = body;
    const result = await queue.join(req.auth.userId, { ...context(req, connectionId), preferences: { language, topicSlug, difficulty } });
    res.status(result.status === 'MATCHED' ? 201 : 202).json(result);
  }));
  router.post('/battle/ranked/heartbeat', auth, asyncRoute(async (req, res) => {
    ensureKeys(req.body, ['connectionId', 'ticketId']);
    res.json(await queue.heartbeat(req.auth.userId, { ...context(req, req.body.connectionId), ticketId: req.body.ticketId }));
  }));
  router.post('/battle/ranked/disconnect', auth, asyncRoute(async (req, res) => {
    ensureKeys(req.body, ['connectionId', 'ticketId']);
    res.json(await queue.disconnect(req.auth.userId, { ...context(req, req.body.connectionId), ticketId: req.body.ticketId }));
  }));
  router.delete('/battle/ranked/queue', auth, asyncRoute(async (req, res) => {
    const { ticketId } = req.query;
    if (typeof ticketId !== 'string' || !ticketId.trim() || ticketId.length > 128)
      throw new AppError(400, 'TICKET_ID_REQUIRED', 'The exact queue ticket identity is required to leave the queue safely');
    res.json(await queue.leave(req.auth.userId, { sessionId: req.auth.sessionId, ticketId }));
  }));

  router.post('/battle/friendly', auth, asyncRoute(async (req, res) => {
    ensureKeys(req.body || {}, ['language']);
    const invite = await createFriendlyInvite(prisma, req.auth.userId, { language: req.body?.language });
    publish({ type: 'battle:invite-created', userId: req.auth.userId, matchId: invite.matchId });
    res.status(201).json(invite);
  }));
  router.post('/battle/friendly/:inviteCode/join', auth, asyncRoute(async (req, res) => {
    const match = await joinFriendlyInvite(prisma, req.auth.userId, req.params.inviteCode);
    publish({ type: 'battle:matched', match });
    res.json(match);
  }));
  router.get('/battle/matches/:matchId', auth, asyncRoute(async (req, res) =>
    res.json(await getMatchForUser(prisma, req.params.matchId, req.auth.userId))));
  // Own submission history only: the opponent's code and the hidden test data
  // are never part of this payload.
  router.get('/battle/matches/:matchId/submissions', auth, asyncRoute(async (req, res) =>
    res.json(await listOwnBattleSubmissions(prisma, { matchId: req.params.matchId, userId: req.auth.userId }))));
  // Spectator mode: read-only, ranked ACTIVE/COMPLETED matches only. There is
  // deliberately no spectator write route; submit still requires a participant.
  router.get('/battle/spectate', auth, asyncRoute(async (req, res) =>
    res.json(await listSpectatableMatches(prisma, req.query.limit))));
  router.get('/battle/spectate/:matchId', auth, asyncRoute(async (req, res) =>
    res.json(await getSpectatorMatch(prisma, req.params.matchId))));

  // Pre-match lobby: each participant presses Ready once. The server starts the
  // match (and the time limit) only when both are ready; a repeat press is
  // idempotent. The response never includes the problem id while PENDING.
  router.post('/battle/matches/:matchId/ready', auth, asyncRoute(async (req, res) => {
    const result = await markMatchReady(prisma, { matchId: req.params.matchId, userId: req.auth.userId });
    publish({ type: 'battle:lobby', match: result.match });
    res.json(result);
  }));

  // Explicit forfeit (and lobby cancellation while PENDING). An active ranked
  // match applies the abandon penalty; a cancelled lobby never changes rating.
  router.post('/battle/matches/:matchId/forfeit', auth, asyncRoute(async (req, res) => {
    ensureKeys(req.body || {}, []);
    const result = await forfeitBattleMatch(prisma, { matchId: req.params.matchId, userId: req.auth.userId });
    if (result.cancelled) {
      publish({
        type: 'battle:cancelled', matchId: req.params.matchId,
        userIds: result.match?.players?.map(player => player.userId) || []
      });
    } else {
      publish({
        type: 'match:updated', matchId: req.params.matchId,
        matchCompleted: true, winnerId: result.match?.winnerId || null, verdict: 'FORFEIT'
      });
      publish({ type: 'battle:completed', matchId: req.params.matchId, winnerId: result.match?.winnerId || null });
    }
    res.json(result);
  }));

  router.post('/battle/matches/:matchId/submit', auth, asyncRoute(async (req, res) => {
    ensureKeys(req.body, ['code']);
    const result = await submitBattleSolution(prisma, {
      matchId: req.params.matchId, userId: req.auth.userId, sourceCode: req.body.code, judge
    });
    publish({
      type: 'match:updated', matchId: req.params.matchId,
      matchCompleted: Boolean(result.matchCompleted), winnerId: result.winnerId || null, verdict: result.status
    });
    if (result.matchCompleted) publish({ type: 'battle:completed', matchId: req.params.matchId, winnerId: result.winnerId || null });
    res.json(result);
  }));
  return router;
}
