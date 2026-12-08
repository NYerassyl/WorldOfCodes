import { useRef, useState } from "react";
import { t } from "../../lib/i18n";
import type { BattleSession, BattleState } from "../../lib/battle-session";
import type { BattleMatch, Invite, Rating } from "../../lib/battle-api";
import { Icon } from "../UI";
import { DIFFICULTY_LABEL, LANGUAGES, type LanguageId, formatElapsed, initialOf, languageOf, leagueLabel, leagueProgress } from "./arena-kit";
import { useAnimatedNumber, useNow, useReducedMotion } from "./arena-fx";
import { FightCard, LeagueEmblem } from "./ArenaParts";

type Difficulty = "" | "EASY" | "MEDIUM" | "HARD";

/** "2026-Q4" -> "Season 2026, quarter 4" in the interface language. */
function seasonLabel(id: string, fallback: string) {
  const parts = /^(\d{4})-Q([1-4])$/.exec(id);
  return parts ? t("Season {0}, quarter {1}", parts[1], parts[2]) : fallback;
}

export function PlayerCard({ rating, nickname }: { rating: Rating | null; nickname: string }) {
  const reduced = useReducedMotion();
  const points = rating?.points ?? null;
  const progress = leagueProgress(points ?? 0);
  const shown = useAnimatedNumber(points ?? 0, {
    from: points == null ? undefined : Math.max(0, points - 200),
    duration: 900,
    enabled: !reduced,
  });
  const played = rating?.matchesPlayed ?? (rating ? rating.wins + rating.losses + rating.draws : 0);
  return (
    <section className="arena-panel arena-player-card" aria-label={t("Your rating")} style={{ ["--league" as string]: progress.league.color }}>
      <div className="arena-player-top">
        <span className="arena-player-emblem">
          <LeagueEmblem points={points ?? 0} size={72} />
        </span>
        <div className="arena-player-id">
          <span className="arena-kicker">{t("YOUR RATING")}</span>
          <strong className="arena-player-name">{nickname}</strong>
          <span className="arena-player-league">{rating ? leagueLabel(progress.league.name) : t("Loading from your account")}</span>
        </div>
        <strong className="arena-player-points arena-mono" aria-live="polite">
          {points == null ? "…" : Math.round(shown)}
        </strong>
      </div>
      <div className="arena-progress" aria-hidden="true">
        <div className="arena-progress-fill" style={{ transform: `scaleX(${points == null ? 0 : progress.ratio})` }} />
      </div>
      <p className="arena-progress-label">
        {points == null
          ? t("Loading from your account")
          : progress.next
            ? t("{0} points to {1}", progress.toNext, leagueLabel(progress.next.name))
            : t("Top league reached")}
      </p>
      <dl className="arena-record">
        <div className="is-win">
          <dt>{t("Wins")}</dt>
          <dd>{rating?.wins ?? "–"}</dd>
        </div>
        <div className="is-loss">
          <dt>{t("Losses")}</dt>
          <dd>{rating?.losses ?? "–"}</dd>
        </div>
        <div>
          <dt>{t("Draws")}</dt>
          <dd>{rating?.draws ?? "–"}</dd>
        </div>
        <div className="is-streak">
          <dt>{t("Win streak")}</dt>
          <dd>
            {rating?.winStreak ? <Icon name="flame" /> : null}
            {rating?.winStreak ?? 0}
          </dd>
        </div>
      </dl>
      {rating && played < 10 && (
        <p className="arena-note">{t("Placement: {0} of 10 matches played. Your rating moves faster until then.", played)}</p>
      )}
      {rating?.season && (
        <p className="arena-season">
          <span>{seasonLabel(rating.season.id, rating.season.name)}</span>
          <span className="arena-mono">{rating.season.points}</span>
        </p>
      )}
    </section>
  );
}

function LanguagePicker({ value, onChange, name }: { value: LanguageId; onChange: (value: LanguageId) => void; name: string }) {
  return (
    <fieldset className="arena-choice">
      <legend>{t("Language")}</legend>
      <div className="arena-lang-grid">
        {(Object.keys(LANGUAGES) as LanguageId[]).map((id) => (
          <label key={id} className={`arena-lang${value === id ? " is-selected" : ""}`}>
            <input type="radio" name={name} value={id} checked={value === id} onChange={() => onChange(id)} />
            <span className="arena-lang-tag">{LANGUAGES[id].tag}</span>
            <span className="arena-lang-name">{LANGUAGES[id].name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function DifficultyPicker({ value, onChange }: { value: Difficulty; onChange: (value: Difficulty) => void }) {
  const options: [Difficulty, string][] = [
    ["", t("Any")],
    ["EASY", t("Easy")],
    ["MEDIUM", t("Medium")],
    ["HARD", t("Hard")],
  ];
  return (
    <fieldset className="arena-choice">
      <legend>{t("Difficulty")}</legend>
      <div className="arena-chips">
        {options.map(([id, label]) => (
          <label key={id || "any"} className={`arena-chip-option level-${id ? id.toLowerCase() : "any"}${value === id ? " is-selected" : ""}`}>
            <input type="radio" name="ranked-difficulty" value={id} checked={value === id} onChange={() => onChange(id)} />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function QueueRadar({
  uncertain,
  busy,
  nickname,
  language,
  difficulty,
  onCancel,
}: {
  uncertain: boolean;
  busy: string | null;
  nickname: string;
  language: LanguageId;
  difficulty: Difficulty;
  onCancel: () => void;
}) {
  const started = useRef(Date.now());
  const now = useNow(1000);
  return (
    <section className={`arena-panel arena-queue${uncertain ? " is-uncertain" : ""}`}>
      <div className="arena-radar" aria-hidden="true">
        <span className="arena-radar-ring" />
        <span className="arena-radar-ring" />
        <span className="arena-radar-ring" />
        <span className="arena-radar-sweep" />
        <span className="arena-radar-blip" />
        <span className="arena-radar-blip" />
        <span className="arena-radar-you">{initialOf(nickname)}</span>
      </div>
      <div className="arena-queue-text" role="status">
        <span className="arena-kicker">{uncertain ? t("QUEUE UNCONFIRMED") : t("MATCHMAKING")}</span>
        <h2 className="arena-display">{uncertain ? t("Check your queue connection.") : t("Finding your next rival…")}</h2>
        <p className="arena-queue-time arena-mono">{formatElapsed(now - started.current)}</p>
        <p className="arena-queue-prefs">
          {languageOf(language).name} · {difficulty ? DIFFICULTY_LABEL[difficulty] : t("Any difficulty")}
        </p>
        <p className="arena-note">
          {t("Keep this page open. Ranked matchmaking measures your connection latency. Cancel before switching modes or trying again.")}
        </p>
        <button className="arena-btn arena-btn--ghost" disabled={Boolean(busy)} onClick={onCancel}>
          {busy === "leave" ? t("Cancelling…") : t("Cancel queue")}
        </button>
      </div>
    </section>
  );
}

function RankedLaunch({
  state,
  session,
  language,
  onLanguage,
  difficulty,
  onDifficulty,
}: {
  state: BattleState;
  session: BattleSession;
  language: LanguageId;
  onLanguage: (value: LanguageId) => void;
  difficulty: Difficulty;
  onDifficulty: (value: Difficulty) => void;
}) {
  const [topic, setTopic] = useState("");
  return (
    <section className="arena-panel arena-launch">
      <span className="arena-kicker">{t("RANKED · 1 VS 1")}</span>
      <h2 className="arena-display">{t("Ready when you are.")}</h2>
      <p className="arena-lead">{t("Join the shared queue. Both players receive the same server-selected problem.")}</p>
      <LanguagePicker name="ranked-language" value={language} onChange={onLanguage} />
      <DifficultyPicker value={difficulty} onChange={onDifficulty} />
      <label className="arena-field-label" htmlFor="ranked-topic">
        {t("Topic slug (optional)")}
      </label>
      <input
        id="ranked-topic"
        className="arena-field"
        placeholder={t("Any topic")}
        maxLength={64}
        value={topic}
        onChange={(event) => setTopic(event.target.value)}
      />
      <button
        className="arena-btn arena-btn--xl arena-btn--block"
        disabled={Boolean(state.busy) || state.connection === "offline"}
        onClick={() => void session.joinRanked({ language, topicSlug: topic.trim() || null, difficulty: difficulty || null })}
      >
        <Icon name="duel" />
        {state.busy === "queue" ? t("Joining queue…") : t("Find ranked opponent")}
      </button>
      <p className="arena-note">{t("Queue tickets expire after ten minutes. A lost answer is never treated as a confirmed match.")}</p>
    </section>
  );
}

function FriendlyLaunch({
  state,
  session,
  language,
  onLanguage,
}: {
  state: BattleState;
  session: BattleSession;
  language: LanguageId;
  onLanguage: (value: LanguageId) => void;
}) {
  const [code, setCode] = useState("");
  const busy = state.busy;
  return (
    <section className="arena-panel arena-launch">
      <span className="arena-kicker">{t("FRIENDLY MATCH")}</span>
      <h2 className="arena-display">{t("Invite or join.")}</h2>
      <p className="arena-lead">{t("Create a one-use code for a private match.")}</p>
      <LanguagePicker name="friendly-language" value={language} onChange={onLanguage} />
      <button className="arena-btn arena-btn--xl arena-btn--block" disabled={Boolean(busy)} onClick={() => void session.createInvite(language)}>
        <Icon name="friends" />
        {busy === "invite" ? t("Creating invitation…") : t("Create invitation")}
      </button>
      <div className="arena-divider">{t("or join a friend")}</div>
      <form
        className="arena-join"
        onSubmit={(event) => {
          event.preventDefault();
          void session.joinInvite(code);
        }}
      >
        <label className="arena-field-label" htmlFor="battle-invite-code">
          {t("Invitation code")}
        </label>
        <div className="arena-join-row">
          <input
            id="battle-invite-code"
            className="arena-field arena-field--code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={128}
            required
          />
          <button className="arena-btn arena-btn--ghost" disabled={Boolean(busy) || !code.trim()}>
            {busy === "join" ? t("Joining…") : t("Join invitation")}
          </button>
        </div>
      </form>
    </section>
  );
}

function RestoreMatch({ state, session }: { state: BattleState; session: BattleSession }) {
  const [id, setId] = useState("");
  return (
    <details className="arena-restore">
      <summary>{t("Restore a match by ID")}</summary>
      <p>
        {t("An active match and your queue ticket recover automatically from the server when this page loads. If you saved a match ID from another browser, paste it here.")}
      </p>
      <form
        className="arena-join-row"
        onSubmit={(event) => {
          event.preventDefault();
          void session.recoverMatch(id);
        }}
      >
        <label className="sr-only" htmlFor="battle-restore-id">
          {t("Match ID")}
        </label>
        <input
          id="battle-restore-id"
          className="arena-field arena-field--code"
          placeholder={t("Match ID")}
          value={id}
          onChange={(event) => setId(event.target.value)}
          required
          maxLength={128}
        />
        <button className="arena-btn arena-btn--ghost" disabled={Boolean(state.busy) || !id.trim() || state.queue !== "idle"}>
          {t("Restore match")}
        </button>
      </form>
    </details>
  );
}

export function ArenaLobby({
  friendly,
  state,
  session,
  nickname,
}: {
  friendly: boolean;
  state: BattleState;
  session: BattleSession;
  nickname: string;
}) {
  const [language, setLanguage] = useState<LanguageId>("python");
  const [difficulty, setDifficulty] = useState<Difficulty>("");
  const changeLanguage = (value: LanguageId) => {
    setLanguage(value);
    session.setPreferredLanguage(value);
  };
  return (
    <div className="arena-lobby">
      <div className="arena-lobby-grid">
        <PlayerCard rating={state.rating} nickname={nickname} />
        {state.queue !== "idle" ? (
          <QueueRadar
            uncertain={state.queue === "uncertain"}
            busy={state.busy}
            nickname={nickname}
            language={language}
            difficulty={difficulty}
            onCancel={() => void session.leaveRanked()}
          />
        ) : friendly ? (
          <FriendlyLaunch state={state} session={session} language={language} onLanguage={changeLanguage} />
        ) : (
          <RankedLaunch
            state={state}
            session={session}
            language={language}
            onLanguage={changeLanguage}
            difficulty={difficulty}
            onDifficulty={setDifficulty}
          />
        )}
      </div>
      <FightCard rules={state.rules ? { ...state.rules, language } : null} language={language} difficulty={friendly ? null : difficulty || null} />
      <div className="arena-lobby-foot">
        <nav className="arena-modes" aria-label={t("Arena modes")}>
          <a href={friendly ? "#duel" : "#friends"}>
            <Icon name={friendly ? "duel" : "friends"} />
            {friendly ? t("Go to ranked arena") : t("Play a friendly match")}
          </a>
          <a href="#spectate">
            <Icon name="sparkle" />
            {t("Watch live matches")}
          </a>
          <a href="#leaderboard">
            <Icon name="trophy" />
            {t("Leaderboard")}
          </a>
        </nav>
        <RestoreMatch state={state} session={session} />
      </div>
    </div>
  );
}

/** Friendly invitation waiting for player two: the code as a tear-off ticket. */
export function InviteTicket({
  match,
  invite,
  busy,
  onCancel,
}: {
  match: BattleMatch;
  invite: Invite | null;
  busy: string | null;
  onCancel: () => void;
}) {
  const [copied, setCopied] = useState("");
  const copy = async () => {
    if (!invite) return;
    try {
      await navigator.clipboard.writeText(invite.inviteCode);
      setCopied(t("Invitation code copied."));
    } catch {
      setCopied(t("Clipboard unavailable. Select the invitation code and copy it manually."));
    }
  };
  const language = languageOf(match.rules?.language ?? invite?.rules?.language);
  return (
    <section className="arena-invite">
      <span className="arena-kicker">{t("WAITING FOR PLAYER TWO")}</span>
      <h2 className="arena-display">{t("Your friend has a seat.")}</h2>
      {invite ? (
        <>
          <p className="arena-lead">{t("Share this private invitation. Invitations last 30 minutes from creation and can only be used once.")}</p>
          <div className="arena-ticket">
            <div className="arena-ticket-main">
              <label className="arena-ticket-label" htmlFor="battle-share-code">
                {t("Invitation code")}
              </label>
              <input
                id="battle-share-code"
                className="arena-ticket-code"
                readOnly
                value={invite.inviteCode}
                onFocus={(event) => event.currentTarget.select()}
              />
              <span className="arena-ticket-meta">
                {language.name} · {t("One use · 30 minutes")}
              </span>
            </div>
            <div className="arena-ticket-stub">
              <button className="arena-btn" onClick={() => void copy()}>
                {t("Copy code")}
              </button>
            </div>
          </div>
        </>
      ) : (
        <p className="arena-lead">{t("Waiting for the second player. Once they join, both of you must press Ready before the match starts.")}</p>
      )}
      <p className="arena-waiting" role="status">
        <span className="arena-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        {copied || t("The match starts after your friend joins and both of you press Ready.")}
      </p>
      <p className="arena-note">{t("Closing or refreshing this page does not cancel the invitation; the server restores it when you come back.")}</p>
      <button className="arena-text-link is-danger" disabled={Boolean(busy)} onClick={onCancel}>
        {busy === "forfeit" ? t("Cancelling…") : t("Cancel invitation")}
      </button>
    </section>
  );
}
