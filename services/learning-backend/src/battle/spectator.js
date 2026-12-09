import { AppError } from '../lib/errors.js';

// Spectator mode is read-only. Only RANKED matches are public: a friendly
// battle is a private invitation between two people, so it is never listed and
// a spectator request for one gets the same 404 as a missing match. PENDING
// lobbies still hide their problem and CANCELLED lobbies never happened, so
// only ACTIVE and COMPLETED matches can be watched.
const SPECTATABLE = { type: 'RANKED', status: { in: ['ACTIVE', 'COMPLETED'] } };

const playerSelect = {
  userId: true, seat: true, submissionsUsed: true, verdict: true, submittedAt: true, ratingDelta: true,
  user: { select: { nickname: true, avatarUrl: true } }
};

const matchSelect = {
  id: true, status: true, winnerId: true, startedAt: true, completedAt: true, endReason: true,
  problem: { select: { title: true, difficulty: true, language: true } },
  players: { select: playerSelect, orderBy: { seat: 'asc' } }
};

const notAvailable = () => new AppError(404, 'SPECTATE_NOT_AVAILABLE', 'This match cannot be watched');

export async function listSpectatableMatches(prisma, take = 20) {
  const limit = Math.min(Math.max(Number(take) || 20, 1), 50);
  const matches = await prisma.match.findMany({
    where: SPECTATABLE, take: limit, orderBy: [{ startedAt: 'desc' }], select: matchSelect
  });
  return { matches };
}

/**
 * Submission history visible to anyone watching: verdicts, case counts and
 * measured runtime/memory as soon as they are judged. Source code stays hidden
 * while the match is ACTIVE so a spectator cannot relay it to a player; it is
 * revealed only after the match is COMPLETED. Unjudged claims are never shown.
 */
export async function getSpectatorMatch(prisma, matchId) {
  if (typeof matchId !== 'string' || !matchId || matchId.length > 128) throw notAvailable();
  const match = await prisma.match.findFirst({ where: { id: matchId, ...SPECTATABLE }, select: matchSelect });
  if (!match) throw notAvailable();
  const revealCode = match.status === 'COMPLETED';
  const rows = await prisma.battleSubmission.findMany({
    where: { matchId, judgedAt: { not: null } },
    orderBy: { submittedAt: 'asc' },
    select: {
      id: true, userId: true, language: true, verdict: true, passedCases: true, totalCases: true,
      runtimeMs: true, memoryBytes: true, submittedAt: true, sourceCode: revealCode
    }
  });
  const submissions = rows.map(row => revealCode ? row : { ...row, sourceCode: undefined });
  return { match, codeVisible: revealCode, submissions };
}
