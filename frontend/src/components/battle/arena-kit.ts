import { t } from "../../lib/i18n";
import type { BattleMatch, BattlePlayer, CaseStatus, VerdictStatus } from "../../lib/battle-api";

/**
 * Pure helpers for the Arena. Everything here is display logic: results,
 * ratings and verdicts always come from the server.
 */

/** Same thresholds as services/learning-backend/src/battle/ranks.js; a test keeps them equal. */
export const LEAGUES = [
  { name: "Bronze", min: 0, color: "#d8925e" },
  { name: "Silver", min: 1100, color: "#c9d1e4" },
  { name: "Gold", min: 1250, color: "#ffc94a" },
  { name: "Platinum", min: 1400, color: "#72e3d2" },
  { name: "Diamond", min: 1550, color: "#7cbcff" },
  { name: "Master", min: 1700, color: "#c690ff" },
  { name: "Grandmaster", min: 1850, color: "#ff6584" },
] as const;
export type League = (typeof LEAGUES)[number];

const LEAGUE_LABEL: Record<string, string> = {
  Bronze: t("Bronze"),
  Silver: t("Silver"),
  Gold: t("Gold"),
  Platinum: t("Platinum"),
  Diamond: t("Diamond"),
  Master: t("Master"),
  Grandmaster: t("Grandmaster"),
};
export const leagueLabel = (name: string) => LEAGUE_LABEL[name] ?? name;

export function leagueFor(points: number): League {
  let current: League = LEAGUES[0];
  for (const league of LEAGUES) if (points >= league.min) current = league;
  return current;
}

/** Position inside the current league band, for the progress bar to the next league. */
export function leagueProgress(points: number) {
  const league = leagueFor(points);
  const next = LEAGUES[LEAGUES.indexOf(league) + 1] ?? null;
  const ratio = next ? Math.min(1, Math.max(0, (points - league.min) / (next.min - league.min))) : 1;
  return { league, next, ratio, toNext: next ? Math.max(0, next.min - points) : 0 };
}

export const LANGUAGES = {
  python: { name: "Python", file: "solution.py", tag: "PY" },
  javascript: { name: "JavaScript", file: "solution.js", tag: "JS" },
  java: { name: "Java", file: "Solution.java", tag: "JAVA" },
  cpp: { name: "C++", file: "solution.cpp", tag: "C++" },
} as const;
export type LanguageId = keyof typeof LANGUAGES;
export const languageOf = (id?: string | null) => LANGUAGES[(id ?? "python") as LanguageId] ?? LANGUAGES.python;

export const DIFFICULTY_LABEL: Record<string, string> = {
  EASY: t("Easy"),
  MEDIUM: t("Medium"),
  HARD: t("Hard"),
};

const VERDICT_LABEL: Record<VerdictStatus, string> = {
  ACCEPTED: t("Accepted"),
  WRONG_ANSWER: t("Wrong answer"),
  RUNTIME_ERROR: t("Runtime error"),
  TIME_LIMIT: t("Time limit"),
  MEMORY_LIMIT: t("Memory limit"),
  OUTPUT_LIMIT: t("Output limit"),
};
export const verdictLabel = (verdict?: VerdictStatus | null) =>
  verdict ? VERDICT_LABEL[verdict] ?? verdict.replaceAll("_", " ") : t("No submission yet");

const VERDICT_HINT: Record<VerdictStatus, string> = {
  ACCEPTED: t("Every hidden test passed."),
  WRONG_ANSWER: t("Your answer differs from the expected one on a hidden test."),
  RUNTIME_ERROR: t("Your code crashed or did not compile on a hidden test."),
  TIME_LIMIT: t("A hidden test ran past the time limit. Look for a faster approach."),
  MEMORY_LIMIT: t("Your code used more memory than allowed."),
  OUTPUT_LIMIT: t("Your code printed or returned too much output."),
};
export const verdictHint = (verdict: VerdictStatus) => VERDICT_HINT[verdict] ?? "";

const CASE_LABEL: Record<CaseStatus, string> = {
  PASSED: t("Passed"),
  NOT_RUN: t("Not run"),
  WRONG_ANSWER: t("Wrong answer"),
  RUNTIME_ERROR: t("Runtime error"),
  TIME_LIMIT: t("Time limit"),
  MEMORY_LIMIT: t("Memory limit"),
  OUTPUT_LIMIT: t("Output limit"),
};
export const caseLabel = (status: CaseStatus) => CASE_LABEL[status] ?? status;

export type Tone = "pass" | "hit" | "idle";
export const verdictTone = (verdict?: VerdictStatus | null): Tone =>
  !verdict ? "idle" : verdict === "ACCEPTED" ? "pass" : "hit";

const pad = (value: number) => String(value).padStart(2, "0");

/** Remaining time, rounded up so the clock shows 00:00 only when time is really over. */
export function formatClock(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

/** Elapsed time, rounded down. */
export function formatElapsed(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

export function formatBytes(bytes?: number | null) {
  if (bytes == null) return null;
  if (bytes < 1024 * 1024) return t("{0} KB", Math.max(1, Math.round(bytes / 1024)));
  return t("{0} MB", (bytes / (1024 * 1024)).toFixed(1));
}

export function formatMs(ms?: number | null) {
  return ms == null ? null : t("{0} ms", Math.round(ms));
}

export const initialOf = (nickname?: string) => (nickname?.trim()[0] ?? "?").toUpperCase();

export type Presence =
  | { state: "online" }
  | { state: "away"; seconds: number }
  | { state: "unstable" }
  | { state: "reconnecting"; seconds: number }
  | { state: "unknown" };

/**
 * Opponent presence from server timestamps. The opponent's last activity is
 * compared with this player's own last activity (both server clock), so a
 * wrong device clock cannot make a present opponent look absent.
 */
export function presenceOf(player: BattlePlayer, reference: BattlePlayer | undefined, nowMs: number): Presence {
  if (player.reconnectDeadline) {
    const left = Date.parse(player.reconnectDeadline) - nowMs;
    if (Number.isFinite(left) && left > 0) return { state: "reconnecting", seconds: Math.ceil(left / 1000) };
  }
  const last = player.lastActiveAt ? Date.parse(player.lastActiveAt) : Number.NaN;
  if (Number.isFinite(last)) {
    const own = reference?.lastActiveAt ? Date.parse(reference.lastActiveAt) : Number.NaN;
    const gap = Math.max(0, Math.round(((Number.isFinite(own) ? own : nowMs) - last) / 1000));
    if (gap >= 90) return { state: "away", seconds: gap };
    if (player.disconnected && gap >= 8) return { state: "unstable" };
    return { state: "online" };
  }
  return player.disconnected ? { state: "unstable" } : { state: "unknown" };
}

export function presenceLabel(presence: Presence) {
  switch (presence.state) {
    case "online":
      return t("Online");
    case "away":
      return t("Away for {0} min", Math.max(1, Math.floor(presence.seconds / 60)));
    case "unstable":
      return t("Connection unstable");
    case "reconnecting":
      return t("Reconnecting · {0}s", presence.seconds);
    default:
      return t("In the match");
  }
}

export type Outcome = "victory" | "defeat" | "draw" | "cancelled" | "expired";

export function matchOutcome(match: BattleMatch, userId: string): Outcome {
  if (match.status === "CANCELLED") return "cancelled";
  if (match.status === "EXPIRED") return "expired";
  if (!match.winnerId) return "draw";
  return match.winnerId === userId ? "victory" : "defeat";
}

const OUTCOME_TITLE: Record<Outcome, string> = {
  victory: t("Victory"),
  defeat: t("Defeat"),
  draw: t("Draw"),
  cancelled: t("Cancelled"),
  expired: t("Expired"),
};
export const outcomeTitle = (outcome: Outcome) => OUTCOME_TITLE[outcome];

export function matchDuration(match: BattleMatch) {
  if (!match.startedAt || !match.completedAt) return null;
  const ms = Date.parse(match.completedAt) - Date.parse(match.startedAt);
  return Number.isFinite(ms) && ms >= 0 ? formatElapsed(ms) : null;
}

/** One sentence that says why the match ended the way it did, from this player's side. */
export function explainResult(match: BattleMatch, userId: string, submissionLimit: number) {
  const me = match.players.find((player) => player.userId === userId);
  const opponent = match.players.find((player) => player.userId !== userId);
  const rival = opponent?.user.nickname ?? t("Your opponent");
  const duration = matchDuration(match);
  const won = match.winnerId === userId;
  if (match.status === "CANCELLED" || match.endReason === "LOBBY_CANCELLED")
    return t("The ready check ended before both players were ready. No rating changed.");
  if (match.status === "EXPIRED") return t("The invitation expired before anyone joined.");
  switch (match.endReason) {
    case "SOLVED":
      if (won)
        return duration
          ? t("You solved it first in {0}, using {1} of {2} submissions.", duration, me?.submissionsUsed ?? 1, submissionLimit)
          : t("You solved it first.");
      return duration
        ? t("{0} solved it first in {1}. The first accepted solution wins.", rival, duration)
        : t("{0} solved it first. The first accepted solution wins.", rival);
    case "FORFEIT":
      return won ? t("{0} surrendered, so the win is yours.", rival) : t("You surrendered, so {0} takes the win.", rival);
    case "AFK":
      if (!match.winnerId)
        return t("Both players stayed inactive without submitting. No winner, and both took the inactivity penalty.");
      return won
        ? t("{0} went inactive without a single submission, so the win is yours.", rival)
        : t("You were inactive without a single submission for too long, so {0} wins.", rival);
    case "DRAW":
      return match.players.length === 2 && match.players.every((player) => (player.submissionsUsed ?? 0) >= submissionLimit)
        ? t("Both players used all {0} submissions without an accepted solution.", submissionLimit)
        : t("Time ran out before anyone solved the problem.");
    default:
      if (!match.winnerId) return t("No accepted solution, so the match is a draw.");
      return won ? t("Your solution was accepted first.") : t("{0} was accepted first.", rival);
  }
}
