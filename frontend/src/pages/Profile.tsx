import { t, uiLanguage, setUiLanguage, UI_LANGUAGES, type UiLanguage } from "../lib/i18n";
import { useEffect, useState } from "react";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { levelFor } from "../lib/progress.mjs";
import { Heading, Icon } from "../components/UI";
import PlayerProfile from "../components/PlayerProfile";
import Players from "../components/Players";
import AccountPanel from "../components/AccountPanel";
import AvatarFace from "../components/Avatar";
import { ThemeSwitcher } from "../components/ThemeSwitcher";
import { Select } from "../components/Select";
import "./community.css";
export default function Profile() {
  const { state, update } = useStore();
  const { status, user } = useAuth();
  const account = status === "authenticated" ? user : null;
  const signedIn = account !== null;
  const [name, setName] = useState(state.name);
  const [bio, setBio] = useState(state.bio);
  const [frame, setFrame] = useState(state.frame);
  const [message, setMessage] = useState("");
  const level = account ? account.level : levelFor(state.xp);
  const xpInLevel = account ? account.xp % 100 : state.xp % 200;
  const xpSpan = account ? 100 : 200;
  useEffect(() => {
    setName(state.name);
  }, [state.name]);
  function save(e: React.FormEvent) {
    e.preventDefault();
    if (signedIn) {
      update({ bio: bio.trim(), frame });
      setMessage(t("Your device preferences have been saved."));
      return;
    }
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 24) {
      setMessage(t("Your name must be between 2 and 24 characters."));
      return;
    }
    if (!user && state.renamed && trimmed !== state.name) {
      setMessage(
        t("Your free name change has been used. Paid changes are not available yet."),
      );
      return;
    }
    update({
      name: trimmed,
      bio: bio.trim(),
      frame,
      avatar: trimmed.slice(0, 1).toUpperCase(),
      renamed: state.renamed || trimmed !== state.name,
    });
    setMessage(t("Your profile has been saved in this browser."));
  }
  const displayName = account?.displayName ?? account?.nickname ?? state.name;
  const handle = (account?.nickname ?? displayName).trim().toLowerCase().replace(/\s+/g, "_");
  return (
    <>
      <Heading
        title={t("Your developer identity")}
        description={t("Every lesson, every challenge, every step forward.")}
      >
        <a className="btn secondary" href="#learn">{t("Continue learning")}{" "}<Icon name="arrow" />
        </a>
      </Heading>
      <section className="profile-hero" aria-label={t("Profile overview")}>
        <div className="profile-cover">
          <div className="cover-badges">
            <span>{t("CHAPTER 01")}</span>
            <span>{t("BUILDING IN PUBLIC")}</span>
          </div>
          <span className="cover-handle">&lt;{handle} /&gt;</span>
          <span className="cover-glow" aria-hidden="true" />
        </div>
        <div className="profile-identity">
          <span className={`avatar frame-${state.frame}`}>
            <AvatarFace url={account?.avatarUrl ?? null} name={displayName} />
          </span>
          <div className="identity-copy">
            <div className="identity-title">
              <h2>{displayName}</h2>
              <span className="tag profile-level">{t("LVL {0} · BEGINNER", level)}</span>
            </div>
            <p>{account ? account.bio : state.bio}</p>
          </div>
          <div className="identity-xp">
            <span>
              <b>{xpInLevel}</b>{" "}{t("/ {0} XP to level", xpSpan)}{" "}{level + 1}
            </span>
            <div className="progress">
              <span style={{ width: `${(xpInLevel / xpSpan) * 100}%` }} />
            </div>
          </div>
        </div>
      </section>
      <div className="profile-grid">
        <div className="profile-main">
          <section className="panel">
            <div className="section-head">
              <h2>{t("Your progress")}</h2>
              <span className="tag">{t("ACCOUNT PROGRESS")}</span>
            </div>
            <div className="profile-numbers">
              <div>
                <strong>{user?.xp ?? 0}</strong>
                <span>{t("Total XP")}</span>
              </div>
              <div>
                <strong>{user?.coins ?? 0}</strong>
                <span>{t("Coins")}</span>
              </div>
              <div>
                <strong>{user?.completedLessons ?? 0}</strong>
                <span>{t("Lessons")}</span>
              </div>
              <div>
                <strong className="muted-value">—</strong>
                <span>{t("Rating")}</span>
              </div>
            </div>
          </section>
          {account && <PlayerProfile key={account.id} id={account.id} me={account.id}/>}
          <AccountPanel />
          {account && <Players key={account.id} me={account.id}/>}
        </div>
        <aside className="profile-side">
          <section className="panel settings-panel" aria-labelledby="settings-title">
            <h2 id="settings-title">{t("Settings")}</h2>
            <label htmlFor="ui-language">{t("Site language")}</label>
            <Select
              id="ui-language"
              value={uiLanguage}
              onChange={(next) => setUiLanguage(next as UiLanguage)}
              options={Object.entries(UI_LANGUAGES).map(([id, name]) => ({ value: id, label: name }))}
            />
            <small className="muted">{t("Interface language. Saved in this browser.")}</small>
            <span className="settings-label">{t("Theme")}</span>
            <ThemeSwitcher labels />
            <small className="muted">{t("Dark, light, or the same as your device. Saved in this browser.")}</small>
          </section>
          <section className="panel">
            <div className="section-head">
              <h2>{t("Make it yours")}</h2>
              <span className="tag">{t("LOCAL PREVIEW")}</span>
            </div>
            <form className="profile-form" onSubmit={save}>
              {signedIn ? (<p className="muted">
                  {t("Edit your public profile in the Account panel above.")}
                </p>) : (<>
                  <label>{t("Display name")}<input
                      required
                      minLength={2}
                      maxLength={24}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <small className="muted">
                    {state.renamed ? t("Your free name change has been used.") : t("Your first name change is free.")}
                  </small>
                </>)}
              {!signedIn && <label>
                {t("About you")}
                <input
                  maxLength={100}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                />
              </label>}
              <fieldset className="frame-picker">
                <legend>{t("Avatar frame · free collection")}</legend>
                {[
                  { id: "sage", name: t("Sage") },
                  { id: "sand", name: t("Sand") },
                  { id: "slate", name: t("Slate") },
                ].map((f) => (
                  <label className={`frame-choice frame-${f.id}`} key={f.id}>
                    <input
                      type="radio"
                      name="frame"
                      value={f.id}
                      checked={frame === f.id}
                      onChange={() => setFrame(f.id)}
                    />
                    {f.name}
                  </label>
                ))}
              </fieldset>
              <button className="btn" type="submit">{t("Save changes")}</button>
              {message && (<p className="result" role="status">
                  {message}
                </p>)}
            </form>
          </section>
        </aside>
      </div>
    </>
  );
}
