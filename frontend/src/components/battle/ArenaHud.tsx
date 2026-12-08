import { useEffect } from "react";
import { createPortal } from "react-dom";
import { t } from "../../lib/i18n";
import type { BattleMatch, BattlePlayer, MatchRules } from "../../lib/battle-api";
import { DIFFICULTY_LABEL, languageOf, presenceLabel, presenceOf, verdictLabel, verdictTone } from "./arena-kit";
import { useNow, usePulse } from "./arena-fx";
import { Avatar, LeagueChip, LifeBar, RoundClock, type Side } from "./ArenaParts";

function HudSide({
  player,
  reference,
  side,
  you,
  ranked,
  limit,
  live,
  progress,
  hit: hitOverride,
}: {
  hit?: boolean;
  player?: BattlePlayer;
  reference?: BattlePlayer;
  side: Side;
  you: boolean;
  ranked: boolean;
  limit: number;
  live: boolean;
  progress?: { passed: number; total: number } | null;
}) {
  const used = player?.submissionsUsed ?? 0;
  const pulse = usePulse(used, 650);
  const hit = hitOverride ?? pulse;
  const now = useNow(5000, live && !you);
  if (!player) {
    return (
      <div className={`arena-hud-side arena-hud-side--${side} is-empty`}>
        <div className="arena-plate">
          <span className={`arena-avatar arena-avatar--${side} arena-avatar--md is-ghost`} aria-hidden="true">?</span>
          <div className="arena-plate-text">
            <span className="arena-plate-role">{t("Opponent")}</span>
            <strong className="arena-plate-name">{t("Waiting…")}</strong>
          </div>
        </div>
      </div>
    );
  }
  const solved = player.verdict === "ACCEPTED" || Boolean(player.submittedAt);
  const remaining = Math.max(0, limit - used);
  const presence = you ? null : presenceOf(player, reference, now);
  const profile = (
    <strong className="arena-plate-name" title={player.user.nickname}>
      {player.user.nickname}
    </strong>
  );
  return (
    <div className={`arena-hud-side arena-hud-side--${side}${hit && !solved ? " is-hit" : ""}`}>
      <div className="arena-plate">
        <Avatar player={player} side={side} />
        <div className="arena-plate-text">
          <span className="arena-plate-role">{you ? t("You") : t("Opponent")}</span>
          {you ? (
            profile
          ) : (
            <a className="arena-plate-link" href={`#profile/${player.userId}`} target="_blank" rel="noreferrer" aria-label={t("Open {0}'s profile in a new tab", player.user.nickname)}>
              {profile}
            </a>
          )}
          <span className="arena-plate-meta">
            {ranked && player.ratingBefore != null ? (
              <>
                <LeagueChip points={player.ratingBefore} />
                <span className="arena-mono">{player.ratingBefore}</span>
              </>
            ) : (
              <span className="arena-tag">{ranked ? t("Ranked") : t("Friendly")}</span>
            )}
          </span>
        </div>
      </div>
      <LifeBar
        limit={limit}
        used={used}
        solved={solved}
        side={side}
        label={you ? t("Your submissions left: {0} of {1}", remaining, limit) : t("Opponent submissions left: {0} of {1}", remaining, limit)}
      />
      <div className="arena-hud-status">
        <span className="arena-hud-count">{solved ? t("Solved") : t("{0} of {1} left", remaining, limit)}</span>
        {player.verdict && (
          <span className={`arena-chip tone-${verdictTone(player.verdict)}`}>{verdictLabel(player.verdict)}</span>
        )}
        {presence && <span className={`arena-presence is-${presence.state}`}>{presenceLabel(presence)}</span>}
        {you && progress && progress.total > 0 && (
          <span className="arena-hud-best">{t("Best: {0}/{1} tests", progress.passed, progress.total)}</span>
        )}
      </div>
    </div>
  );
}

export function ArenaHud({
  match,
  userId,
  rules,
  progress,
  myHit = false,
}: {
  match: BattleMatch;
  userId: string;
  rules: MatchRules | null;
  progress?: { passed: number; total: number } | null;
  myHit?: boolean;
}) {
  const me = match.players.find((player) => player.userId === userId);
  const opponent = match.players.find((player) => player.userId !== userId);
  const limit = rules?.submissionLimit ?? 3;
  const ranked = match.type === "RANKED";
  const live = match.status === "ACTIVE";
  const language = languageOf(rules?.language);
  const difficulty = rules?.difficulty ?? null;
  return (
    <section className="arena-hud" aria-label={t("Match status")}>
      <HudSide player={me} side="p1" you ranked={ranked} limit={limit} live={live} progress={progress} hit={myHit} />
      <div className="arena-hud-center">
        <RoundClock startedAt={match.startedAt} limitMinutes={rules?.timeLimitMinutes ?? 30} running={live} />
        <div className="arena-hud-tags">
          <span>{language.tag}</span>
          {difficulty && <span>{DIFFICULTY_LABEL[difficulty] ?? difficulty}</span>}
          {rules?.testCaseCount != null && <span>{t("{0} tests", rules.testCaseCount)}</span>}
        </div>
      </div>
      <HudSide player={opponent} reference={me} side="p2" you={false} ranked={ranked} limit={limit} live={live} />
    </section>
  );
}

/** Round-start splash: both plates slam in, VS, then GO. Click or Esc skips it. */
export function RoundIntro({ me, opponent, onDone }: { me?: BattlePlayer; opponent?: BattlePlayer; onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, 2300);
    const skip = (event: KeyboardEvent) => event.key === "Escape" && onDone();
    window.addEventListener("keydown", skip);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", skip);
    };
  }, [onDone]);
  // Portalled to <body>: transformed ancestors would otherwise trap a fixed overlay.
  return createPortal(
    <div className="arena-portal arena-intro" onClick={onDone} aria-hidden="true">
      <div className="arena-intro-plate arena-intro-plate--p1">
        <Avatar player={me} side="p1" size="lg" />
        <strong>{me?.user.nickname}</strong>
      </div>
      <div className="arena-intro-vs">VS</div>
      <div className="arena-intro-plate arena-intro-plate--p2">
        <Avatar player={opponent} side="p2" size="lg" />
        <strong>{opponent?.user.nickname}</strong>
      </div>
      <div className="arena-intro-go">{t("Go!")}</div>
    </div>,
    document.body,
  );
}
