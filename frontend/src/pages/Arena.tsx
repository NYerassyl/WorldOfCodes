import { t } from "../lib/i18n";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { useAuth, getToken, setToken } from "../lib/auth";
import { BattleSession, type BattleConnection, type BattleState } from "../lib/battle-session";
import { createRankedSocket, battleServerOrigin } from "../lib/battle-socket";
import { configureBattleApi } from "../lib/battle-api";
import type { BattleMatch, MatchmakingPreferences } from "../lib/battle-api";
import { Editor, Icon } from "../components/UI";
import { statementSections } from "../lib/learning-api";
import { DIFFICULTY_LABEL, formatElapsed, languageOf, presenceOf, verdictLabel } from "../components/battle/arena-kit";
import { useNow, useOnline, usePrevious, usePulse, useReducedMotion } from "../components/battle/arena-fx";
import { FightCard } from "../components/battle/ArenaParts";
import { ArenaHud, RoundIntro } from "../components/battle/ArenaHud";
import { ArenaLobby, InviteTicket } from "../components/battle/ArenaLobby";
import { ReadyCheck } from "../components/battle/ReadyCheck";
import { MatchResult } from "../components/battle/MatchResult";
import { LiveVerdict, SubmissionHistory, bestProgress, useOwnSubmissions } from "../components/battle/SubmissionPanel";
import "@fontsource-variable/unbounded";
import "../components/battle/battle.css";
import "../components/battle/arena.css";

export default function Arena({ friendly = false }: { friendly?: boolean }) {
  const auth = useAuth();
  const token = getToken();
  if (auth.status === "loading")
    return (
      <div className="arena is-gate">
        <p className="arena-lead">{t("Restoring your session…")}</p>
      </div>
    );
  if (auth.status !== "authenticated" || !auth.user || !token)
    return (
      <div className="arena is-gate">
        <section className="arena-gate">
          <span className="arena-brand-mark is-large">
            <Icon name={friendly ? "friends" : "duel"} />
          </span>
          <span className="arena-kicker">{friendly ? t("FRIENDLY BATTLE") : t("DUEL ARENA")}</span>
          <h1 className="arena-display arena-gate-title">{t("Sign in to enter the arena.")}</h1>
          <p className="arena-lead">
            {t("Your account connects you to live matchmaking and your saved battle results. Learning XP and coins stay separate from battle rating.")}
          </p>
          <div className="arena-gate-actions">
            <a className="arena-btn arena-btn--xl" href="#profile">
              {t("Go to account")}
            </a>
            {auth.status === "unavailable" && (
              <button className="arena-btn arena-btn--ghost" onClick={() => void auth.retry()}>
                {t("Retry session")}
              </button>
            )}
          </div>
        </section>
      </div>
    );
  return <BattleRuntime key={`${auth.user.id}:${token}`} friendly={friendly} userId={auth.user.id} nickname={auth.user.nickname} />;
}

const battleLanguage = (id?: string) => languageOf(id);
const draftKey = (matchId: string) => `worldofcodes-battle-draft:${matchId}`;
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function BattleRuntime({ friendly, userId, nickname }: { friendly: boolean; userId: string; nickname: string }) {
  const { retry } = useAuth();
  const [session, setSession] = useState<BattleSession | null>(null);
  useEffect(() => {
    let storage: Storage | null = null;
    try {
      storage = localStorage;
    } catch {
      /* Private browsing may deny storage. */
    }
    const origin = battleServerOrigin();
    configureBattleApi({ baseUrl: origin + "/api" });
    const next = new BattleSession({
      userId,
      storage,
      rankedSocket: createRankedSocket(origin),
      onExpired: () => {
        setToken(null);
        void retry();
      },
    });
    setSession(next);
    next.start();
    return () => next.stop();
  }, [userId, retry]);
  return session ? (
    <BattleView session={session} friendly={friendly} userId={userId} nickname={nickname} />
  ) : (
    <div className="arena is-gate">
      <p className="arena-lead">{t("Connecting to the arena…")}</p>
    </div>
  );
}

type Phase = "lobby" | "restoring" | "invite" | "ready" | "live" | "result";

function phaseOf(state: BattleState): Phase {
  const { match } = state;
  if (!state.matchId) return "lobby";
  if (!match) return "restoring";
  if (match.status === "PENDING") return match.players.length < 2 ? "invite" : "ready";
  if (match.status === "ACTIVE") return "live";
  return "result";
}

function ArenaTopbar({
  friendly,
  phase,
  match,
  connection,
  onRetry,
}: {
  friendly: boolean;
  phase: Phase;
  match: BattleMatch | null;
  connection: BattleConnection;
  onRetry: () => void;
}) {
  const title =
    phase === "live" || phase === "ready" || phase === "result"
      ? match?.type === "FRIENDLY"
        ? t("A friendly rivalry.")
        : t("The arena is yours.")
      : friendly
        ? t("Better with a rival.")
        : t("Meet your next challenge.");
  return (
    <div className={`arena-topbar${phase === "live" ? " is-compact" : ""}`}>
      <div className="arena-brand">
        <span className="arena-brand-mark">
          <Icon name={friendly ? "friends" : "duel"} />
        </span>
        <div>
          <span className="arena-kicker">{friendly ? t("FRIENDLY BATTLE") : t("DUEL ARENA")}</span>
          <h1 className="arena-title">{title}</h1>
        </div>
      </div>
      <div className="arena-topbar-side">
        {match && (
          <span className="arena-matchid">
            {t("Match ID:")} <code className="battle-id">{match.id}</code>
          </span>
        )}
        <div className={`arena-conn is-${connection}`} role="status">
          <span className="arena-conn-dot" aria-hidden="true" />
          {connection === "synced" ? t("Synced with server") : connection === "connecting" ? t("Syncing…") : t("Server connection lost")}
          {connection !== "synced" && (
            <button className="arena-text-link" onClick={onRetry}>
              {t("Retry")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Reconnect banner: offline device, lost server connection, then a short "reconnected" confirmation. */
function ConnectionBanner({ connection, live, onRetry }: { connection: BattleConnection; live: boolean; onRetry: () => void }) {
  const online = useOnline();
  const previous = usePrevious(connection);
  const [back, setBack] = useState(false);
  useEffect(() => {
    if (previous !== "offline" || connection !== "synced") return;
    setBack(true);
    const timer = setTimeout(() => setBack(false), 2800);
    return () => clearTimeout(timer);
  }, [connection, previous]);
  if (!online)
    return (
      <div className="arena-banner is-lost" role="alert">
        <span className="arena-spinner" aria-hidden="true" />
        <span>
          {live
            ? t("You are offline. Your match keeps running on the server; reconnect before the clock runs out.")
            : t("You are offline. Reconnect to the internet to keep playing.")}
        </span>
      </div>
    );
  if (connection === "offline")
    return (
      <div className="arena-banner is-lost" role="alert">
        <span className="arena-spinner" aria-hidden="true" />
        <span>
          {live
            ? t("Connection to the server lost. Your match keeps running; reconnecting automatically…")
            : t("Connection to the server lost. Reconnecting automatically…")}
        </span>
        <button className="arena-btn arena-btn--ghost arena-btn--sm" onClick={onRetry}>
          {t("Reconnect now")}
        </button>
      </div>
    );
  if (back)
    return (
      <div className="arena-banner is-back" role="status">
        <Icon name="check" />
        <span>{t("Reconnected. Your match state is up to date.")}</span>
      </div>
    );
  return null;
}

type FeedEvent = { id: number; at: number; tone: "you" | "rival" | "hit" | "pass" | "info" | "warn"; text: string };

/** Match log built from successive server snapshots; nothing here is client-decided. */
function useMatchFeed(match: BattleMatch, userId: string, connection: BattleConnection, limitMinutes: number) {
  const now = useNow(1000);
  const [events, setEvents] = useState<FeedEvent[]>([]);
  const counter = useRef(0);
  const seen = useRef<{ mine: number; theirs: number; presence: string; connection: BattleConnection; warned: number } | null>(null);
  const push = useCallback((tone: FeedEvent["tone"], text: string, at = Date.now()) => {
    counter.current += 1;
    const id = counter.current;
    setEvents((list) => [{ id, at, tone, text }, ...list].slice(0, 10));
  }, []);
  const me = match.players.find((player) => player.userId === userId);
  const rival = match.players.find((player) => player.userId !== userId);
  const rivalName = rival?.user.nickname ?? t("Your opponent");
  const presence = rival ? presenceOf(rival, me, now).state : "unknown";
  const start = match.startedAt ? Date.parse(match.startedAt) : Number.NaN;
  const left = Number.isFinite(start) ? start + limitMinutes * 60_000 - now : Number.POSITIVE_INFINITY;
  useEffect(() => {
    const mine = me?.submissionsUsed ?? 0;
    const theirs = rival?.submissionsUsed ?? 0;
    const previous = seen.current;
    if (!previous) {
      push("info", t("Match started. Good luck!"), Number.isFinite(start) ? start : Date.now());
      if (theirs > 0) push("rival", t("{0} has already used {1} submissions.", rivalName, theirs));
      seen.current = { mine, theirs, presence, connection, warned: left <= 60_000 ? 1 : left <= 300_000 ? 5 : 0 };
      return;
    }
    if (mine > previous.mine)
      push(me?.verdict === "ACCEPTED" ? "pass" : "hit", t("You submitted: {0}.", verdictLabel(me?.verdict)));
    if (theirs > previous.theirs)
      push(rival?.verdict === "ACCEPTED" ? "pass" : "rival", t("{0} submitted: {1}.", rivalName, verdictLabel(rival?.verdict)));
    if (presence !== previous.presence) {
      if (presence === "away" || presence === "unstable" || presence === "reconnecting")
        push("warn", t("{0} seems to have lost the connection.", rivalName));
      else if (presence === "online" && previous.presence !== "unknown") push("info", t("{0} is back.", rivalName));
    }
    if (connection !== previous.connection) {
      if (connection === "offline") push("warn", t("Your connection to the server dropped."));
      else if (connection === "synced" && previous.connection === "offline") push("info", t("You are reconnected."));
    }
    let warned = previous.warned;
    if (left <= 300_000 && left > 60_000 && warned === 0) {
      push("warn", t("5 minutes left."));
      warned = 5;
    }
    if (left <= 60_000 && left > 0 && warned !== 1) {
      push("warn", t("1 minute left!"));
      warned = 1;
    }
    seen.current = { mine, theirs, presence, connection, warned };
  }, [me?.submissionsUsed, rival?.submissionsUsed, me?.verdict, rival?.verdict, presence, connection, left, push, rivalName, start]);
  return { events, start };
}

function MatchFeed({ match, userId, connection, limitMinutes }: { match: BattleMatch; userId: string; connection: BattleConnection; limitMinutes: number }) {
  const { events, start } = useMatchFeed(match, userId, connection, limitMinutes);
  return (
    <section className="arena-panel arena-feed" aria-label={t("Match log")}>
      <h3 className="arena-panel-title">{t("Match log")}</h3>
      <ol className="arena-feed-list" aria-live="polite">
        {events.map((event) => (
          <li key={event.id} className={`tone-${event.tone}`}>
            <span className="arena-feed-time arena-mono">{Number.isFinite(start) ? formatElapsed(event.at - start) : "··:··"}</span>
            <span>{event.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function SurrenderDialog({
  open,
  ranked,
  rival,
  busy,
  onConfirm,
  onClose,
}: {
  open: boolean;
  ranked: boolean;
  rival: string;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="arena-dialog"
      aria-labelledby="arena-surrender-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="arena-dialog-body">
        <span className="arena-kicker is-danger">{t("SURRENDER")}</span>
        <h2 id="arena-surrender-title" className="arena-display">
          {t("Give up this match?")}
        </h2>
        <p>
          {ranked
            ? t("{0} wins, and you lose rating with an extra penalty for leaving.", rival)
            : t("{0} wins. Friendly matches never change rating.", rival)}
        </p>
        <div className="arena-dialog-actions">
          <button className="arena-btn" autoFocus onClick={onClose}>
            {t("Keep playing")}
          </button>
          <button className="arena-btn arena-btn--danger" disabled={busy} onClick={onConfirm}>
            {busy ? t("Surrendering…") : t("Surrender")}
          </button>
        </div>
      </div>
    </dialog>
  );
}

const startedRecently = (startedAt: string | null) => {
  const start = startedAt ? Date.parse(startedAt) : Number.NaN;
  return Number.isFinite(start) && Date.now() - start < 6000;
};

function LiveMatch({
  state,
  session,
  userId,
  fromReady,
}: {
  state: BattleState;
  session: BattleSession;
  userId: string;
  fromReady: boolean;
}) {
  const match = state.match as BattleMatch;
  const { problem, busy } = state;
  // Practice problems are whole programs (stdin → stdout); older ones call a function.
  const wholeProgram = Boolean(problem && (problem.functionName === "" || problem.language === "cpp"));
  const reduced = useReducedMotion();
  const rules = match.rules ?? state.rules;
  const me = match.players.find((player) => player.userId === userId);
  const rival = match.players.find((player) => player.userId !== userId);
  const limit = rules?.submissionLimit ?? 3;
  const used = me?.submissionsUsed ?? 0;
  const left = Math.max(0, limit - used);
  const judging = busy === "submit";
  const canSubmit = Boolean(
    problem && !busy && !me?.submittedAt && left > 0 && state.code.trim() && state.code.length <= 20000,
  );
  const { items, available } = useOwnSubmissions(match.id, `${used}:${state.verdict?.submissionsUsed ?? "-"}`);
  const progress = bestProgress(items, state.verdict);
  const [intro, setIntro] = useState(() => !reduced && (fromReady || startedRecently(match.startedAt)));
  const closeIntro = useCallback(() => setIntro(false), []);
  const hitKey = state.verdict && state.verdict.status !== "ACCEPTED" && !state.verdict.duplicate ? state.verdict : null;
  const shaking = usePulse(hitKey, 520) && Boolean(hitKey);
  const [surrender, setSurrender] = useState(false);

  // Keep a draft per match so a reload or a lost tab does not wipe the solution.
  const restored = useRef(false);
  useEffect(() => {
    if (!problem || restored.current) return;
    restored.current = true;
    try {
      for (let index = localStorage.length - 1; index >= 0; index -= 1) {
        const key = localStorage.key(index);
        if (key?.startsWith("worldofcodes-battle-draft:") && key !== draftKey(match.id)) localStorage.removeItem(key);
      }
      const saved = localStorage.getItem(draftKey(match.id));
      if (saved && saved !== state.code && state.code === problem.starterCode) session.setCode(saved);
    } catch {
      /* Storage may be denied; the editor still works. */
    }
  }, [problem, match.id, session, state.code]);
  useEffect(() => {
    if (!problem) return;
    const timer = setTimeout(() => {
      try {
        if (state.code && state.code !== problem.starterCode) localStorage.setItem(draftKey(match.id), state.code);
      } catch {
        /* ignore */
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [state.code, problem, match.id]);

  const submit = () => {
    if (canSubmit) void session.submit();
  };
  const onShortcut = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.stopPropagation();
      submit();
    }
  };
  const loadCode = (code: string) => {
    if (state.code.trim() && state.code !== code && !window.confirm(t("Replace the code in the editor with this attempt?"))) return;
    session.setCode(code);
  };
  return (
    <div className={`arena-live${shaking ? " is-shaking" : ""}`}>
      {intro && <RoundIntro me={me} opponent={rival} onDone={closeIntro} />}
      <ArenaHud match={match} userId={userId} rules={rules} progress={progress} myHit={shaking} />
      <div className="arena-grid">
        <section className="arena-panel arena-problem" aria-busy={!problem}>
          {problem ? (
            <>
              <div className="arena-problem-head">
                <span className={`arena-difficulty level-${problem.difficulty.toLowerCase()}`}>
                  {DIFFICULTY_LABEL[problem.difficulty] ?? problem.difficulty}
                </span>
                <span className="arena-tag">{battleLanguage(problem.language).name}</span>
              </div>
              <h2 className="arena-problem-title">{t(problem.title)}</h2>
              {(() => {
                const sections = statementSections(problem.statement);
                return (
                  <>
                    <p className="arena-statement">{t(sections.legend)}</p>
                    {sections.input && (
                      <>
                        <h3 className="arena-panel-title">{t("Input")}</h3>
                        <p className="arena-statement">{t(sections.input)}</p>
                      </>
                    )}
                    {sections.output && (
                      <>
                        <h3 className="arena-panel-title">{t("Output")}</h3>
                        <p className="arena-statement">{t(sections.output)}</p>
                      </>
                    )}
                  </>
                );
              })()}
              <h3 className="arena-panel-title">{t("Public examples")}</h3>
              {problem.examples.map((sample, index) => (
                <div className="arena-example" key={index}>
                  <span className="arena-example-no arena-mono">#{index + 1}</span>
                  <pre>
                    {wholeProgram
                      ? t("Input:\n{0}\nExpected output:\n{1}", String(sample.args), String(sample.expected))
                      : `${t("Arguments:")} ${JSON.stringify(sample.args)}\n${t("Returns:")} ${JSON.stringify(sample.expected)}`}
                  </pre>
                </div>
              ))}
              <p className="arena-note">
                {wholeProgram ? (
                  t("Write a complete {0} program: read from standard input and print the answer to standard output.", battleLanguage(problem.language).name)
                ) : (
                  <>
                    {t("Write the complete")} <code>{problem.functionName}</code> {battleLanguage(problem.language).name}{" "}
                    {problem.language === "java" ? t("method inside class Solution") : t("function")}
                    {t(". Return the result, do not read stdin.")}
                  </>
                )}{" "}
                {t("Hidden tests stay on the server.")}
              </p>
              <details className="arena-rules-mini">
                <summary>{t("Match rules")}</summary>
                <FightCard rules={rules} language={problem.language} difficulty={problem.difficulty} />
              </details>
            </>
          ) : (
            <>
              <h2 className="arena-problem-title">{t("Loading the problem…")}</h2>
              <p className="arena-note">{t("The starter function comes from the public problem API.")}</p>
              <button className="arena-btn arena-btn--ghost" onClick={session.reload}>
                {t("Retry problem")}
              </button>
            </>
          )}
        </section>
        <section
          className="arena-panel arena-code battle-solution"
          aria-label={t("{0} solution", battleLanguage(problem?.language).name)}
          onKeyDownCapture={onShortcut}
        >
          <Editor
            title={`${battleLanguage(problem?.language).file} · ${battleLanguage(problem?.language).name}`}
            value={state.code}
            onChange={session.setCode}
            placeholder={wholeProgram ? t("Write a full program. It reads standard input and prints to standard output.") : t("Loading the server starter function…")}
            smartEditing
            language={problem?.language ?? "python"}
          />
          <div className="arena-submitbar">
            <div className="arena-pips" aria-hidden="true">
              {Array.from({ length: limit }, (_, index) => (
                <span key={index} className={index < left ? "is-on" : ""} />
              ))}
            </div>
            <span className="arena-submit-meta">
              {left === 1 ? t("1 submission left") : t("{0} submissions left", left)}
              <span className="arena-submit-chars">{t("{0} / 20,000 characters", state.code.length.toLocaleString())}</span>
            </span>
            <button className="arena-btn arena-btn--xl arena-submit" disabled={!canSubmit} onClick={submit}>
              {judging ? t("Judging…") : problem?.language === "cpp" ? t("Submit program") : t("Submit solution")}
              <kbd>{isMac ? "⌘ ↵" : "Ctrl ↵"}</kbd>
            </button>
          </div>
          <LiveVerdict judging={judging} verdict={state.verdict} testCount={rules?.testCaseCount ?? 0} submissionsLeft={left} />
        </section>
      </div>
      <div className="arena-grid arena-grid--lower">
        {available ? (
          <SubmissionHistory items={items} startedAt={match.startedAt} canLoad={!busy} onLoad={loadCode} />
        ) : (
          <span />
        )}
        <MatchFeed match={match} userId={userId} connection={state.connection} limitMinutes={rules?.timeLimitMinutes ?? 30} />
      </div>
      <div className="arena-danger-row">
        <button className="arena-btn arena-btn--danger-ghost" disabled={Boolean(busy)} onClick={() => setSurrender(true)}>
          <Icon name="close" />
          {busy === "forfeit" ? t("Surrendering…") : t("Surrender")}
        </button>
        <span className="arena-note">{t("Surrendering ends the match at once and gives your opponent the win.")}</span>
        <button className="arena-text-link" onClick={session.reload}>
          {t("Refresh server state")}
        </button>
      </div>
      <SurrenderDialog
        open={surrender}
        ranked={match.type === "RANKED"}
        rival={rival?.user.nickname ?? t("Your opponent")}
        busy={busy === "forfeit"}
        onClose={() => setSurrender(false)}
        onConfirm={() => {
          setSurrender(false);
          void session.forfeit();
        }}
      />
    </div>
  );
}

function BattleView({
  session,
  friendly,
  userId,
  nickname,
}: {
  session: BattleSession;
  friendly: boolean;
  userId: string;
  nickname: string;
}) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { match, busy } = state;
  const phase = phaseOf(state);
  const previousPhase = usePrevious(phase);
  const reduced = useReducedMotion();
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (previousPhase === undefined || previousPhase === phase || phase === "lobby") return;
    stage.current?.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
  }, [phase, previousPhase, reduced]);
  const rules = match?.rules ?? state.invite?.rules ?? state.rules ?? null;

  useEffect(() => {
    if (phase !== "result" || !match) return;
    try {
      localStorage.removeItem(draftKey(match.id));
    } catch {
      /* ignore */
    }
  }, [phase, match]);

  const cancelLobby = () => {
    if (window.confirm(t("Cancel this ready lobby? No rating changes."))) void session.forfeit();
  };
  const playAgain = () => {
    if (!match) return;
    const language = (match.rules?.language ?? "python") as NonNullable<MatchmakingPreferences["language"]>;
    const type = match.type;
    session.clearMatch();
    if (type === "FRIENDLY") void session.createInvite(language);
    else void session.joinRanked({ language });
  };

  return (
    <div ref={stage} className={`arena is-${phase} ${friendly ? "is-friendly" : "is-ranked"}`}>
      <ArenaTopbar friendly={friendly} phase={phase} match={match} connection={state.connection} onRetry={session.reload} />
      <ConnectionBanner connection={state.connection} live={phase === "live"} onRetry={session.reload} />
      {state.error && (
        <div className="arena-toast is-error" role="alert">
          <span>{state.error}</span>
          <button onClick={session.dismissError} aria-label={t("Dismiss battle error")}>
            <Icon name="close" />
          </button>
        </div>
      )}
      {state.notice && (
        <div className="arena-toast is-info" role="status">
          <span>{state.notice}</span>
          <button onClick={session.dismissNotice} aria-label={t("Dismiss")}>
            <Icon name="close" />
          </button>
        </div>
      )}
      {phase === "lobby" && <ArenaLobby friendly={friendly} state={state} session={session} nickname={nickname} />}
      {phase === "restoring" && (
        <section className="arena-panel arena-restoring" aria-busy="true">
          <span className="arena-spinner" aria-hidden="true" />
          <h2 className="arena-display">{t("Restoring the server match…")}</h2>
          <p className="arena-note">
            {t("Match ID:")} <code className="battle-id">{state.matchId}</code>
          </p>
          <div className="arena-row">
            <button className="arena-btn" onClick={session.reload}>
              {t("Retry match")}
            </button>
            <button className="arena-text-link" disabled={Boolean(busy)} onClick={session.clearMatch}>
              {t("Clear unavailable saved reference")}
            </button>
          </div>
        </section>
      )}
      {phase === "invite" && match && <InviteTicket match={match} invite={state.invite} busy={busy} onCancel={() => void session.forfeit()} />}
      {phase === "ready" && match && (
        <ReadyCheck match={match} userId={userId} rules={rules} busy={busy} onReady={() => void session.ready()} onCancel={cancelLobby} />
      )}
      {phase === "live" && match && <LiveMatch state={state} session={session} userId={userId} fromReady={previousPhase === "ready"} />}
      {phase === "result" && match && (
        <MatchResult
          match={match}
          userId={userId}
          rules={rules}
          rating={state.rating}
          busy={busy}
          onAgain={playAgain}
          onBack={session.clearMatch}
        />
      )}
      {state.syncedAt && phase !== "lobby" && (
        <p className="arena-sync arena-mono">
          {t("Last server check:")} {new Date(state.syncedAt).toLocaleTimeString("en-GB")}
          {t(". Active matches refresh every 2.5 seconds.")}
        </p>
      )}
    </div>
  );
}
