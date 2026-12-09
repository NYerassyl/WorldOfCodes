import { t } from "../../lib/i18n";
import type { BattleMatch, BattlePlayer, MatchRules } from "../../lib/battle-api";
import { useNow } from "./arena-fx";
import { Avatar, FightCard, LeagueChip, type Side } from "./ArenaParts";

function ReadyPlate({ player, side, you, ranked }: { player?: BattlePlayer; side: Side; you: boolean; ranked: boolean }) {
  const ready = Boolean(player?.ready);
  return (
    <div className={`arena-ready-plate arena-ready-plate--${side}${ready ? " is-ready" : ""}`}>
      <Avatar player={player} side={side} size="lg" />
      <span className="arena-plate-role">{you ? t("You") : t("Opponent")}</span>
      <strong className="arena-ready-name">{player?.user.nickname ?? t("Waiting…")}</strong>
      {ranked && player?.ratingBefore != null && (
        <span className="arena-plate-meta">
          <LeagueChip points={player.ratingBefore} />
          <span className="arena-mono">{player.ratingBefore}</span>
        </span>
      )}
      <span className="arena-ready-light" role="status">
        {ready ? t("Ready") : t("Not ready")}
      </span>
    </div>
  );
}

export function ReadyCheck({
  match,
  userId,
  rules,
  busy,
  onReady,
  onCancel,
}: {
  match: BattleMatch;
  userId: string;
  rules: MatchRules | null;
  busy: string | null;
  onReady: () => void;
  onCancel: () => void;
}) {
  const me = match.players.find((player) => player.userId === userId);
  const opponent = match.players.find((player) => player.userId !== userId);
  const now = useNow(250);
  const deadline = match.lobby?.deadline ?? match.lobbyDeadline ?? null;
  const total = (match.lobby?.readySeconds ?? rules?.readySeconds ?? 60) * 1000;
  const left = deadline ? Math.max(0, Date.parse(deadline) - now) : null;
  const ranked = match.type === "RANKED";
  return (
    <section className="arena-ready" aria-label={t("Ready lobby")}>
      <p className="arena-kicker">{t("READY CHECK")}</p>
      <h2 className="arena-display arena-ready-title">{t("Both players must be ready.")}</h2>
      <p className="arena-lead">
        {rules?.timeLimitMinutes
          ? t("The {0}-minute match clock starts only when both players press Ready.", rules.timeLimitMinutes)
          : t("The match clock starts only when both players press Ready.")}
      </p>
      <div className="arena-faceoff">
        <ReadyPlate player={me} side="p1" you ranked={ranked} />
        <div className="arena-vs" aria-hidden="true">
          <span>VS</span>
        </div>
        <ReadyPlate player={opponent} side="p2" you={false} ranked={ranked} />
      </div>
      {left !== null && (
        <div className={`arena-lobby-timer${left <= 10_000 ? " is-critical" : ""}`}>
          <div className="arena-lobby-track">
            <div className="arena-lobby-fill" style={{ transform: `scaleX(${total ? Math.min(1, left / total) : 0})` }} />
          </div>
          <span className="arena-mono">{t("Lobby closes in {0}s.", Math.ceil(left / 1000))}</span>
        </div>
      )}
      <div className="arena-ready-actions">
        <button className="arena-btn arena-btn--xl" disabled={Boolean(busy) || Boolean(me?.ready)} onClick={onReady}>
          {busy === "ready" ? t("Sending ready…") : me?.ready ? t("Waiting for your opponent…") : t("I'm ready")}
        </button>
        {opponent?.ready && !me?.ready && <p className="arena-callout">{t("Your opponent is ready. Press Ready when you are.")}</p>}
      </div>
      <FightCard rules={rules} language={rules?.language ?? "python"} />
      <p className="arena-note">{t("Until both players are ready the problem stays hidden, so neither side can pre-read it.")}</p>
      <button className="arena-text-link is-danger" disabled={Boolean(busy)} onClick={onCancel}>
        {busy === "forfeit" ? t("Cancelling…") : t("Cancel ready lobby")}
      </button>
    </section>
  );
}
