import { t } from "./i18n";
import { ApiError, getToken, setToken } from "./api";

export type VerdictStatus = "ACCEPTED" | "WRONG_ANSWER" | "RUNTIME_ERROR" | "TIME_LIMIT" | "MEMORY_LIMIT" | "OUTPUT_LIMIT";
export type MatchRules = {
  timeLimitMinutes: number;
  submissionLimit: number;
  readySeconds?: number;
  winnerRule: string;
  errorRule: string;
  timeoutRule: string;
  drawRule: string;
  language?: string;
  difficulty?: "EASY" | "MEDIUM" | "HARD" | null;
  testCaseCount?: number | null;
};
export type BattlePlayer = {
  userId: string;
  seat: number;
  submittedAt: string | null;
  verdict: VerdictStatus | null;
  submissionsUsed?: number;
  ready?: boolean;
  disconnected?: boolean;
  ratingDelta: number | null;
  /** Rating snapshot taken when a ranked match was created; null for friendly matches. */
  ratingBefore?: number | null;
  /** Server time of the player's last activity (state read, heartbeat, Ready, submit). */
  lastActiveAt?: string | null;
  /** While a disconnected player may still return, the server deadline for reconnecting. */
  reconnectDeadline?: string | null;
  user: { nickname: string; avatarUrl: string | null };
};
export type BattleLobby = { readySeconds: number; deadline: string | null };
export type BattleMatch = {
  id: string;
  type: "RANKED" | "FRIENDLY";
  status: "PENDING" | "ACTIVE" | "COMPLETED" | "CANCELLED" | "EXPIRED";
  /** Absent while the match is a PENDING lobby: the server withholds it until both are ready. */
  problemId?: string | null;
  winnerId: string | null;
  startedAt: string | null;
  completedAt: string | null;
  lobbyDeadline?: string | null;
  lobby?: BattleLobby | null;
  rules?: MatchRules | null;
  endReason?: "SOLVED" | "DRAW" | "FORFEIT" | "AFK" | "LOBBY_CANCELLED" | string | null;
  players: BattlePlayer[];
};
/** Only public sample cases from GET /problems/:id, never the judge's test bank. */
export type PublicBattleProblem = {
  id: string;
  lessonId: string | null;
  title: string;
  statement: string;
  language: string;
  topicSlug: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  functionName: string;
  starterCode: string;
  rewardXp: number;
  rewardCoins: number;
  examples: { args: unknown[]; expected: unknown }[];
};
export type RatingSeason = {
  id: string;
  name: string;
  startsAt: string;
  endsAt: string;
  points: number;
  matchesPlayed?: number;
  wins: number;
  losses: number;
  draws: number;
  winStreak?: number;
  bestStreak?: number;
  abandons?: number;
  rank?: string;
  league?: string;
};
export type Rating = {
  points: number;
  rank?: string;
  league?: string;
  wins: number;
  losses: number;
  draws: number;
  matchesPlayed?: number;
  winStreak?: number;
  bestStreak?: number;
  abandons?: number;
  season?: RatingSeason;
};
export type LeaderboardEntry = {
  points: number;
  wins: number;
  losses: number;
  draws: number;
  matchesPlayed?: number;
  rank: string;
  league: string;
  user: { id: string; nickname: string; avatarUrl: string | null };
};
export type LeaderboardSeason = { id: string; name: string; startsAt: string; endsAt: string };
export type Leaderboard = { season: "all" | LeaderboardSeason; items: LeaderboardEntry[] };
export type Invite = { matchId: string; inviteCode: string; expiresInSeconds: number; rules?: MatchRules | null };
export type CaseStatus = "PASSED" | "NOT_RUN" | "WRONG_ANSWER" | "RUNTIME_ERROR" | "TIME_LIMIT" | "MEMORY_LIMIT" | "OUTPUT_LIMIT";
/** One hidden test as the judge reports it: position, status and time only, never its data. */
export type CaseResult = { position: number; status: CaseStatus; timeMs: number | null };
export type Verdict = {
  status: VerdictStatus;
  passedCases: number;
  totalCases: number;
  matchCompleted: boolean;
  winnerId: string | null;
  settled?: boolean;
  submissionsUsed?: number;
  submissionsRemaining?: number;
  runtimeMs?: number | null;
  memoryBytes?: number | null;
  cases?: CaseResult[];
  /** The exact same code was already judged in this match; no attempt was used. */
  duplicate?: boolean;
};
/** The caller's own judged attempts in one match, oldest first. */
export type OwnSubmission = {
  id: string;
  language: string;
  sourceCode: string;
  verdict: VerdictStatus | null;
  runtimeMs: number | null;
  memoryBytes: number | null;
  passedCases: number | null;
  totalCases: number | null;
  submittedAt: string;
  judgedAt: string | null;
  cases: CaseResult[];
};
export type MatchmakingPreferences = { language?: "python" | "javascript" | "java" | "cpp"; topicSlug?: string | null; difficulty?: "EASY" | "MEDIUM" | "HARD" | null };
export type RankedQueueResult =
  | { status: "QUEUED"; ticketId: string; pingMs?: number | null; region?: string }
  | { status: "MATCHED"; match: BattleMatch };
export type QueueState =
  | { status: "NOT_QUEUED" }
  | { status: "QUEUED"; ticketId: string; position: number; joinedAt: string; expiresAt?: string; preferences?: MatchmakingPreferences; pingMs?: number | null; region?: string }
  | { status: "MATCHED"; matchId: string; matchType: "RANKED" | "FRIENDLY" }
  | { status: "MATCHMAKING" };
export type BattleStateSnapshot = { match: BattleMatch | null; queue: QueueState };

let baseUrl = "/api";
export function configureBattleApi(options: { baseUrl?: string }) {
  if (options.baseUrl !== undefined) baseUrl = options.baseUrl.replace(/\/$/, "");
}

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<T> {
  const token = getToken();
  const headers = new Headers({ Accept: "application/json" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 20000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal,
    });
    if (response.status === 401) setToken(null);
    if (response.status === 204) return undefined as T;
    const payload = await response.json().catch((error: unknown) => {
      if (signal.aborted) throw error;
      return null;
    });
    if (!response.ok) {
      throw new ApiError(response.status, payload?.error?.code ?? `HTTP_${response.status}`,
        payload?.error?.message ?? t("The server could not complete the request."));
    }
    return payload as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (options.signal?.aborted) throw new ApiError(0, "REQUEST_CANCELLED", t("The request was cancelled."));
    const name = (error as { name?: string })?.name;
    if (timeout.aborted || name === "TimeoutError" || name === "AbortError") {
      throw new ApiError(0, "NETWORK_TIMEOUT", t("The server did not respond. Try again."));
    }
    throw new ApiError(0, "NETWORK_ERROR", t("Cannot reach the WorldOfCodes server. Check that it is running and try again."));
  }
}

export function getBattleMatch(id: string, signal?: AbortSignal) {
  return request<BattleMatch>(`/battle/matches/${encodeURIComponent(id)}`, { signal });
}
/** Own submission history for a match: the opponent's code is never included. */
export function getOwnBattleSubmissions(id: string, signal?: AbortSignal) {
  return request<{ submissions: OwnSubmission[] }>(`/battle/matches/${encodeURIComponent(id)}/submissions`, { signal });
}
/** Press Ready in the pre-match lobby. Idempotent; the match starts when both players press. */
export function markBattleReady(id: string, signal?: AbortSignal) {
  return request<{ match: BattleMatch; activated: boolean }>(`/battle/matches/${encodeURIComponent(id)}/ready`, {
    method: "POST", signal,
  });
}
/** Authoritative recovery snapshot: the active match and queue ticket for this account. */
export function getBattleState(signal?: AbortSignal) {
  return request<BattleStateSnapshot>("/battle/state", { signal });
}
/**
 * Presence heartbeat. Safe to call on any authenticated page: the server
 * refreshes the activity timestamp of this account's ACTIVE match, if any.
 */
export function heartbeatBattleActivity(signal?: AbortSignal) {
  return request<{ active: boolean }>("/battle/activity", { method: "POST", signal });
}
export async function getBattleProblem(id: string, signal?: AbortSignal) {
  const result = await request<{ problem: PublicBattleProblem }>(`/problems/${encodeURIComponent(id)}`, { signal });
  return result.problem;
}
export function getBattleRating(signal?: AbortSignal) {
  return request<Rating>("/battle/rating/me", { signal });
}
export function getBattleLeaderboard(season: string | undefined, signal?: AbortSignal) {
  const query = season ? `?season=${encodeURIComponent(season)}` : "";
  return request<Leaderboard>(`/battle/leaderboard${query}`, { signal });
}
export type SpectatorPlayer = {
  userId: string;
  seat: number;
  submissionsUsed: number;
  verdict: VerdictStatus | null;
  submittedAt: string | null;
  ratingDelta: number | null;
  user: { nickname: string; avatarUrl: string | null };
};
export type SpectatorMatch = {
  id: string;
  status: "ACTIVE" | "COMPLETED";
  winnerId: string | null;
  startedAt: string | null;
  completedAt: string | null;
  endReason: string | null;
  problem: { title: string; difficulty: "EASY" | "MEDIUM" | "HARD"; language: string };
  players: SpectatorPlayer[];
};
export type SpectatorSubmission = {
  id: string;
  userId: string;
  language: string;
  verdict: VerdictStatus | null;
  passedCases: number | null;
  totalCases: number | null;
  runtimeMs: number | null;
  memoryBytes: number | null;
  submittedAt: string;
  /** Present only after the match is COMPLETED. */
  sourceCode?: string;
};
/** Read-only spectator mode: ranked ACTIVE/COMPLETED matches only. */
export function listSpectatableMatches(signal?: AbortSignal) {
  return request<{ matches: SpectatorMatch[] }>("/battle/spectate", { signal });
}
export function getSpectatorMatch(id: string, signal?: AbortSignal) {
  return request<{ match: SpectatorMatch; codeVisible: boolean; submissions: SpectatorSubmission[] }>(
    `/battle/spectate/${encodeURIComponent(id)}`, { signal });
}
/** Cancels a PENDING lobby or forfeits an ACTIVE match. Lobby cancel never changes rating. */
export function forfeitBattleMatch(id: string, signal?: AbortSignal) {
  return request<{ match: BattleMatch; cancelled: boolean }>(`/battle/matches/${encodeURIComponent(id)}/forfeit`, {
    method: "POST", signal,
  });
}
/** Rules shown before any match starts; problem-specific fields arrive with the match/invite. */
export function getBattleRules(signal?: AbortSignal, language?: MatchmakingPreferences["language"]) {
  const query = language ? `?language=${encodeURIComponent(language)}` : "";
  return request<MatchRules>(`/battle/rules${query}`, { signal });
}
export function createBattleInvite(signal?: AbortSignal, language?: MatchmakingPreferences["language"]) {
  return request<Invite>("/battle/friendly", { method: "POST", signal, body: language && { language } });
}
export function joinBattleInvite(code: string, signal?: AbortSignal) {
  return request<BattleMatch>(`/battle/friendly/${encodeURIComponent(code)}/join`, { method: "POST", signal });
}
// Every page runtime has its own presence identity. Do not reuse a
// sessionStorage label after a reload or a duplicated tab: the old connection
// may have been tombstoned by the durable queue.
let pageConnectionId: string | undefined;
const queueConnectionId = () => {
  if (!pageConnectionId) {
    pageConnectionId = globalThis.crypto.randomUUID?.() ??
      Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
  }
  return pageConnectionId;
};
export function joinRankedQueue(signal?: AbortSignal, preferences: MatchmakingPreferences = {}) {
  return request<RankedQueueResult>("/battle/ranked/queue", { method: "POST", signal, body: { ...preferences, connectionId: queueConnectionId() } });
}
export function heartbeatRankedQueue(ticketId: string, signal?: AbortSignal) {
  return request<QueueState>("/battle/ranked/heartbeat", { method: "POST", signal, body: { ticketId, connectionId: queueConnectionId() } });
}
export async function leaveRankedQueue(signal: AbortSignal | undefined, ticketId: string) {
  if (typeof ticketId !== "string" || !ticketId.trim() || ticketId.length > 128)
    throw new ApiError(400, "TICKET_ID_REQUIRED", t("The current queue ticket is required."));
  return request<{ status: "LEFT_QUEUE"; removed: boolean }>("/battle/ranked/queue?ticketId=" + encodeURIComponent(ticketId), { method: "DELETE", signal });
}
export function submitBattleCode(id: string, code: string, signal?: AbortSignal) {
  return request<Verdict>(`/battle/matches/${encodeURIComponent(id)}/submit`, {
    method: "POST", body: { code }, signal, timeoutMs: 60000,
  });
}
