import { t } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { useStore } from "../lib/store";
import { languages, firstUnfinished, trackProgress } from "../lib/curriculum";

import { Icon } from "../components/UI";
import WorldArt from "../components/WorldArt";
export default function Home() {
  const { user } = useAuth();
  const { state } = useStore();
  const finished = user?.completedLessons ?? 0;
  const totalLessons = 6;
  const javascript = languages.find(
    (language) => language.id === "javascript",
  )!;
  const css = languages.find((language) => language.id === "css")!;
  const jsFinished = trackProgress(state.practice, javascript);
  const jsNext = firstUnfinished(state.practice, javascript);
  const cssFinished = trackProgress(state.practice, css);
  return (
    <>
      <div className="home-welcome">
        <div>
          <span className="eyebrow">{t("YOUR DEVELOPER JOURNEY")}</span>
          <h1>{t("Good to see you,")}{" "}<span>{user?.nickname ?? t("Explorer")}.</span>
          </h1>
        </div>
        <a href="#profile" className="welcome-level">
          <Icon name="sparkle" />
          <span>{t("Level")}{" "}{user?.level ?? 1}
            <small>{t("Just getting started")}</small>
          </span>
          <Icon name="arrow-up" />
        </a>
      </div>
      <section className="hero">
        <div className="hero-grid" aria-hidden="true" />
        <div className="hero-copy">
          <div className="hero-eyebrow">
            <span>01</span>{" "}{t("A NEW WORLD OF CODE")}</div>
          <h2>{t("You don’t find")}<br />{t("your potential.")}<br />
            <em>{t("You build it.")}</em>
          </h2>
          <p>{t("Learn the foundations. Sharpen your instincts.")}<br className="desktop-break" />{" "}{t("Turn every line of code into your next level.")}</p>
          <div className="hero-actions">
            <a className="btn" href="#learn/python">
              {finished ? t("Continue learning") : t("Start your journey")}
              <Icon name="arrow" />
            </a>
            <a className="hero-secondary" href="#algorithms">{t("Explore challenges")}{" "}<Icon name="arrow-up" />
            </a>
          </div>
          <div className="hero-footnote">
            <span>
              <Icon name="check-circle" />{" "}{t("Learn by doing")}</span>
            <span>
              <Icon name="check-circle" />{" "}{t("At your own pace")}</span>
          </div>
        </div>
        <WorldArt />
      </section>
      <section className="stats" aria-label={t("Your progress")}>
        <div className="stat">
          <span className="stat-icon">
            <Icon name="bolt" />
          </span>
          <div>
            <small>{t("Total experience")}</small>
            <strong>
              {user?.xp ?? 0}
              <span>{t("XP")}</span>
            </strong>
          </div>
          <span className="stat-detail">{t("Every step counts")}</span>
        </div>
        <div className="stat">
          <span className="stat-icon">
            <Icon name="learn" />
          </span>
          <div>
            <small>{t("Lessons completed")}</small>
            <strong>
              {String(finished).padStart(2, "0")}
              <span>/ {String(totalLessons).padStart(2, "0")}</span>
            </strong>
          </div>
          <span className="stat-detail">{t("Keep the momentum")}</span>
        </div>
        <div className="stat">
          <span className="stat-icon">
            <Icon name="flame" />
          </span>
          <div>
            <small>{t("Local practice days")}</small>
            <strong>
              {String(Object.keys(state.activity).length).padStart(2, "0")}
              <span>{t("days")}</span>
            </strong>
          </div>
          <span className="stat-detail">{t("Show up for yourself")}</span>
        </div>
        <div className="stat">
          <span className="stat-icon">
            <Icon name="coin" />
          </span>
          <div>
            <small>{t("Coin balance")}</small>
            <strong>
              {user?.coins ?? 0}
              <span>{t("coins")}</span>
            </strong>
          </div>
          <span className="stat-detail">{t("Earned by completing")}</span>
        </div>
      </section>
      <div className="home-main-grid">
        <section className="learning-section">
          <div className="section-head">
            <div>
              <span className="eyebrow">{t("ONE STEP AT A TIME")}</span>
              <h2>{t("Your lessons")}</h2>
            </div>
            <a className="text-link" href="#learn">{t("View all lessons")}{" "}<Icon name="arrow-up" />
            </a>
          </div>
          <a className="track-card js-track" href="#learn/javascript">
            <div className="track-art">
              <span className="js-tile">{t("JS")}</span>
              <span className="track-orbit orbit-one" />
              <span className="track-orbit orbit-two" />
              <span className="track-small-code">{t("const future = you;")}</span>
            </div>
            <div className="track-body">
              <div className="track-top">
                <span className="tag">{t("FOUNDATIONS")}</span>
                <span className="track-duration">{t("{0} lessons", javascript.lessons.length)}</span>
              </div>
              <h3>{t("Speak JavaScript.")}</h3>
              <p>{t("From your first variable to thinking in functions.")}</p>
              <div className="track-progress-row">
                <div className="progress">
                  <span
                    style={{
                      width: `${(jsFinished / javascript.lessons.length) * 100}%`,
                    }}
                  />
                </div>
                <span>
                  {Math.round((jsFinished / javascript.lessons.length) * 100)}%
                </span>
              </div>
              <div className="track-bottom">
                <span>
                  {jsFinished === javascript.lessons.length ? t("Completed · ready to review") : t("Up next: {0}", jsNext.title)}
                </span>
                <span className="round-arrow">
                  <Icon name="arrow" />
                </span>
              </div>
            </div>
          </a>
          <a className="track-card css-track" href="#learn/css">
            <div className="track-art">
              <div className="mini-layout">
                <span />
                <span />
                <span />
                <span />
              </div>
              <span className="track-small-code">{t("<make-it-yours />")}</span>
            </div>
            <div className="track-body">
              <div className="track-top">
                <span className="tag">{t("VISUAL LANGUAGE")}</span>
                <span className="track-duration">{t("{0} lessons", css.lessons.length)}</span>
              </div>
              <h3>{t("Style with CSS.")}</h3>
              <p>{t("From selectors to flexible, responsive layouts.")}</p>
              <div className="track-bottom">
                <span>
                  <Icon name="code" />{" "}{t("{0} of {1} lessons passed", cssFinished, css.lessons.length)}</span>
                <span className="round-arrow">
                  <Icon name="arrow" />
                </span>
              </div>
            </div>
          </a>
        </section>
        <aside className="home-right">
          <div className="section-head">
            <div>
              <span className="eyebrow">{t("PUT YOUR SKILLS TO WORK")}</span>
              <h2>{t("A little competition.")}</h2>
            </div>
          </div>
          <article className="arena-card">
            <div className="arena-card-top">
              <span className="eyebrow">{t("THE DUEL ARENA")}</span>
              <span className="arena-mode">
                1 <span>{t("vs")}</span> 1
              </span>
            </div>
            <div className="arena-art" aria-hidden="true">
              <div className="arena-player player-you">
                <Icon name="code" />
                <span>{t("YOU")}</span>
              </div>
              <span className="arena-versus">{t("VS")}</span>
              <div className="arena-player player-rival">
                <Icon name="terminal" />
                <span>{t("YOUR RIVAL")}</span>
              </div>
              <div className="arena-art-line" />
            </div>
            <h3>{t("Same problem.")}<br />{t("Different perspectives.")}</h3>
            <p>{t("Find your focus in the arena.")}<br />{t("Start with a solo rehearsal.")}</p>
            <a className="arena-link" href="#duel">{t("Step into the arena")}{" "}<Icon name="arrow-up" />
            </a>
            <span className="arena-preview-note">
              <i />{" "}{t("Live battles coming soon")}</span>
          </article>
          <a className="friend-nudge" href="#friends">
            <span className="friend-icon">
              <Icon name="friends" />
            </span>
            <div>
              <strong>{t("Better with a friend.")}</strong>
              <p>{t("Explore friendly battles")}</p>
            </div>
            <Icon name="arrow-up" />
          </a>
        </aside>
      </div>
      <section className="practice-row">
        <div className="section-head">
          <div>
            <span className="eyebrow">{t("FIND YOUR FLOW")}</span>
            <h2>{t("A different way to practice.")}</h2>
          </div>
        </div>
        <div className="practice-grid">
          <a className="practice-card" href="#algorithms">
            <span className="practice-number">01</span>
            <div>
              <h3>{t("Train your problem-solving.")}</h3>
              <p>{t("Explore algorithms, one challenge at a time.")}</p>
            </div>
            <Icon name="arrow-up" />
          </a>
          <a className="practice-card" href="#copy">
            <span className="practice-number">02</span>
            <div>
              <h3>{t("Get into a coding rhythm.")}</h3>
              <p>{t("Build accuracy in the Typing Lab.")}</p>
            </div>
            <Icon name="arrow-up" />
          </a>
        </div>
      </section>
    </>
  );
}
