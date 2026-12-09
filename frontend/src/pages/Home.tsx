import { useEffect, useState, type CSSProperties } from "react";
import { t } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { useStore } from "../lib/store";
import { getBattleRating, type Rating } from "../lib/battle-api";
import { useWorldTracks, nextTrack, type WorldTrack } from "../lib/world-tracks";
import { Icon } from "../components/UI";
import CodePlanet from "../components/world/CodePlanet";
import { LeagueEmblem } from "../components/battle/ArenaParts";
import { leagueFor, leagueLabel } from "../components/battle/arena-kit";
import "./home.css";

function WorldMeter({ tracks }: { tracks: WorldTrack[] }) {
  const lit = tracks.reduce((sum, track) => sum + track.done, 0);
  const known = tracks.every((track) => track.total !== null);
  const total = known ? tracks.reduce((sum, track) => sum + (track.total ?? 0), 0) : 0;
  const share = total ? lit / total : 0;
  return (
    <div className="world-meter">
      <div className="world-meter-head">
        <strong className="world-meter-value">{Math.round(share * 100)}%</strong>
        <span>{t("of your world is lit: {0} of {1} lessons passed", lit, total || "…")}</span>
      </div>
      <div className="world-meter-bar" role="img" aria-label={t("{0} of {1} lessons passed", lit, total || "…")}>
        {tracks.map((track) =>
          track.done > 0 && total ? (
            <span key={track.id} style={{ width: `${(track.done / total) * 100}%`, background: track.color }} title={`${track.name}: ${track.done}`} />
          ) : null,
        )}
      </div>
    </div>
  );
}

function ContinentCard({ track }: { track: WorldTrack }) {
  const finished = track.total !== null && track.done >= track.total && track.total > 0;
  return (
    <a className="continent" href={track.href} style={{ "--track": track.color } as CSSProperties}>
      <div className="continent-top">
        <span className="continent-badge">{track.badge}</span>
        <span className="continent-source">{track.synced ? t("Saved to your account") : t("Saved in this browser")}</span>
      </div>
      <h3>{track.name}</h3>
      <p>{track.tagline}</p>
      <div className="continent-progress" aria-hidden="true">
        <span style={{ width: `${track.progress * 100}%` }} />
      </div>
      <div className="continent-foot">
        <span>{track.total === null ? t("Loading lessons…") : t("{0} of {1} lessons passed", track.done, track.total)}</span>
        <span className="continent-next">
          {finished ? t("Completed") : track.next ? t("Next: {0}", track.next) : track.done ? t("Continue") : t("Start")}
          <Icon name="arrow" />
        </span>
      </div>
    </a>
  );
}

export default function Home() {
  const { user } = useAuth();
  const { state } = useStore();
  const { tracks } = useWorldTracks();
  const next = nextTrack(tracks);
  const [rating, setRating] = useState<Rating | null>(null);
  useEffect(() => {
    if (!user) {
      setRating(null);
      return;
    }
    let active = true;
    getBattleRating()
      .then((value) => {
        if (active) setRating(value);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.id]);
  const days = Object.keys(state.activity).length;
  const league = rating ? leagueFor(rating.points) : null;

  return (
    <div className="home">
      <section className="world-hero" aria-labelledby="world-title">
        <div className="world-copy">
          <span className="world-kicker">{t("WORLDOFCODES · YOUR WORLD")}</span>
          <h1 id="world-title" className="world-title">
            {user ? t("Welcome back, {0}.", user.nickname) : t("A world built from code.")}
          </h1>
          <p className="world-lead">
            {t("Every lesson you pass lights up part of the planet. Each continent is a language, and its glowing share is your progress.")}
          </p>
          <WorldMeter tracks={tracks} />
          <div className="world-actions">
            <a className="btn btn-lg" href={next?.href ?? "#learn"}>
              {next && next.done > 0 ? t("Continue {0}", next.name) : t("Start with {0}", next?.name ?? "Python")}
              <Icon name="arrow" />
            </a>
            <a className="btn secondary btn-lg" href="#duel">
              <Icon name="duel" />
              {t("Enter the arena")}
            </a>
          </div>
          <dl className="world-stats">
            <div>
              <dt>{t("Experience")}</dt>
              <dd>
                {user?.xp ?? 0}
                <small>{t("XP")}</small>
              </dd>
            </div>
            <div>
              <dt>{t("Level")}</dt>
              <dd>{user?.level ?? 1}</dd>
            </div>
            <div>
              <dt>{t("Coins")}</dt>
              <dd className="is-gold">{user?.coins ?? 0}</dd>
            </div>
            <div>
              <dt>{t("Practice days")}</dt>
              <dd>{days}</dd>
            </div>
          </dl>
          {!user && (
            <p className="world-signin">
              <a href="#profile">{t("Sign in")}</a> {t("to save your progress and appear on the leaderboard.")}
            </p>
          )}
        </div>
        <div className="world-stage">
          <CodePlanet tracks={tracks} />
        </div>
      </section>

      <section className="home-section" aria-labelledby="continents-title">
        <div className="section-head">
          <div>
            <span className="eyebrow">{t("CONTINENTS")}</span>
            <h2 id="continents-title">{t("{0} languages, one world.", tracks.length)}</h2>
          </div>
          <a className="text-link" href="#learn">
            {t("View all lessons")} <Icon name="arrow-up" />
          </a>
        </div>
        <div className="continents">
          {tracks.map((track) => (
            <ContinentCard key={track.id} track={track} />
          ))}
        </div>
      </section>

      <section className="home-section home-play" aria-labelledby="play-title">
        <div className="section-head">
          <div>
            <span className="eyebrow">{t("PUT YOUR SKILLS TO WORK")}</span>
            <h2 id="play-title">{t("Test what you know.")}</h2>
          </div>
        </div>
        <div className="play-grid">
          <a className="arena-tile" href="#duel">
            <div className="arena-tile-top">
              <span className="arena-tile-mode">1 VS 1</span>
              {rating && league ? (
                <span className="arena-tile-rating" style={{ color: league.color }}>
                  <LeagueEmblem points={rating.points} size={22} />
                  {leagueLabel(league.name)} · <b>{rating.points}</b>
                </span>
              ) : (
                <span className="arena-tile-rating">{t("Ranked and friendly matches")}</span>
              )}
            </div>
            <h3>{t("Same problem. First accepted solution wins.")}</h3>
            <p>{t("Pick a language, press Ready, and race another player under the same rules: 30 minutes and 3 submissions each.")}</p>
            <span className="arena-tile-cta">
              {t("Find ranked opponent")} <Icon name="arrow" />
            </span>
          </a>
          <div className="play-side">
            <a className="play-card" href="#friends">
              <span className="play-icon">
                <Icon name="friends" />
              </span>
              <span>
                <strong>{t("Friendly Battle")}</strong>
                <small>{t("Invite a friend with a code. No rating at stake.")}</small>
              </span>
              <Icon name="arrow-up" />
            </a>
            <a className="play-card" href="#spectate">
              <span className="play-icon">
                <Icon name="eye" />
              </span>
              <span>
                <strong>{t("Watch matches")}</strong>
                <small>{t("Follow live ranked matches and replay both solutions.")}</small>
              </span>
              <Icon name="arrow-up" />
            </a>
            <a className="play-card" href="#leaderboard">
              <span className="play-icon">
                <Icon name="ranking" />
              </span>
              <span>
                <strong>{t("Leaderboard")}</strong>
                <small>{t("Seven leagues from Bronze to Grandmaster.")}</small>
              </span>
              <Icon name="arrow-up" />
            </a>
          </div>
        </div>
      </section>

      <section className="home-section" aria-labelledby="practice-title">
        <div className="section-head">
          <div>
            <span className="eyebrow">{t("FIND YOUR FLOW")}</span>
            <h2 id="practice-title">{t("A different way to practice.")}</h2>
          </div>
        </div>
        <div className="practice-tiles">
          <a className="practice-tile" href="#algorithms">
            <Icon name="code" />
            <strong>{t("Train your problem-solving.")}</strong>
            <small>{t("Explore algorithms, one challenge at a time.")}</small>
          </a>
          <a className="practice-tile" href="#copy">
            <Icon name="copy" />
            <strong>{t("Get into a coding rhythm.")}</strong>
            <small>{t("Build accuracy in the Typing Lab.")}</small>
          </a>
          <a className="practice-tile" href="#trace">
            <Icon name="trace" />
            <strong>{t("Read code like a computer.")}</strong>
            <small>{t("Trace what a program prints, line by line.")}</small>
          </a>
        </div>
      </section>
    </div>
  );
}
