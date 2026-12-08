// Approved match rules. Every value shown to players before a match starts is
// read from here; the server enforces the same numbers, so the display cannot
// drift from the settlement behaviour.
// Test/staging may shorten limits for E2E runs; production keeps 30/3.
function envInt(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

export const MATCH_RULES = Object.freeze({
  timeLimitMinutes: envInt('BATTLE_TIME_LIMIT_MINUTES', 30, 1, 120),
  submissionLimit: envInt('BATTLE_SUBMISSION_LIMIT', 3, 1, 10),
  readySeconds: envInt('BATTLE_LOBBY_SECONDS', 60, 1, 600),
  winnerRule: 'FASTEST_ACCEPTED',
  errorRule: 'COMPILE_RUNTIME_ERROR_COUNTS',
  timeoutRule: 'CASE_TIMEOUT_COUNTS',
  drawRule: 'BOTH_FAIL_OR_TIME_EXPIRES',
});

// How long both players have to press Ready after the pair is formed (or the
// invited friend joins). Persisted on Match.lobbyDeadline so a restart resumes
// the same countdown instead of granting a fresh one.
export const LOBBY_READY_TTL_MS = MATCH_RULES.readySeconds * 1000;

// Code-duel languages with a head-to-head judge. SQL stays out: it is a
// fixture-based query exercise, not a function/stdin duel.
export const BATTLE_LANGUAGES = Object.freeze(['python', 'javascript', 'java', 'cpp']);

// A pending attempt is a lease, not a permanent marker: if the judging process
// dies, its marker expires after this budget and the sweep releases it. Must be
// longer than the judge's worst case (Java allows 20 s per case, up to 40 cases).
export const PENDING_ATTEMPT_TTL_MS = envInt('BATTLE_PENDING_ATTEMPT_TTL_MINUTES', 20, 1, 120) * 60_000;

// AFK is about a player being unseen, not about a socket lifetime: a reload or
// a short trip to another page must not forfeit someone who is still present.
// Activity is persisted on state reads, heartbeats, socket connections, Ready
// presses and submissions. At expiry only zero submissions AND no activity for
// this window count as AFK.
export const AFK_INACTIVITY_MINUTES = envInt('BATTLE_AFK_INACTIVITY_MINUTES', 10, 2, 120);
export const AFK_INACTIVITY_MS = AFK_INACTIVITY_MINUTES * 60_000;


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
    readySeconds: MATCH_RULES.readySeconds,
    winnerRule: MATCH_RULES.winnerRule,
    errorRule: MATCH_RULES.errorRule,
    timeoutRule: MATCH_RULES.timeoutRule,
    drawRule: MATCH_RULES.drawRule,
    language,
    difficulty,
    testCaseCount,
  };
}
