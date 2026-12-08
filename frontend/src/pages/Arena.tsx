import { t } from "../lib/i18n";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useAuth, getToken, setToken } from "../lib/auth";
import { BattleSession } from "../lib/battle-session";
import { createRankedSocket, battleServerOrigin } from "../lib/battle-socket";
import { configureBattleApi } from "../lib/battle-api";
import type { BattleMatch, MatchRules } from "../lib/battle-api";
import { Heading, Editor, Notice, Icon } from "../components/UI";
import "../components/battle/battle.css";

export default function Arena({ friendly = false }: { friendly?: boolean }) {
  const auth = useAuth();
  const token = getToken();
  if (auth.status === "loading") return <Notice>{t("Restoring your session…")}</Notice>;
  if (auth.status !== "authenticated" || !auth.user || !token)
    return (
      <>
        <Heading
          title={friendly ? t("Bring a friend.") : t("Meet your next challenge.")}
          description={t("Real opponents. One coding problem. Results recorded by the server.")}
        />
        <section className="panel battle-signin">
          <Icon name={friendly ? "friends" : "duel"} />
          <h2>{t("Sign in to enter the arena.")}</h2>
          <p>{t("Your account connects you to live matchmaking and your saved battle results. Learning XP and coins stay separate from battle rating.")}</p>
          <a className="btn" href="#profile">{t("Go to account")}</a>
          {auth.status === "unavailable" && (<button className="btn secondary" onClick={() => void auth.retry()}>
              {t("Retry session")}
            </button>)}
        </section>
      </>
    );
  return (
    <BattleRuntime
      key={`${auth.user.id}:${token}`}
      friendly={friendly}
      userId={auth.user.id}
    />
  );
}

const BATTLE_LANGUAGES: Record<string, { name: string; file: string }> = {
  python: { name: t("Python"), file: "solution.py" },
  javascript: { name: "JavaScript", file: "solution.js" },
  java: { name: t("Java"), file: "Solution.java" },
  cpp: { name: "C++", file: "solution.cpp" },
};
const battleLanguage = (id = "python") => BATTLE_LANGUAGES[id] ?? BATTLE_LANGUAGES.python;

function BattleRuntime({
  friendly,
  userId,
}: {
  friendly: boolean;
  userId: string;
}) {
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
    <BattleView session={session} friendly={friendly} userId={userId} />
  ) : (
    <Notice>{t("Connecting to the arena…")}</Notice>
  );
}

function DisconnectCountdown({ deadline }: { deadline: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [deadline]);
  const seconds = Math.max(0, Math.ceil((new Date(deadline).getTime() - now) / 1000));
  return (
    <small className="battle-disconnected">
      {t("Disconnected · {0}s", seconds)}
    </small>
  );
}

function Players({ match, userId }: { match: BattleMatch; userId: string }) {
  return (
    <div className="battle-players" aria-label={t("Match participants")}>
      {match.players.map((player) => (
        <div className="battle-player" key={player.userId}>
          <span className="avatar small" aria-hidden="true">
            {player.user.nickname.slice(0, 1).toUpperCase()}
          </span>
          <div>
            <strong>{player.user.nickname}</strong>
            <small>{player.userId === userId ? t("You") : t("Opponent")}</small>
          </div>
          <div className="battle-player-result">
            <span>
              {player.verdict?.replaceAll("_", " ") ?? t("No accepted submission")}
            </span>
            {player.disconnected && match.status === "ACTIVE" && (
              player.disconnectGraceAt
                ? <DisconnectCountdown deadline={player.disconnectGraceAt} />
                : <small className="battle-disconnected">{t("Disconnected")}</small>
            )}
            {match.type === "RANKED" && match.status === "COMPLETED" && (<strong>
                {player.ratingDelta === null || player.ratingDelta === undefined ? t("Rating pending") : t("{0}{1} rating", player.ratingDelta > 0 ? "+" : "", player.ratingDelta)}
              </strong>)}
          </div>
        </div>
      ))}
      {match.players.length < 2 && (<div className="battle-player">
          <span className="avatar small ghost">?</span>
          <div>
            <strong>{t("Waiting for your friend")}</strong>
            <small>{t("Share your invitation code")}</small>
          </div>
        </div>)}
    </div>
  );
}

function MatchRulesCard({
  rules,
  language,
  difficulty,
}: {
  rules: MatchRules | null;
  language: string;
  difficulty?: "EASY" | "MEDIUM" | "HARD" | null;
}) {
  if (!rules) return null;
  const rows: [string, string][] = [
    [t("Time limit"), t("{0} minutes", rules.timeLimitMinutes)],
    ...(rules.readySeconds ? [[t("Ready check"), t("{0} seconds for both players", rules.readySeconds)] as [string, string]] : []),
    [t("Language"), battleLanguage(rules.language ?? language).name],
    [t("Problem difficulty"), rules.difficulty ?? difficulty ?? t("Fixed when the match starts")],
    [t("Test cases"), rules.testCaseCount != null ? String(rules.testCaseCount) : t("Fixed when the match starts")],
    [t("Submissions"), t("{0} per player", rules.submissionLimit)],
    [t("Winner"), t("Fastest accepted solution")],
    [t("Compile/runtime errors"), t("Count as one submission")],
    [t("Case timeout"), t("Counts as one submission")],
    [t("Draw"), t("If both players use all submissions or time runs out")],
  ];
  return (
    <section className="panel battle-rules" aria-label={t("Match rules")}>
      <span className="eyebrow">{t("MATCH RULES")}</span>
      <h2>{t("Confirmed before the first submission.")}</h2>
      <dl className="battle-rule-list">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function ReadyLobby({
  match,
  userId,
  busy,
  onReady,
}: {
  match: BattleMatch;
  userId: string;
  busy: string | null;
  onReady: () => void;
}) {
  const me = match.players.find((player) => player.userId === userId);
  const opponent = match.players.find((player) => player.userId !== userId);
  const deadline = match.lobby?.deadline ? Date.parse(match.lobby.deadline) : null;
  const [remaining, setRemaining] = useState<number | null>(
    deadline === null ? null : Math.max(0, deadline - Date.now()),
  );
  useEffect(() => {
    if (deadline === null) return;
    const update = () => setRemaining(Math.max(0, deadline - Date.now()));
    update();
    const timer = setInterval(update, 250);
    return () => clearInterval(timer);
  }, [deadline]);
  const seconds = remaining === null ? null : Math.ceil(remaining / 1000);
  return (
    <section className="panel battle-lobby" aria-label={t("Ready lobby")}>
      <span className="eyebrow">{t("READY CHECK")}</span>
      <h2>{t("Both players must be ready.")}</h2>
      <p>
        {match.rules?.timeLimitMinutes
          ? t("The {0}-minute match clock starts only when both players press Ready.", match.rules.timeLimitMinutes)
          : t("The match clock starts only when both players press Ready.")}
      </p>
      <ul className="battle-ready-list">
        {match.players.map((player) => (
          <li key={player.userId} className={player.ready ? "ready" : ""}>
            <span className="avatar small" aria-hidden="true">
              {player.user.nickname.slice(0, 1).toUpperCase()}
            </span>
            <strong>{player.user.nickname}</strong>
            <small>{player.userId === userId ? t("You") : t("Opponent")}</small>
            <span className="battle-ready-state">{player.ready ? t("Ready") : t("Not ready")}</span>
          </li>
        ))}
      </ul>
      <button className="btn" disabled={Boolean(busy) || Boolean(me?.ready)} onClick={onReady}>
        {busy === "ready"
          ? t("Sending ready…")
          : me?.ready
            ? t("Waiting for your opponent…")
            : t("I'm ready")}
      </button>
      {opponent?.ready && !me?.ready && (
        <Notice>{t("Your opponent is ready. Press Ready when you are.")}</Notice>
      )}
      {seconds !== null && <p className="muted">{t("Lobby closes in {0}s.", seconds)}</p>}
      <Notice>{t("Until both players are ready the problem stays hidden, so neither side can pre-read it.")}</Notice>
    </section>
  );
}

function BattleView({
  session,
  friendly,
  userId,
}: {
  session: BattleSession;
  friendly: boolean;
  userId: string;
}) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [inviteCode, setInviteCode] = useState("");
  const [topic, setTopic] = useState("");
  const [difficulty, setDifficulty] = useState<"" | "EASY" | "MEDIUM" | "HARD">("");
  const [language, setLanguage] = useState<"python" | "javascript" | "java" | "cpp">("python");
  const changeLanguage = (value: typeof language) => {
    setLanguage(value);
    session.setPreferredLanguage(value);
  };
  const [restoreId, setRestoreId] = useState("");
  const [copied, setCopied] = useState("");
  const { match, problem, busy } = state;
  const locked = Boolean(busy);
  const terminal = Boolean(
    match && !["ACTIVE", "PENDING"].includes(match.status),
  );
  const me = match?.players.find((player) => player.userId === userId);
  const rules = match?.rules ?? state.invite?.rules ?? state.rules ?? null;
  const submissionLimit = rules?.submissionLimit ?? 3;
  const submissionsUsed = me?.submissionsUsed ?? 0;
  const submissionsLeft = Math.max(0, submissionLimit - submissionsUsed);
  const canSubmit =
    match?.status === "ACTIVE" &&
    problem &&
    !locked &&
    !me?.submittedAt &&
    submissionsLeft > 0 &&
    Boolean(state.code.trim()) &&
    state.code.length <= 20000;
  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(state.invite!.inviteCode);
      setCopied(t("Invitation code copied."));
    } catch {
      setCopied(t("Clipboard unavailable. Select the invitation code and copy it manually."));
    }
  };
  const resultHeading =
    match?.status === "COMPLETED"
      ? match.winnerId
        ? `${match.players.find((player) => player.userId === match.winnerId)?.user.nickname ?? "A player"} won.`
        : match.endReason === "DISCONNECT" || match.endReason === "AFK"
          ? match.type === "RANKED"
            ? t("Both players were disconnected. No winner; both ratings were penalised.")
            : t("Both players were disconnected. No winner.")
          : t("Draw: both players failed or time ran out.")
      : match?.status === "CANCELLED"
        ? t("The ready lobby was cancelled. No rating changed.")
        : match?.status === "EXPIRED"
          ? t("This invitation has expired.")
          : t("This match was cancelled.");
  const forfeitMatch = () => {
    if (!match) return;
    const prompt = match.status === "PENDING"
      ? t("Cancel this ready lobby? No rating changes.")
      : t("Forfeit this match? Your opponent wins and you may lose extra rating.");
    if (window.confirm(prompt)) void session.forfeit();
  };
  return (
    <div className="battle-page">
      <Heading
        title={
          match ? match.type === "FRIENDLY" ? t("A friendly rivalry.") : t("The arena is yours.") : friendly ? t("Better with a rival.") : t("Meet your next challenge.")
        }
        description={
          match ? t("Server-verified battles. No client-calculated results.") : friendly ? t("Invite a friend. Same problem, no rating at stake.") : t("One opponent. One problem. Your best thinking.")
        }
      >
        <div className="battle-connection" role="status">
          <span
            className={`battle-dot ${
              state.connection === "synced"
                ? "online"
                : state.connection === "offline"
                  ? "offline"
                  : ""
            }`}
          />
          {state.connection === "synced" ? t("Synced with server") : state.connection === "connecting" ? t("Syncing…") : t("Server connection lost")}
          {state.connection !== "synced" && (<button className="battle-text-button" onClick={session.reload}>
              {t("Retry")}
            </button>)}
        </div>
      </Heading>
      {state.error && (<div className="battle-error" role="alert">
          <span>{state.error}</span>
          <button onClick={session.dismissError} aria-label={t("Dismiss battle error")}>
            ×
          </button>
        </div>)}
      {state.notice && (<div className="notice" role="status">
          {state.notice}
        </div>)}
      {state.matchId && !match && (<section className="panel" aria-busy="true">
          <h2>{t("Restoring the server match…")}</h2>
          <p>{t("Match ID:")}{" "}<code className="battle-id">{state.matchId}</code>
          </p>
          <div className="inline-actions">
            <button className="btn secondary" onClick={session.reload}>{t("Retry match")}</button>
            <button className="battle-text-button" disabled={locked} onClick={session.clearMatch}>{t("Clear unavailable saved reference")}</button>
          </div>
        </section>)}
      {match && (<>
          <div className="battle-match-meta">
            <span className="eyebrow">
              {match.type} · {match.status}
            </span>
            <span>{t("Match ID:")}{" "}<code className="battle-id">{match.id}</code>
            </span>
            {!terminal && (
              <button className="battle-text-button danger" disabled={locked} onClick={forfeitMatch}>
                {busy === "forfeit"
                  ? t("Forfeiting…")
                  : match.status === "PENDING"
                    ? t("Cancel ready lobby")
                    : t("Forfeit match")}
              </button>
            )}
            <button className="battle-text-button" onClick={session.reload}>{t("Refresh server state")}</button>
          </div>
          <Players match={match} userId={userId} />
          {match.type === "FRIENDLY" && (<Notice>
              {t("Friendly match: no rating changes. Battle results do not award learning XP or coins.")}
            </Notice>)}
          {match.status === "ACTIVE" && (<MatchRulesCard rules={rules} language={language} />)}
          {match.status === "PENDING" && (<MatchRulesCard rules={rules} language={language} />)}
          {match.status === "PENDING" && match.players.length === 2 && (
            <ReadyLobby match={match} userId={userId} busy={busy} onReady={() => void session.ready()} />
          )}
          {match.status === "PENDING" && match.players.length < 2 && (<section className="panel battle-invite-panel">
              <span className="eyebrow">{t("WAITING FOR PLAYER TWO")}</span>
              <h2>{t("Your friend has a seat.")}</h2>
              {state.invite ? (<>
                  <p>{t("Share this private invitation. Invitations last 30 minutes from creation and can only be used once.")}</p>
                  <label htmlFor="battle-share-code">{t("Invitation code")}</label>
                  <div className="battle-input-row">
                    <input
                      id="battle-share-code"
                      readOnly
                      value={state.invite.inviteCode}
                      onFocus={(event) => event.currentTarget.select()}
                    />
                    <button className="btn secondary" onClick={() => void copyInvite()}>{t("Copy code")}</button>
                  </div>
                  <p role="status" className="muted">
                    {copied || t("The match starts after your friend joins and both of you press Ready.")}
                  </p>
                </>) : (<p>
                  {t("Waiting for the second player. Once they join, both of you must press Ready before the match starts.")}
                </p>)}
              <Notice>{t("Closing or refreshing this page does not cancel the invitation; the server restores it when you come back.")}</Notice>
            </section>)}
          {terminal && (<section className="battle-result" role="status">
              <span className="eyebrow">{t("SERVER RESULT")}</span>
              <h2>{resultHeading}</h2>
              <p>
                {match.type === "FRIENDLY" ? t("Your rating is unchanged.") : t("Rating changes above are read from the settled match.")}
              </p>
              <button className="btn" disabled={locked} onClick={session.clearMatch}>{t("Back to matchmaking")}</button>
            </section>)}
          {match.status === "ACTIVE" && (<div className="two-cols battle-workspace">
              <section className="panel" aria-busy={!problem}>
                {problem ? (<>
                    <span className={`difficulty ${problem.difficulty.toLowerCase()}`}>
                      {problem.difficulty}
                    </span>
                    <h2>{t(problem.title)}</h2>
                    <p className="battle-statement">{t(problem.statement)}</p>
                    <h3>{t("Public examples")}</h3>
                    {problem.examples.map((sample, index) => (
                      <pre className="code" key={index}>
                        {problem.language === "cpp"
                          ? t("Input:\n{0}\nExpected output:\n{1}", String(sample.args), String(sample.expected))
                          : `Arguments: ${JSON.stringify(sample.args)}
Returns: ${JSON.stringify(sample.expected)}`}
                      </pre>
                    ))}
                    <Notice>
                      {problem.language === "cpp" ? t("Write a complete C++ program: read from stdin and print the answer to stdout.") : <>{t("Write the complete")}{" "}<code>{problem.functionName}</code> {battleLanguage(problem.language).name} {problem.language === "java" ? t("method inside class Solution") : "function"}{t(". Return the result, do not read stdin.")}</>}{" "}{t("Hidden tests stay on the server.")}</Notice>
                  </>) : (<>
                    <h2>{t("Loading the problem…")}</h2>
                    <p>{t("The starter function comes from the public problem API.")}</p>
                    <button className="btn secondary" onClick={session.reload}>{t("Retry problem")}</button>
                  </>)}
              </section>
              <section className="battle-solution" aria-label={t("{0} solution", battleLanguage(problem?.language).name)}>
                <Editor
                  title={`${battleLanguage(problem?.language).file} · ${battleLanguage(problem?.language).name}`}
                  value={state.code}
                  onChange={session.setCode}
                  placeholder={t("Loading the server starter function…")}
                  smartEditing
                  language={problem?.language ?? "python"}
                />
                <div className="inline-actions">
                  <button
                    className="btn"
                    disabled={!canSubmit}
                    onClick={() => void session.submit()}
                  >
                    {busy === "submit" ? t("Judging…") : problem?.language === "cpp" ? t("Submit program") : t("Submit solution")}
                  </button>
                  <small className="muted">{t("{0} / 20,000 characters", state.code.length.toLocaleString())}</small>
                  {rules && <small className="muted">{t("{0} submissions left", submissionsLeft)}</small>}
                </div>
                {state.verdict && (<div className="battle-verdict" role="status">
                    <strong>{state.verdict.status.replaceAll("_", " ")}</strong>
                    <span>{t("{0} / {1} tests passed", state.verdict.passedCases, state.verdict.totalCases)}</span>
                    {typeof state.verdict.submissionsRemaining === "number" && (
                      <span>{t("{0} submissions left", state.verdict.submissionsRemaining)}</span>
                    )}
                    <p>
                      {state.verdict.status === "ACCEPTED" ? t("The server checks the authoritative match result after every accepted solution.") : t("Edit your function and try again while this match is active.")}
                    </p>
                  </div>)}
                <p className="muted battle-presence">{t("Opponent presence is not reported by this server. The match only ends when the server records a result.")}</p>
              </section>
            </div>)}
          {state.syncedAt && (<p className="muted battle-sync">
              {t("Last server check:")}{" "}
              {new Date(state.syncedAt).toLocaleTimeString("en-GB")}{t(". Active matches refresh every 2.5 seconds.")}
            </p>)}
        </>)}
      {!state.matchId && (<div className="two-cols">
          <section className="panel">
            <span className="eyebrow">{friendly ? t("FRIENDLY MATCH") : t("RANKED · 1 VS 1")}</span>
            <div className="arena-stage">
              <div className="arena-symbol">
                <Icon name={friendly ? "friends" : "duel"} />
              </div>
              <h2>
                {friendly ? t("A little friendly competition.") : t("One problem. Your best thinking.")}
              </h2>
              <p className="muted">
                {friendly ? t("Bring someone who makes you think.") : t("The first accepted solution wins. The server settles the rating.")}
              </p>
            </div>
            <div className="battle-rating">
              <span>{t("Your server rating")}{state.rating?.rank ? ` · ${state.rating.rank}` : ""}
              </span>
              <strong>{state.rating?.points ?? "…"}</strong>
              <small>
                {state.rating ? t("{0} wins · {1} losses · {2} draws", state.rating.wins, state.rating.losses, state.rating.draws) : t("Loading from your account")}
              </small>
            </div>
            <Notice>{t("Ranked Elo uses provisional matches, win-streak bonuses and rating-gap damping. Abandoning costs extra points, and the leaderboard counts ranked results only.")}</Notice>
          </section>
          <section className="panel battle-controls">
            {state.queue !== "idle" ? (<>
                <span className="eyebrow">
                  {state.queue === "queued" ? "MATCHMAKING" : t("QUEUE UNCONFIRMED")}
                </span>
                <h2>
                  {state.queue === "queued" ? t("Finding your next rival…") : t("Check your queue connection.")}
                </h2>
                <p>{t("Keep this page open. Ranked matchmaking measures your connection latency. Cancel before switching modes or trying again.")}</p>
                <button
                  className="btn secondary"
                  disabled={locked}
                  onClick={() => void session.leaveRanked()}
                >
                  {busy === "leave" ? t("Cancelling…") : t("Cancel queue")}
                </button>
              </>) : friendly ? (<>
                <h2>{t("Invite or join.")}</h2>
                <p>{t("Create a one-use code for a private match.")}</p>
                <label htmlFor="friendly-language">{t("Language")}</label>
                <select id="friendly-language" value={language} onChange={event => changeLanguage(event.target.value as typeof language)}>
                  {Object.entries(BATTLE_LANGUAGES).map(([id, { name }]) => <option key={id} value={id}>{name}</option>)}
                </select>
                <button
                  className="btn"
                  disabled={locked}
                  onClick={() => void session.createInvite(language)}
                >
                  {busy === "invite" ? t("Creating invitation…") : t("Create invitation")}
                </button>
                <div className="battle-divider">{t("or join a friend")}</div>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void session.joinInvite(inviteCode);
                  }}
                >
                  <label htmlFor="battle-invite-code">{t("Invitation code")}</label>
                  <input
                    id="battle-invite-code"
                    value={inviteCode}
                    onChange={(event) => setInviteCode(event.target.value)}
                    autoComplete="off"
                    autoCapitalize="characters"
                    maxLength={128}
                    required
                  />
                  <button
                    className="btn secondary"
                    disabled={locked || !inviteCode.trim()}
                  >
                    {busy === "join" ? t("Joining…") : t("Join invitation")}
                  </button>
                </form>
              </>) : (<>
                <h2>{t("Ready when you are.")}</h2>
                <p>{t("Join the shared queue. Both players receive the same server-selected problem.")}</p>
                <label htmlFor="ranked-language">{t("Language")}</label>
                <select id="ranked-language" value={language} onChange={event => changeLanguage(event.target.value as typeof language)}>
                  <option value="python">{t("Python")}</option><option value="javascript">{t("JavaScript")}</option><option value="java">{t("Java")}</option><option value="cpp">C++</option>
                </select>
                <label htmlFor="ranked-topic">{t("Topic slug (optional)")}</label>
                <input id="ranked-topic" placeholder={t("Any topic")} maxLength={64} value={topic} onChange={event => setTopic(event.target.value)} />
                <label htmlFor="ranked-difficulty">{t("Difficulty")}</label>
                <select id="ranked-difficulty" value={difficulty} onChange={event => setDifficulty(event.target.value as typeof difficulty)}>
                  <option value="">{t("Any")}</option><option value="EASY">{t("Easy")}</option><option value="MEDIUM">{t("Medium")}</option><option value="HARD">{t("Hard")}</option>
                </select>
                <button
                  className="btn"
                  disabled={locked || state.connection === "offline"}
                  onClick={() => void session.joinRanked({ language, topicSlug: topic.trim() || null, difficulty: difficulty || null })}
                >
                  {busy === "queue" ? t("Joining queue…") : t("Find ranked opponent")}
                </button>
                <p className="muted">{t("Queue tickets expire after ten minutes. A lost answer is never treated as a confirmed match.")}</p>
              </>)}
            <a className="battle-mode-link" href={friendly ? "#duel" : "#friends"}>
              {friendly ? t("Go to ranked arena") : t("Play a friendly match")}{" "}
              <Icon name="arrow" />
            </a>
            <details className="battle-recovery">
              <summary>{t("Restore a match by ID")}</summary>
              <p>{t("An active match and your queue ticket recover automatically from the server when this page loads. If you saved a match ID from another browser, paste it here.")}</p>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void session.recoverMatch(restoreId);
                }}
              >
                <label htmlFor="battle-restore-id">{t("Match ID")}</label>
                <input
                  id="battle-restore-id"
                  value={restoreId}
                  onChange={(event) => setRestoreId(event.target.value)}
                  required
                  maxLength={128}
                />
                <button
                  className="btn secondary"
                  disabled={locked || !restoreId.trim() || state.queue !== "idle"}
                >{t("Restore match")}</button>
              </form>
            </details>
          </section>
        </div>)}
      {!state.matchId && (
        <MatchRulesCard rules={rules ? { ...rules, language } : null} language={language} difficulty={difficulty || null} />
      )}
    </div>
  );
}
