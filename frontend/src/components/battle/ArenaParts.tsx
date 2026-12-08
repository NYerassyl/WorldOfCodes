import { useEffect, useState } from "react";
import { t } from "../../lib/i18n";
import type { BattlePlayer, CaseResult, MatchRules } from "../../lib/battle-api";
import { DIFFICULTY_LABEL, caseLabel, formatClock, initialOf, languageOf, leagueFor, leagueLabel } from "./arena-kit";
import { useNow, usePrevious } from "./arena-fx";

export type Side = "p1" | "p2";

export function Avatar({ player, side, size = "md" }: { player?: Pick<BattlePlayer, "user"> | null; side: Side; size?: "sm" | "md" | "lg" }) {
  const url = player?.user.avatarUrl;
  return (
    <span className={`arena-avatar arena-avatar--${side} arena-avatar--${size}`} aria-hidden="true">
      {url ? <img src={url} alt="" /> : initialOf(player?.user.nickname)}
    </span>
  );
}

/** League emblem: a hexagon in the league colour with the league's first letter. */
export function LeagueEmblem({ points, size = 28 }: { points: number; size?: number }) {
  const league = leagueFor(points);
  return (
    <svg className="arena-emblem" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" style={{ color: league.color }}>
      <path d="M16 1.8 28.3 8.9v14.2L16 30.2 3.7 23.1V8.9Z" fill="currentColor" opacity=".18" />
      <path d="M16 1.8 28.3 8.9v14.2L16 30.2 3.7 23.1V8.9Z" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M16 7.5 23.4 11.8v8.4L16 24.5l-7.4-4.3v-8.4Z" fill="currentColor" opacity=".55" />
      <text x="16" y="19.6" textAnchor="middle" fontSize="9" fontWeight="800" fill="#121019">
        {league.name[0]}
      </text>
    </svg>
  );
}

export function LeagueChip({ points }: { points: number }) {
  const league = leagueFor(points);
  return (
    <span className="arena-league" style={{ color: league.color }}>
      <LeagueEmblem points={points} size={18} />
      <span>{leagueLabel(league.name)}</span>
    </span>
  );
}

/**
 * Submission "life bar": one cell per allowed submission. A failed submission
 * breaks the cell nearest the centre, like a hit in a fighting game.
 */
export function LifeBar({ limit, used, solved, side, label }: { limit: number; used: number; solved: boolean; side: Side; label: string }) {
  const remaining = Math.max(0, limit - used);
  const previous = usePrevious(used);
  const [breaking, setBreaking] = useState<number | null>(null);
  useEffect(() => {
    if (previous === undefined || used <= previous || solved) return;
    setBreaking(Math.max(0, limit - used));
    const timer = setTimeout(() => setBreaking(null), 900);
    return () => clearTimeout(timer);
    // Only a change in `used` should break a cell.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [used]);
  return (
    <div
      className={`arena-life arena-life--${side}${solved ? " is-solved" : ""}`}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={limit}
      aria-valuenow={solved ? limit : remaining}
    >
      {Array.from({ length: limit }, (_, index) => (
        <span
          key={index}
          className={`arena-life-cell${solved || index < remaining ? " is-alive" : " is-spent"}${breaking === index ? " is-breaking" : ""}`}
        />
      ))}
    </div>
  );
}

/** Hidden-test meter: green for passed cases, red for the failing one, dim for cases not run. */
export function CaseStrip({ cases, total, reveal = false, compact = false }: { cases?: CaseResult[]; total: number; reveal?: boolean; compact?: boolean }) {
  const count = Math.max(total, cases?.length ?? 0);
  if (!count) return null;
  return (
    <ol className={`arena-cases${compact ? " is-compact" : ""}${reveal ? " is-reveal" : ""}`} aria-label={t("Hidden test results")}>
      {Array.from({ length: count }, (_, index) => {
        const item = cases?.find((row) => row.position === index);
        const status = item?.status ?? "NOT_RUN";
        const tone = status === "PASSED" ? "pass" : status === "NOT_RUN" ? "idle" : "hit";
        return (
          <li
            key={index}
            className={`arena-case tone-${tone}`}
            style={{ animationDelay: reveal ? `${index * 70}ms` : undefined }}
            title={`${t("Test {0}", index + 1)}: ${caseLabel(status)}${item?.timeMs != null ? ` · ${t("{0} ms", item.timeMs)}` : ""}`}
          >
            <span className="sr-only">{`${t("Test {0}", index + 1)}: ${caseLabel(status)}`}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Round clock: digits in the middle of a ring that empties as time runs out. */
export function RoundClock({ startedAt, limitMinutes, running }: { startedAt: string | null; limitMinutes: number; running: boolean }) {
  const now = useNow(250, running);
  const total = limitMinutes * 60_000;
  const start = startedAt ? Date.parse(startedAt) : Number.NaN;
  const left = Number.isFinite(start) ? Math.max(0, start + total - now) : total;
  const ratio = total ? left / total : 0;
  const urgency = left <= 60_000 ? "critical" : left <= 300_000 ? "warning" : "calm";
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className={`arena-clock is-${urgency}${left === 0 ? " is-over" : ""}`} role="timer" aria-label={t("Time left: {0}", formatClock(left))}>
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle className="arena-clock-track" cx="60" cy="60" r={radius} />
        <circle
          className="arena-clock-fill"
          cx="60"
          cy="60"
          r={radius}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - ratio)}
        />
      </svg>
      <span className="arena-clock-digits">{formatClock(left)}</span>
      <span className="arena-clock-label">{left === 0 ? t("Time is up") : t("Time left")}</span>
    </div>
  );
}

/** "Tale of the tape" for the match terms. Every term is visible before the first submission. */
export function FightCard({ rules, language, difficulty }: { rules: MatchRules | null; language: string; difficulty?: string | null }) {
  if (!rules) return null;
  const level = rules.difficulty ?? difficulty ?? null;
  const tiles: [string, string][] = [
    [t("Time limit"), t("{0} min", rules.timeLimitMinutes)],
    [t("Language"), languageOf(rules.language ?? language).name],
    [t("Problem difficulty"), level ? DIFFICULTY_LABEL[level] ?? level : t("Any")],
    [t("Test cases"), rules.testCaseCount != null ? String(rules.testCaseCount) : "—"],
    [t("Submissions"), t("{0} per player", rules.submissionLimit)],
  ];
  const terms: [string, string][] = [
    [t("Winner"), t("Fastest accepted solution")],
    [t("Compile/runtime errors"), t("Count as one submission")],
    [t("Case timeout"), t("Counts as one submission")],
    [t("Draw"), t("If both players use all submissions or time runs out")],
    ...(rules.readySeconds ? [[t("Ready check"), t("{0} seconds for both players", rules.readySeconds)] as [string, string]] : []),
  ];
  return (
    <section className="arena-fightcard" aria-label={t("Match rules")}>
      <div className="arena-fightcard-head">
        <span className="arena-kicker">{t("MATCH RULES")}</span>
        <span className="arena-fightcard-sub">{t("Confirmed before the first submission.")}</span>
      </div>
      <dl className="arena-tape">
        {tiles.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <dl className="arena-terms">
        {terms.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
