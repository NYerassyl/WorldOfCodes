// Shared measurement helpers for the isolated judges.
//
// All values are real observations taken inside the judge container. When a
// container cannot report a value (timeout, OOM kill, output overflow, compile
// failure, SQL) the field stays null instead of a guessed number.
//
// `timeMs` always excludes container startup: it starts after the runner has
// loaded and covers only the user function/query execution.
export const isMeasuredNumber = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
export const measuredMs = value => isMeasuredNumber(value) ? Math.round(value) : null;
export const measuredBytes = value => isMeasuredNumber(value) ? Math.round(value) : null;

export function buildCase(position, status, metrics = {}) {
  return {
    position,
    status,
    timeMs: measuredMs(metrics.timeMs),
    memoryBytes: measuredBytes(metrics.memoryBytes)
  };
}

/** Unjudged cases stay NOT_RUN: a failed case stops the run. */
export function skippedCases(caseResults, totalCases) {
  const rows = [...caseResults];
  for (let position = rows.length; position < totalCases; position += 1) rows.push(buildCase(position, 'NOT_RUN'));
  return rows;
}

/**
 * Runtime is the sum of measured case times, memory the peak of measured case
 * values. If nothing was measured both stay null. passedCases counts PASSED.
 */
export function finalizeVerdict(status, caseResults, totalCases) {
  const times = caseResults.map(item => item.timeMs).filter(value => value !== null);
  const memories = caseResults.map(item => item.memoryBytes).filter(value => value !== null);
  return {
    status,
    passedCases: caseResults.filter(item => item.status === 'PASSED').length,
    totalCases,
    runtimeMs: times.length ? times.reduce((sum, value) => sum + value, 0) : null,
    memoryBytes: memories.length ? Math.max(...memories) : null,
    cases: caseResults
  };
}
