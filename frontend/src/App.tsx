import { t } from "./lib/i18n";
import { useEffect, useRef, useState } from "react";
import { Provider, useStore } from "./lib/store";
import { Provider as AuthProvider, useAuth } from "./lib/auth";
import AvatarFace from "./components/Avatar";
import { Icon, Heading } from "./components/UI";
import { levelFor } from "./lib/progress.mjs";

import Home from "./pages/Home";
import Learn from "./pages/Learn";
import {
  ServerLearning,
  ServerProblems,
  ServerCopy,
} from "./pages/ServerPractice";

import Players from "./components/Players";
import PlayerProfile from "./components/PlayerProfile";
import Profile from "./pages/Profile";
import Chat from "./pages/Chat";
import Notifications, { NotificationsBell } from "./pages/Notifications";
import Trace from "./pages/Trace";
import Arena from "./pages/Arena";
import LeaderboardPage from "./pages/Leaderboard";
import SpectatePage from "./pages/Spectate";
import { configureBattleApi, heartbeatBattleActivity } from "./lib/battle-api";
import { battleServerOrigin } from "./lib/battle-socket";
const routes: { id: string; name: string; icon: string; hidden?: boolean }[] = [
  { id: "home", name: t("Overview"), icon: "home" },
  { id: "learn", name: t("Lessons"), icon: "learn" },
  { id: "algorithms", name: t("Challenges"), icon: "code" },
  { id: "copy", name: t("Typing Lab"), icon: "copy" },
  { id: "trace", name: t("Trace Practice"), icon: "code" },
  { id: "duel", name: t("Duel Arena"), icon: "duel" },
  { id: "friends", name: t("Friendly Battle"), icon: "friends" },
  { id: "leaderboard", name: t("Leaderboard"), icon: "duel" },
  { id: "spectate", name: t("Watch matches"), icon: "duel" },
  { id: "chat", name: t("Messages"), icon: "friends" },
  { id: "profile", name: t("My Profile"), icon: "profile" },
  { id: "notifications", name: t("Notifications"), icon: "profile", hidden: true },
  { id: "players", name: t("Find Players"), icon: "profile", hidden: true },
];
function Shell() {
  const { state, storageError, update } = useStore();
  const { status: authStatus, user } = useAuth();
  const account = authStatus === "authenticated" ? user : null;
  const serverAvatar = account?.avatarUrl ?? null;
  const identityLevel = account ? account.level : levelFor(state.xp);
  const xpInLevel = account ? account.xp % 100 : state.xp % 200;
  const xpSpan = account ? 100 : 200;
  const coins = account ? account.coins : state.coins;
  const [route, setRoute] = useState(() => location.hash.slice(1) || "home");
  useEffect(() => {
    if (authStatus !== "authenticated" || !user) return;
    const avatar = user.nickname.slice(0, 1).toUpperCase();
    if (user.nickname !== state.name || avatar !== state.avatar) {
      update({ name: user.nickname, avatar });
    }
  }, [authStatus, user, state.name, state.avatar, update]);
  // Any page counts as presence for an ACTIVE match. This keeps the 30-minute
  // AFK rule from firing after a reload or while the player visits a lesson.
  useEffect(() => {
    if (authStatus !== "authenticated" || !user) return;
    try {
      configureBattleApi({ baseUrl: battleServerOrigin() + "/api" });
    } catch {
      // Arena surfaces an invalid Battle origin; the default /api still works.
    }
    const beat = () => { void heartbeatBattleActivity().catch(() => {}); };
    beat();
    const timer = setInterval(beat, 30_000);
    return () => clearInterval(timer);
  }, [authStatus, user]);
  const [menuOpen, setMenuOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const handler = () => {
      setRoute(location.hash.slice(1) || "home");
      setMenuOpen(false);
      window.scrollTo(0, 0);
      mainRef.current?.focus();
    };
    window.addEventListener("hashchange", handler);
    return () => window.removeEventListener("hashchange", handler);
  }, []);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [menuOpen]);
  const [page, id, sub] = route.split("/");
  const current = routes.find((r) => r.id === page);
  useEffect(() => {
    document.title = `${current?.name || t("Page not found")} · WorldOfCodes`;
  }, [current]);
  return (
    <>
      <a
        className="skip"
        href="#content"
        onClick={(e) => {
          e.preventDefault();
          mainRef.current?.focus();
        }}
      >{t("Skip to content")}</a>
      <aside className={`sidebar${menuOpen ? " mobile-open" : ""}`}>
        <a className="brand" href="#home" aria-label={t("WorldOfCodes home")}>
          <span className="brandmark">
            <Icon name="logo" />
          </span>
          <span>{t("WorldOf")}<span>{t("Codes")}<span className="brand-period">.</span>
            </span>
          </span>
        </a>
        <div className="mobile-controls">
          <span className="mobile-coins">
            <Icon name="coin" />
            {coins}
          </span>
          <button
            aria-label={menuOpen ? t("Close navigation") : t("Open navigation")}
            aria-expanded={menuOpen}
            aria-controls="main-navigation"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <Icon name={menuOpen ? "close" : "menu"} />
          </button>
        </div>
        <div className="sidebar-interior" id="main-navigation">
          <div className="workspace">
            <span className="workspace-icon">
              <Icon name="planet" />
            </span>
            <div>{t("Your workspace")}<small>{t("A world of possibilities")}</small>
            </div>
            <span className="workspace-chapter">01</span>
          </div>
          <nav aria-label={t("Main navigation")}>
            {routes.filter((r) => !r.hidden).map((r, i) => (
              <div key={r.id}>
                {i === 0 || r.id === "duel" || r.id === "profile" ? (<div className="navlabel">
                    {i === 0 ? t("WORKSPACE") : r.id === "duel" ? t("PLAY & COMPETE") : t("PERSONAL")}
                  </div>) : null}
                <a
                  className={`navitem${page === r.id ? " active" : ""}`}
                  href={`#${r.id}`}
                  aria-current={page === r.id ? "page" : undefined}
                >
                  <Icon name={r.icon} />
                  <span>{r.name}</span>
                  {r.id === "duel" && <span className="badge">1v1</span>}
                  {page === r.id && <span className="nav-active-dot" />}
                </a>
              </div>
            ))}
          </nav>
          <div className="sidebar-bottom">
            <div className="journey">
              <div className="journey-top">
                <span className="mini-bolt">
                  <Icon name="bolt" />
                </span>
                <span>{t("YOUR NEXT LEVEL")}</span>
                <strong>{String(identityLevel + 1).padStart(2, "0")}</strong>
              </div>
              <div className="journey-progress">
                <span style={{ width: `${(xpInLevel / xpSpan) * 100}%` }} />
              </div>
              <p>
                <b>{xpInLevel}</b>{" "}{t("/ {0} XP", xpSpan)}{" "}<span>{t("Keep building.")}</span>
              </p>
            </div>
            <a href="#profile" className="account">
              <span className={`avatar frame-${state.frame}`}>
                <AvatarFace url={serverAvatar} name={state.name} />
              </span>
              <span>
                {state.name}
                <small>{t("Level {0} · Explorer", identityLevel)}</small>
              </span>
              <Icon name="settings" />
            </a>
          </div>
        </div>
      </aside>
      <div className="shell">
        <header>
          <div className="breadcrumb">
            <Icon name="home" />
            <span>/</span>
            <strong>{current?.name || "404"}</strong>
          </div>
          <div className="header-right">
            <span className="demo">
              <i /> {user ? t("Account connected") : t("Sign in to save progress")}
            </span>
            <NotificationsBell />
            <span className="balance">
              <Icon name="coin" />
              <b>{coins}</b>
              <span>{t("coins")}</span>
            </span>
            <a
              href="#profile"
              aria-label={t("Open profile")}
              className={`avatar small frame-${state.frame}`}
            >
              <AvatarFace url={serverAvatar} name={state.name} />
            </a>
          </div>
        </header>
        <main ref={mainRef} id="content" tabIndex={-1}>
          {storageError && (<div className="result error" role="alert">
              {t("Browser storage is unavailable. Changes may be lost when you close this page.")}
            </div>)}
          {page === "home" ? (<Home />) : page === "learn" ? (id === "python" || id === "sql" || sub?.endsWith("-lesson") || (id && sub === "server") ? (<ServerLearning key={route} lessonId={sub} languageId={id} />) : (<Learn key={route} languageId={id} lessonId={sub} />)) : page === "algorithms" ? (<ServerProblems key={route} id={id} />) : page === "trace" ? (<Trace key={id} id={id} />) : page === "copy" ? (<ServerCopy />) : page === "chat" ? (<Chat key={route} peerId={id} />) : page === "notifications" ? (<Notifications />) : page === "players" ? (account ? <Players me={account.id} /> : <a href="#profile">{t("Sign in to find players")}</a>) : page === "profile" ? (id && account && id!==account.id ? <PlayerProfile key={id} id={id} me={account.id}/> : <Profile />) : page === "duel" || page === "friends" ? (<Arena key={page} friendly={page === "friends"} />) : page === "leaderboard" ? (<LeaderboardPage />) : page === "spectate" ? (<SpectatePage key={route} id={id} />) : (<>
              <Heading
                title={t("A little off the path.")}
                description={t("That page does not exist. Your next step is waiting at home.")}
              />
              <a className="btn" href="#home">{t("Back to overview")}{" "}<Icon name="arrow" />
              </a>
            </>)}
        </main>
        <footer>
          <span>{t("© 2026 WorldOfCodes")}</span>
          <span>{t("Built, one line at a time.")}</span>
          <span className="footer-status">
            <i />{" "}{t("Chapter 01")}</span>
        </footer>
      </div>
    </>
  );
}
export default function App() {
  return (
    <AuthProvider>
      <Provider>
        <Shell />
      </Provider>
    </AuthProvider>
  );
}
