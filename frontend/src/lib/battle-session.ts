import { t } from "./i18n";
import { ApiError } from "./api";
import * as api from "./battle-api";
import type { RankedSocketTransport } from "./battle-socket";
import type {
  BattleMatch,
  BattleStateSnapshot,
  Invite,
  MatchRules,
  PublicBattleProblem,
  Rating,
  Verdict,
} from "./battle-api";

export type BattleConnection = "connecting" | "synced" | "offline";
export type BattleQueue = "idle" | "queued" | "uncertain";
export type BattleState = {
  connection: BattleConnection;
  queue: BattleQueue;
  matchId: string | null;
  match: BattleMatch | null;
  problem: PublicBattleProblem | null;
  rating: Rating | null;
  invite: Invite | null;
  rules: MatchRules | null;
  code: string;
  verdict: Verdict | null;
  busy: string | null;
  error: string | null;
  notice: string | null;
  syncedAt: number | null;
};

type BattleApi = typeof api;
type Options = {
  userId: string;
  onExpired: () => void;
  api?: BattleApi;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  pollMs?: number;
  rankedSocket?: RankedSocketTransport;
};

const terminal = (match: BattleMatch | null) =>
  Boolean(match && !["PENDING", "ACTIVE"].includes(match.status));

const messages: Record<string, string> = {
  JUDGE_UNAVAILABLE:
    t("The judge is unavailable. No win or rating change was awarded. Try again later."),
  RATE_LIMITED: t("Too many requests. Wait a moment before trying again."),
  CANNOT_JOIN_OWN_INVITE:
    t("You cannot join your own invitation. Share the code with a friend."),
  INVITE_NOT_FOUND:
    t("This invitation code is invalid, expired, or has already been used."),
  INVITE_ALREADY_USED:
    t("This invitation has already been used. Ask your friend for a new code."),
  INVALID_INVITE: t("Enter the invitation code your friend shared with you."),
  MATCH_FULL: t("This match already has two players."),
  BATTLE_NOT_FOUND: t("This match is not available to this account."),
  ALREADY_QUEUED:
    t("You are already waiting. Cancel the queue before joining again."),
  MATCHMAKING_IN_PROGRESS:
    t("A match is being created. Wait a moment and refresh."),
  MATCH_NOT_READY: t("Both players must press Ready before the match starts."),
  LOBBY_EXPIRED: t("The ready lobby expired. No rating changed; join the queue again."),
  LOBBY_CLOSED: t("This ready lobby is no longer open."),
  MATCH_ALREADY_SETTLED: t("This match has already been settled."),
  SESSION_INVALID: t("Your session has expired. Sign in again to restore your match."),
  SUBMISSION_IN_FLIGHT: t("This exact code is still being judged. Wait for its result."),
  SUBMISSION_LIMIT_REACHED: t("You have used all your submissions in this match."),
  ALREADY_SOLVED: t("You have already solved this match."),
  MATCH_EXPIRED: t("The match time is over. This submission was not counted."),
  ACTIVE_MATCH_NOT_FOUND: t("This match is no longer active."),
  JUDGE_BUSY: t("The judge is busy. Try again in a few seconds."),
};

export function battleErrorMessage(error: unknown) {
  if (error instanceof ApiError)
    return messages[error.code] ?? (error.status === 429 ? messages.RATE_LIMITED : error.message);
  return error instanceof Error ? error.message : t("The request failed. Please try again.");
}

/**
 * REST-first Arena session. `GET /battle/state` is the authority used on mount
 * and on every poll; it returns the PENDING ready lobby as well as a started
 * match. The browser additionally stores a hint for a pending friendly
 * invitation.
 */
export class BattleSession {
  private state: BattleState = {
    connection: "connecting",
    queue: "idle",
    matchId: null,
    match: null,
    problem: null,
    rating: null,
    invite: null,
    rules: null,
    code: "",
    verdict: null,
    busy: null,
    error: null,
    notice: null,
    syncedAt: null,
  };
  private listeners = new Set<() => void>();
  private api: BattleApi;
  private active = false;
  private abort = new AbortController();
  private timer?: ReturnType<typeof setInterval>;
  private refreshing = false;
  private queueTicket: string | undefined;
  private lastHeartbeat = 0;
  private resumedTicket: string | undefined;
  private queueRevision = 0;
  private queueExpiresAt: number | undefined;
  private async maintainQueue(snapshot: BattleStateSnapshot) {
    if (snapshot.queue.status !== "QUEUED") { this.queueTicket = undefined; this.resumedTicket = undefined; return; }
    this.queueTicket = snapshot.queue.ticketId;
    if (this.options.rankedSocket && snapshot.queue.pingMs != null) {
      const socket = this.options.rankedSocket;
      if (this.resumedTicket === this.queueTicket && socket.connected()) return;
      try {
        const result = await socket.resume(this.queueTicket, this.abort.signal);
        if (result.status === "QUEUED") this.resumedTicket = result.ticketId;
      } catch (error) {
        if (!(error instanceof ApiError && ["QUEUE_TICKET_STALE", "QUEUE_CONNECTION_CLOSED"].includes(error.code))) throw error;
      }
      return;
    }
    if (Date.now() - this.lastHeartbeat < 10_000) return;
    this.lastHeartbeat = Date.now();
    try { await this.api.heartbeatRankedQueue(this.queueTicket, this.abort.signal); }
    catch (error) {
      if (!(error instanceof ApiError && error.code === "QUEUE_TICKET_STALE")) throw error;
    }
  }
  private problemId: string | null = null;
  private matchId: string | null = null;
  private preferredLanguage: NonNullable<api.MatchmakingPreferences["language"]> = "python";
  private key: string;

  constructor(private options: Options) {
    this.api = options.api ?? api;
    this.key = `worldofcodes-battle-v1:${options.userId}`;
  }

  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private update(patch: Partial<BattleState>) {
    if (!this.active) return;
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  start() {
    if (this.active) return;
    this.active = true;
    this.abort = new AbortController();
    this.options.rankedSocket?.onChange((event) => {
      this.resumedTicket = undefined;
      if (event === "ranked:timeout" && this.active && !this.matchId) this.queueTimedOut();
      if (this.active && !this.state.busy) void this.refresh();
    });
    this.refreshing = true;
    void this.restore().finally(() => { this.refreshing = false; });
    this.timer = setInterval(() => void this.refresh(), this.options.pollMs ?? 2500);
    // Match rules must be visible before the first match. A failure here only
    // hides the pre-match panel; the same rules still arrive with each match.
    void Promise.resolve(this.api.getBattleRules?.(this.abort.signal, this.preferredLanguage))
      .then(rules => { if (this.active && rules) this.update({ rules }); })
      .catch(() => {});
  }

  /** Keep the pre-match rule card on the language the player selected. */
  setPreferredLanguage = (language: api.MatchmakingPreferences["language"]) => {
    if (!language || language === this.preferredLanguage) return;
    this.preferredLanguage = language;
    if (!this.active) return;
    void Promise.resolve(this.api.getBattleRules?.(this.abort.signal, language))
      .then(rules => { if (this.active) this.update({ rules }); })
      .catch(() => {});
  };

  stop() {
    this.active = false;
    this.abort.abort();
    clearInterval(this.timer);
    this.options.rankedSocket?.close();
  }

  private readHint(): { matchId: string; invite?: Invite } | null {
    try {
      const saved = JSON.parse(this.options.storage?.getItem(this.key) ?? "null");
      return saved && typeof saved.matchId === "string" ? saved : null;
    } catch {
      return null;
    }
  }

  private persist() {
    try {
      if (this.matchId && this.state.match?.status === "PENDING") {
        this.options.storage?.setItem(
          this.key,
          JSON.stringify({ matchId: this.matchId, invite: this.state.invite }),
        );
      } else {
        this.options.storage?.removeItem(this.key);
      }
    } catch {
      /* Denied storage must not break gameplay. */
    }
  }

  private clearHint() {
    try {
      this.options.storage?.removeItem(this.key);
    } catch {
      /* ignore */
    }
  }

  private fail(error: unknown) {
    if (!this.active || this.abort.signal.aborted) return;
    if (error instanceof ApiError && error.status === 401) {
      this.abort.abort();
      clearInterval(this.timer);
      this.update({
        error: t("Your session has expired. Sign in again to restore your match."),
        connection: "offline",
        queue: "idle",
      });
      this.options.onExpired();
      return;
    }
    // Only a request that never reached the server (or a gateway in front of it)
    // means the connection is lost. A rejected action such as a used-up
    // submission limit is an answer from a live server.
    const lost = error instanceof ApiError && (error.status === 0 || error.status === 502 || error.status === 504);
    this.update({ ...(lost ? { connection: "offline" as const } : {}), error: battleErrorMessage(error) });
  }

  private applyQueue(snapshot: BattleStateSnapshot) {
    if (this.matchId) return;
    if (snapshot.queue?.status === "QUEUED") {
      this.queueExpiresAt = snapshot.queue.expiresAt ? Date.parse(snapshot.queue.expiresAt) : undefined;
      this.update({ queue: "queued" });
    } else if (snapshot.queue?.status === "NOT_QUEUED") {
      // The server may drop an expired ticket on a state read before the sweep emits.
      if (this.queueExpiresAt !== undefined && Date.now() >= this.queueExpiresAt) this.queueTimedOut();
      else this.update({ queue: "idle" });
    }
  }

  private queueTimedOut() {
    this.queueExpiresAt = undefined;
    this.queueTicket = undefined;
    this.update({ queue: "idle", notice: t("No opponent was found in time. Join the queue again.") });
  }

  private async applyMatch(match: BattleMatch) {
    const patch: Partial<BattleState> = { match };
    if (match.status === "ACTIVE") {
      patch.queue = "idle";
      patch.invite = null;
    } else if (terminal(match)) {
      patch.invite = null;
    }
    this.update(patch);
    // A PENDING lobby deliberately has no problemId: the exercise is only
    // released when both players are ready. Do not fetch a problem for it.
    const problemId = match.status === "ACTIVE" ? match.problemId : null;
    if (problemId && problemId !== this.problemId) {
      this.problemId = problemId;
      const problem = await this.api.getBattleProblem(problemId, this.abort.signal);
      if (!this.active || this.matchId !== match.id) return;
      this.update({ problem, code: this.state.code || problem.starterCode });
    }
    this.persist();
  }

  private dropMatch() {
    this.matchId = null;
    this.problemId = null;
    this.clearHint();
    this.update({
      matchId: null,
      match: null,
      problem: null,
      invite: null,
      code: "",
      verdict: null,
    });
  }

  private async loadMatch(id: string, known?: BattleMatch) {
    this.matchId = id;
    this.problemId = null;
    this.update({ matchId: id, match: known ?? null, problem: null, code: "", verdict: null, queue: "idle", notice: null });
    const match = known ?? (await this.api.getBattleMatch(id, this.abort.signal));
    if (!this.active || this.matchId !== id) return;
    await this.applyMatch(match);
  }

  private async restore() {
    try {
      const snapshot = await this.api.getBattleState(this.abort.signal);
      if (!this.active) return;
      this.applyQueue(snapshot);
      await this.maintainQueue(snapshot);
      if (snapshot.match) await this.loadMatch(snapshot.match.id, snapshot.match);
      else await this.restoreInviteHint();
      const rating = await this.api.getBattleRating(this.abort.signal);
      if (!this.active) return;
      this.update({ rating, connection: "synced", syncedAt: Date.now() });
    } catch (error) {
      this.fail(error);
    }
  }

  private async restoreInviteHint() {
    const hint = this.readHint();
    if (!hint?.matchId) return;
    try {
      const match = await this.api.getBattleMatch(hint.matchId, this.abort.signal);
      if (!this.active || this.matchId) return;
      if (match.type === "FRIENDLY" && match.status === "PENDING") {
        this.matchId = match.id;
        this.update({ matchId: match.id, match, invite: hint.invite ?? null });
      } else if (match.status === "ACTIVE") {
        await this.loadMatch(match.id, match);
      } else {
        this.clearHint();
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        this.clearHint();
        this.update({ notice: t("Your saved invitation is no longer available.") });
        return;
      }
      throw error;
    }
  }

  refresh = async () => {
    if (!this.active || this.refreshing || this.abort.signal.aborted || ["queue", "leave"].includes(this.state.busy ?? "")) return;
    this.refreshing = true;
    const signal = this.abort.signal;
    const revision = this.queueRevision;
    try {
      const snapshot = await this.api.getBattleState(signal);
      if (!this.active || revision !== this.queueRevision) return;
      this.applyQueue(snapshot);
      await this.maintainQueue(snapshot);
      const activeId = snapshot.match?.id ?? null;
      if (activeId && activeId !== this.matchId) {
        await this.loadMatch(activeId, snapshot.match ?? undefined);
      } else if (this.matchId) {
        const match = await this.api.getBattleMatch(this.matchId, signal).catch((error: unknown) => {
          if (error instanceof ApiError && error.status === 404) return null;
          throw error;
        });
        if (!this.active) return;
        if (!match) {
          if (!activeId) {
            this.update({ notice: t("This match is no longer available on the server.") });
            this.dropMatch();
          }
        } else {
          await this.applyMatch(match);
        }
      }
      if (!this.matchId || terminal(this.state.match)) {
        const rating = await this.api.getBattleRating(signal);
        if (this.active) this.update({ rating });
      }
      this.update({ connection: "synced", syncedAt: Date.now() });
    } catch (error) {
      this.fail(error);
    } finally {
      this.refreshing = false;
    }
  };

  private async action(name: string, run: () => Promise<void>) {
    if (!this.active || this.state.busy || this.abort.signal.aborted) return;
    if (name === "queue" || name === "leave") this.queueRevision++;
    this.update({ busy: name, error: null, notice: null });
    try {
      await run();
    } catch (error) {
      this.fail(error);
    } finally {
      this.update({ busy: null });
    }
  }

  joinRanked = (preferences: api.MatchmakingPreferences = {}) =>
    this.action("queue", async () => {
      if (this.matchId || this.state.queue !== "idle")
        throw new Error(t("Finish your current match or cancel the queue first."));
      let result;
      try {
        result = this.options.rankedSocket
          ? await this.options.rankedSocket.join(preferences, this.abort.signal)
          : await this.api.joinRankedQueue(this.abort.signal, preferences);
      } catch (error) {
        if (error instanceof ApiError && error.status === 0) {
          this.update({
            queue: "uncertain",
            notice:
              t("The queue answer was lost. Check your state or cancel before joining again."),
          });
        }
        throw error;
      }
      if (!this.active) return;
      if (result.status === "MATCHED") {
        await this.loadMatch(result.match.id, result.match);
      } else {
        this.queueTicket = result.ticketId;
        this.resumedTicket = this.options.rankedSocket ? result.ticketId : undefined;
        this.lastHeartbeat = Date.now();
        this.update({
          queue: "queued",
          notice: t("Waiting for an opponent. Queue tickets expire after ten minutes."),
        });
      }
    });

  leaveRanked = () =>
    this.action("leave", async () => {
      let id = this.queueTicket;
      // A lost join response cannot authorize a blind DELETE. Recover the
      // authoritative ticket (or match) first; do not cancel any other ticket.
      if (!id) {
        const snapshot = await this.api.getBattleState(this.abort.signal);
        if (!this.active) return;
        if (snapshot.match) { await this.loadMatch(snapshot.match.id, snapshot.match); return; }
        if (snapshot.queue.status !== "QUEUED") {
          this.applyQueue(snapshot);
          this.update({ queue: "idle", notice: t("No waiting ticket was found.") });
          return;
        }
        id = snapshot.queue.ticketId;
        this.queueTicket = id;
      }
      // If the socket is unavailable, exact-ticket REST cancellation is safe;
      // never retry a lost socket acknowledgement automatically.
      const result = this.options.rankedSocket?.connected()
        ? await this.options.rankedSocket.leave(id, this.abort.signal)
        : await this.api.leaveRankedQueue(this.abort.signal, id);
      if (!this.active) return;
      if (result.removed) {
        if (this.queueTicket === id) {
          this.queueTicket = undefined;
          this.resumedTicket = undefined;
          this.queueExpiresAt = undefined;
          this.update({ queue: "idle", notice: t("You have left the ranked queue.") });
        }
        return;
      }
      // A stale DELETE may return 200/removed=false. Never retry against a
      // replacement ticket or claim it was removed.
      const snapshot = await this.api.getBattleState(this.abort.signal);
      if (!this.active) return;
      this.queueTicket = snapshot.queue.status === "QUEUED" ? snapshot.queue.ticketId : undefined;
      this.applyQueue(snapshot);
      if (snapshot.match) await this.loadMatch(snapshot.match.id, snapshot.match);
      this.update({ notice: t("The requested ticket was not removed. Server state has been refreshed.") });
    });

  createInvite = (language?: api.MatchmakingPreferences["language"]) =>
    this.action("invite", async () => {
      if (this.matchId || this.state.queue !== "idle")
        throw new Error(t("Clear your current match or cancel the queue before creating an invitation."));
      const invite = await this.api.createBattleInvite(this.abort.signal, language);
      if (!this.active) return;
      this.update({ invite });
      await this.loadMatch(invite.matchId);
    });

  joinInvite = (code: string) =>
    this.action("join", async () => {
      const trimmed = code.trim();
      if (!trimmed) throw new Error(t("Enter the invitation code your friend shared with you."));
      if (this.matchId || this.state.queue !== "idle")
        throw new Error(t("Clear your current match or cancel the queue before joining an invitation."));
      const match = await this.api.joinBattleInvite(trimmed, this.abort.signal);
      if (!this.active) return;
      this.update({ invite: null });
      await this.loadMatch(match.id, match);
    });

  recoverMatch = (id: string) =>
    this.action("restore", async () => {
      if (!id.trim()) throw new Error(t("Enter a match ID."));
      if (this.state.queue !== "idle") throw new Error(t("Cancel the queue before restoring a match."));
      const match = await this.api.getBattleMatch(id.trim(), this.abort.signal);
      if (this.active) await this.loadMatch(match.id, match);
    });

  ready = () =>
    this.action("ready", async () => {
      const match = this.state.match;
      if (!match || match.status !== "PENDING" || match.players.length < 2)
        throw new Error(t("The ready lobby is not open."));
      const { match: updated } = await this.api.markBattleReady(match.id, this.abort.signal);
      if (!this.active) return;
      await this.applyMatch(updated);
    });

  submit = () =>
    this.action("submit", async () => {
      const match = this.state.match;
      if (!match || match.status !== "ACTIVE")
        throw new Error(t("This match is not active. Refresh the server state."));
      if (!this.state.code.trim() || this.state.code.length > 20000)
        throw new Error(
          t("Submit a complete solution, between 1 and 20,000 characters."),
        );
      try {
        const verdict = await this.api.submitBattleCode(match.id, this.state.code, this.abort.signal);
        if (this.matchId === match.id) this.update({ verdict });
      } finally {
        await this.refresh();
      }
    });

  forfeit = () =>
    this.action("forfeit", async () => {
      const match = this.state.match;
      if (!match || terminal(match))
        throw new Error(t("This match has already been settled."));
      let result;
      try {
        result = await this.api.forfeitBattleMatch(match.id, this.abort.signal);
      } catch (error) {
        // Another submit, the expiry sweep, or the opponent may have settled
        // the match between the last poll and this click. The server is the
        // authority; clear the stale local ACTIVE view instead of showing a
        // generic error and trapping the player in the arena.
        if (error instanceof ApiError && error.code === "MATCH_ALREADY_SETTLED") {
          this.dropMatch();
          this.update({ notice: t("This match was already settled. Returning to the arena.") });
          return;
        }
        throw error;
      }
      if (!this.active) return;
      await this.applyMatch(result.match);
      this.update({
        notice: result.cancelled
          ? t("The ready lobby was cancelled. No rating changed.")
          : match.type === "FRIENDLY"
            ? t("You surrendered. Friendly matches never change rating.")
            : t("You forfeited the match. The result and rating change are stored on the server."),
      });
      const rating = await this.api.getBattleRating(this.abort.signal);
      if (this.active) this.update({ rating });
    });

  setCode = (code: string) => this.update({ code });
  dismissError = () => this.update({ error: null });
  dismissNotice = () => this.update({ notice: null });
  reload = () => {
    if (!this.active) return;
    this.update({ connection: "connecting", error: null });
    void this.refresh();
  };
  clearMatch = () => {
    if (this.state.busy) return;
    if (this.state.match && !terminal(this.state.match)) {
      this.update({
        error: t("An unfinished match cannot be abandoned here. Keep its ID to restore it later."),
      });
      return;
    }
    this.dropMatch();
    this.update({ error: null, notice: null });
  };
}
