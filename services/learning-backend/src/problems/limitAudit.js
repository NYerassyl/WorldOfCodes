const LIMIT_STATUSES = new Set(['MEMORY_LIMIT', 'OUTPUT_LIMIT', 'TIME_LIMIT']);

/**
 * Log a submission that hit a sandbox limit. The source code is never logged:
 * it is user content and may contain secrets. The user id links the event to
 * an account for abuse review.
 */
export function logLimitViolation(status, context = {}, logger = console) {
  if (!LIMIT_STATUSES.has(status)) return;
  logger.warn(JSON.stringify({
    event: 'judge_limit_violation',
    limit: status,
    userId: context.userId ?? null,
    problemId: context.problemId ?? null,
    matchId: context.matchId ?? null,
    language: context.language ?? null,
    at: new Date().toISOString()
  }));
}
