// Approved match rules. Every value shown to players before a match starts is
// read from here; the server enforces the same numbers, so the display cannot
// drift from the settlement behaviour.
export const MATCH_RULES = Object.freeze({
  timeLimitMinutes: 30,
  submissionLimit: 3,
  winnerRule: 'FASTEST_ACCEPTED',
  errorRule: 'COMPILE_RUNTIME_ERROR_COUNTS',
  timeoutRule: 'CASE_TIMEOUT_COUNTS',
  drawRule: 'BOTH_FAIL_OR_TIME_EXPIRES',
});

// Code-duel languages with a head-to-head judge. SQL stays out: it is a
// fixture-based query exercise, not a function/stdin duel.
export const BATTLE_LANGUAGES = Object.freeze(['python', 'javascript', 'java', 'cpp']);


export function matchDeadline(startedAt) {
  if (!startedAt) return null;
  const start = startedAt instanceof Date ? startedAt : new Date(startedAt);
  if (Number.isNaN(start.getTime())) return null;
  return new Date(start.getTime() + MATCH_RULES.timeLimitMinutes * 60_000);
}

export function isMatchExpired(match, now = new Date()) {
  const deadline = matchDeadline(match?.startedAt);
  return Boolean(deadline && now.getTime() >= deadline.getTime());
}

// Structured rule payload shared by REST, Socket.IO and the Arena UI.
// `testCaseCount` is a count only; case contents stay server-side.
export function publicMatchRules({ language = 'python', difficulty = null, testCaseCount = null } = {}) {
  return {
    timeLimitMinutes: MATCH_RULES.timeLimitMinutes,
    submissionLimit: MATCH_RULES.submissionLimit,
    winnerRule: MATCH_RULES.winnerRule,
    errorRule: MATCH_RULES.errorRule,
    timeoutRule: MATCH_RULES.timeoutRule,
    drawRule: MATCH_RULES.drawRule,
    language,
    difficulty,
    testCaseCount,
  };
}
