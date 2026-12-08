import { createHash } from 'node:crypto';
import { AppError, isUniqueError } from '../lib/errors.js';
import { isMeasuredNumber, measuredBytes, measuredMs } from '../problems/judgeMetrics.js';

export const BATTLE_CASE_STATUSES = ['PASSED', 'NOT_RUN', 'WRONG_ANSWER', 'RUNTIME_ERROR', 'TIME_LIMIT', 'MEMORY_LIMIT', 'OUTPUT_LIMIT'];

export const codeHashOf = sourceCode => createHash('sha256').update(sourceCode).digest('hex');

/**
 * One row per case, keyed by position. A judge that reports no per-case data
 * still yields honest NOT_RUN rows for every configured case; hidden inputs and
 * expected values are never written here.
 */
export function submissionCaseRows(verdict, totalCases) {
  const reported = Array.isArray(verdict?.cases) ? verdict.cases : [];
  const rows = [];
  for (let position = 0; position < totalCases; position += 1) {
    const item = reported.find(row => (row?.position ?? position) === position);
    rows.push({
      position,
      status: BATTLE_CASE_STATUSES.includes(item?.status) ? item.status : 'NOT_RUN',
      timeMs: measuredMs(item?.timeMs)
    });
  }
  return rows;
}

export function measuredVerdict(verdict, totalCases) {
  const cases = submissionCaseRows(verdict, totalCases);
  return {
    verdict: verdict.status,
    passedCases: Number.isInteger(verdict.passedCases) ? verdict.passedCases : cases.filter(row => row.status === 'PASSED').length,
    totalCases,
    runtimeMs: isMeasuredNumber(verdict.runtimeMs) ? Math.round(verdict.runtimeMs) : null,
    memoryBytes: measuredBytes(verdict.memoryBytes),
    cases
  };
}

/**
 * Creates the claim row before judging. The unique (matchId,userId,codeHash)
 * key is the database-level same-code guard: a duplicate request never reaches
 * the judge and never consumes an attempt. A duplicate whose judgment is still
 * running is reported as in flight.
 */
export async function claimBattleSubmission(prisma, { matchId, userId, language, sourceCode }) {
  const codeHash = codeHashOf(sourceCode);
  try {
    const submission = await prisma.battleSubmission.create({ data: { matchId, userId, language, sourceCode, codeHash } });
    return { submission, duplicate: null };
  } catch (error) {
    if (!isUniqueError(error)) throw error;
    const existing = await prisma.battleSubmission.findUnique({
      where: { matchId_userId_codeHash: { matchId, userId, codeHash } },
      include: { cases: { orderBy: { position: 'asc' } } }
    });
    if (!existing) throw error;
    if (!existing.judgedAt || !existing.verdict) {
      throw new AppError(409, 'SUBMISSION_IN_FLIGHT', 'This exact code is still being judged');
    }
    return { submission: null, duplicate: existing };
  }
}

/** Judge infrastructure failure: the claim is not a submission, so drop it. */
export async function discardBattleSubmission(prisma, submissionId) {
  await prisma.battleSubmission.deleteMany({ where: { id: submissionId, judgedAt: null } });
}

/** Persists the verdict, metrics and per-case rows atomically. */
export async function finishBattleSubmission(prisma, { submissionId, verdict, totalCases }) {
  const measured = measuredVerdict(verdict, totalCases);
  return prisma.$transaction(async tx => {
    const updated = await tx.battleSubmission.updateMany({
      where: { id: submissionId, judgedAt: null },
      data: {
        verdict: measured.verdict, runtimeMs: measured.runtimeMs, memoryBytes: measured.memoryBytes,
        passedCases: measured.passedCases, totalCases: measured.totalCases, judgedAt: new Date()
      }
    });
    if (updated.count !== 1) return null;
    if (measured.cases.length) {
      await tx.battleSubmissionCase.createMany({
        data: measured.cases.map(row => ({ submissionId, position: row.position, status: row.status, timeMs: row.timeMs }))
      });
    }
    return measured;
  });
}

export async function listOwnBattleSubmissions(prisma, { matchId, userId }) {
  const member = await prisma.matchPlayer.findUnique({
    where: { matchId_userId: { matchId, userId } }, select: { userId: true }
  });
  if (!member) throw new AppError(404, 'ACTIVE_MATCH_NOT_FOUND', 'Active battle not found');
  const submissions = await prisma.battleSubmission.findMany({
    where: { matchId, userId, judgedAt: { not: null } },
    orderBy: { submittedAt: 'asc' },
    select: {
      id: true, language: true, sourceCode: true, verdict: true, runtimeMs: true, memoryBytes: true,
      passedCases: true, totalCases: true, submittedAt: true, judgedAt: true,
      cases: { orderBy: { position: 'asc' }, select: { position: true, status: true, timeMs: true } }
    }
  });
  return { submissions };
}
