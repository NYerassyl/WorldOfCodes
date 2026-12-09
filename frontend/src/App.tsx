import { t } from "./lib/i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Provider, useStore } from "./lib/store";
import { Provider as AuthProvider, useAuth } from "./lib/auth";
import AvatarFace from "./components/Avatar";
import { Icon, Heading } from "./components/UI";
import { CommandPalette, type PaletteItem } from "./components/CommandPalette";
import { ThemeSwitcher } from "./components/ThemeSwitcher";
import { setThemePreference } from "./lib/theme";
import { levelFor } from "./lib/progress.mjs";
import { languages } from "./lib/curriculum";

import Home from "./pages/Home";
import Learn from "./pages/Learn";
import { ServerLearning, ServerProblems } from "./pages/ServerPractice";
import PythonCourse from "./pages/PythonCourse";
import TypingLab from "./pages/TypingLab";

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

type Route = { id: string; name: string; icon: string; group: "learn" | "compete" | "you"; hidden?: boolean; keywords: string };
const routes: Route[] = [
  { id: "home", name: t("Overview"), icon: "globe", group: "learn", keywords: "overview home planet world" },
  { id: "learn", name: t("Lessons"), icon: "learn", group: "learn", keywords: "lessons courses learn" },
  { id: "algorithms", name: t("Challenges"), icon: "code", group: "learn", keywords: "challenges problems algorithms practice" },
  { id: "copy", name: t("Typing Lab"), icon: "copy", group: "learn", keywords: "typing lab copy speed wpm monkeytype" },
  { id: "trace", name: t("Trace Practice"), icon: "trace", group: "learn", keywords: "trace practice read code" },
  { id: "duel", name: t("Duel Arena"), icon: "duel", group: "compete", keywords: "duel arena ranked battle 1v1" },
  { id: "friends", name: t("Friendly Battle"), icon: "friends", group: "compete", keywords: "friendly battle invite friend" },
  { id: "leaderboard", name: t("Leaderboard"), icon: "ranking", group: "compete", keywords: "leaderboard ranking season league" },
  { id: "spectate", name: t("Watch matches"), icon: "eye", group: "compete", keywords: "watch spectate live matches" },
  { id: "chat", name: t("Messages"), icon: "chat", group: "you", keywords: "messages chat" },
  { id: "profile", name: t("My Profile"), icon: "profile", group: "you", keywords: "profile account settings language" },
  { id: "notifications", name: t("Notifications"), icon: "profile", group: "you", hidden: true, keywords: "notifications alerts" },
  { id: "players", name: t("Find Players"), icon: "friends", group: "you", hidden: true, keywords: "players find people follow" },
];
const GROUPS: { id: Route["group"]; label: string }[] = [
  { id: "learn", label: t("LEARN") },
  { id: "compete", label: t("PLAY & COMPETE") },
  { id: "you", label: t("PERSONAL") },
];
const QUICK = ["home", "learn", "algorithms", "duel", "profile"];
const RAIL_KEY = "worldofcodes-rail";
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function readRail() {
  try {
    return localStorage.getItem(RAIL_KEY) === "collapsed";
  } catch {
    return false;
  }
}

/** XP progress inside the current level as a small ring. */
function LevelRing({ value, size = 36 }: { value: number; size?: number }) {
  const radius = size / 2 - 3;
  const circumference = 2 * Math.PI * radius;
  return (
    <svg className="level-ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={radius} className="level-ring-track" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        className="level-ring-fill"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - Math.max(0, Math.min(1, value)))}
      />
    </svg>
  );
}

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
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readRail);
  const [palette, setPalette] = useState(false);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (authStatus !== "authenticated" || !user) return;
    const avatar = user.nickname.slice(0, 1).toUpperCase();
    if (user.nickname !== state.name || avatar !== state.avatar) update({ name: user.nickname, avatar });
  }, [authStatus, user, state.name, state.avatar, update]);
  // Any page counts as presence for an ACTIVE match. This keeps the AFK rule
  // from firing after a reload or while the player visits a lesson.
  useEffect(() => {
    if (authStatus !== "authenticated" || !user) return;
    try {
      configureBattleApi({ baseUrl: battleServerOrigin() + "/api" });
    } catch {
      // Arena surfaces an invalid Battle origin; the default /api still works.
    }
    const beat = () => {
      void heartbeatBattleActivity().catch(() => {});
    };
    beat();
    const timer = setInterval(beat, 30_000);
    return () => clearInterval(timer);
  }, [authStatus, user]);
  useEffect(() => {
    const handler = () => {
      setRoute(location.hash.slice(1) || "home");
      setMenuOpen(false);
      window.scrollTo(0, 0);
      mainRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener("hashchange", handler);
    return () => window.removeEventListener("hashchange", handler);
  }, []);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPalette((open) => !open);
      } else if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);
  const toggleRail = () => {
    setCollapsed((value) => {
      try {
        localStorage.setItem(RAIL_KEY, value ? "expanded" : "collapsed");
      } catch {
        /* storage may be denied */
      }
      return !value;
    });
  };

  const [page, id, sub] = route.split("/");
  const current = routes.find((r) => r.id === page);
  const group = GROUPS.find((g) => g.id === current?.group);
  useEffect(() => {
    document.title = `${current?.name || t("Page not found")} · WorldOfCodes`;
  }, [current]);

  const paletteItems = useMemo<PaletteItem[]>(
    () => [
      ...routes.map((r) => ({
        id: `page-${r.id}`,
        label: r.name,
        hint: t("Page"),
        href: `#${r.id}`,
        icon: r.icon,
        keywords: r.keywords,
      })),
      ...languages.map((language) => ({
        id: `course-${language.id}`,
        label: t("{0} course", language.name),
        hint: t("Course"),
        href: `#learn/${language.id}`,
        icon: "learn",
        keywords: `${language.name} ${language.id} course lessons`,
      })),
      { id: "course-sql", label: t("{0} course", "SQL"), hint: t("Course"), href: "#learn/sql", icon: "learn", keywords: "sql database course" },
      { id: "act-ranked", label: t("Find ranked opponent"), hint: t("Action"), href: "#duel", icon: "duel", keywords: "queue match ranked play" },
      { id: "act-invite", label: t("Create invitation"), hint: t("Action"), href: "#friends", icon: "friends", keywords: "invite friend code" },
      { id: "act-language", label: t("Change the site language"), hint: t("Action"), href: "#profile", icon: "settings", keywords: "language kazakh russian english тіл язык" },
      { id: "act-players", label: t("Find Players"), hint: t("Action"), href: "#players", icon: "friends", keywords: "players people follow" },
      { id: "theme-dark", label: t("Use the dark theme"), hint: t("Theme"), run: () => setThemePreference("dark"), icon: "moon", keywords: "theme dark night тақырып түнгі тема тёмная" },
      { id: "theme-light", label: t("Use the light theme"), hint: t("Theme"), run: () => setThemePreference("light"), icon: "sun", keywords: "theme light day тақырып жарық тема светлая" },
      { id: "theme-system", label: t("Match the device theme"), hint: t("Theme"), run: () => setThemePreference("system"), icon: "monitor", keywords: "theme device system auto тақырып құрылғы тема устройство" },
    ],
    [],
  );
  const closePalette = useCallback(() => setPalette(false), []);
  const shortcut = isMac ? "⌘K" : "Ctrl K";

  return (
    <>
      <a
        className="skip"
        href="#content"
        onClick={(e) => {
          e.preventDefault();
          mainRef.current?.focus();
        }}
      >
        {t("Skip to content")}
      </a>
      <aside className={`sidebar${menuOpen ? " mobile-open" : ""}${collapsed ? " is-collapsed" : ""}`}>
        <div className="sidebar-top">
          <a className="brand" href="#home" aria-label={t("WorldOfCodes home")}>
            <span className="brandmark" aria-hidden="true">
              <svg viewBox="0 0 40 40" width="40" height="40">
                <circle cx="20" cy="20" r="13" className="brandmark-planet" />
                <ellipse cx="20" cy="20" rx="19" ry="6.5" className="brandmark-ring" transform="rotate(-24 20 20)" />
                <path d="M14.5 17.5 11.5 20l3 2.5M25.5 17.5l3 2.5-3 2.5M21.5 15.5l-3 9" className="brandmark-code" />
              </svg>
            </span>
            <span className="brand-word">
              World<span>Of</span>Codes
            </span>
          </a>
          <button className="rail-toggle" onClick={toggleRail} aria-label={collapsed ? t("Expand navigation") : t("Collapse navigation")} aria-pressed={collapsed}>
            <Icon name="collapse" />
          </button>
          <div className="mobile-controls">
            <button className="mobile-search" aria-label={t("Search")} onClick={() => setPalette(true)}>
              <Icon name="search" />
            </button>
            <button
              aria-label={menuOpen ? t("Close navigation") : t("Open navigation")}
              aria-expanded={menuOpen}
              aria-controls="main-navigation"
              onClick={() => setMenuOpen(!menuOpen)}
            >
              <Icon name={menuOpen ? "close" : "menu"} />
            </button>
          </div>
        </div>
        <div className="sidebar-interior" id="main-navigation">
          <button className="search-trigger" onClick={() => setPalette(true)}>
            <Icon name="search" />
            <span>{t("Search")}</span>
            <kbd>{shortcut}</kbd>
          </button>
          <nav aria-label={t("Main navigation")}>
            {GROUPS.map((g) => (
              <div className="navgroup" key={g.id}>
                <div className="navlabel">{g.label}</div>
                {routes
                  .filter((r) => r.group === g.id && !r.hidden)
                  .map((r) => (
                    <a
                      key={r.id}
                      className={`navitem${page === r.id ? " active" : ""}`}
                      href={`#${r.id}`}
                      aria-current={page === r.id ? "page" : undefined}
                      title={collapsed ? r.name : undefined}
                    >
                      <Icon name={r.icon} />
                      <span>{r.name}</span>
                      {r.id === "duel" && <span className="badge">1v1</span>}
                    </a>
                  ))}
              </div>
            ))}
          </nav>
          <div className="sidebar-bottom">
            <ThemeSwitcher className="sidebar-theme" compact={collapsed} />
            <a href="#profile" className="level-card" title={t("Level {0}", identityLevel)}>
              <span className="level-card-ring">
                <LevelRing value={xpInLevel / xpSpan} size={40} />
                <b>{identityLevel}</b>
              </span>
              <span className="level-card-copy">
                <strong>{t("Level {0}", identityLevel)}</strong>
                <small>{t("{0} / {1} XP to level {2}", xpInLevel, xpSpan, identityLevel + 1)}</small>
              </span>
            </a>
            <a href="#profile" className="account">
              <span className={`avatar frame-${state.frame}`}>
                <AvatarFace url={serverAvatar} name={state.name} />
              </span>
              <span className="account-copy">
                {state.name}
                <small>{account ? t("My Profile") : t("Sign in to save progress")}</small>
              </span>
              <Icon name="settings" />
            </a>
          </div>
        </div>
      </aside>
      <div className={`shell${collapsed ? " is-wide" : ""}`}>
        <header className="topbar">
          <div className="topbar-title">
            {group && <span className="topbar-crumb">{group.label}</span>}
            <strong>{current?.name || "404"}</strong>
          </div>
          <button className="topbar-search" onClick={() => setPalette(true)}>
            <Icon name="search" />
            <span>{t("Jump to a course, page or action…")}</span>
            <kbd>{shortcut}</kbd>
          </button>
          <div className="header-right">
            {!account && (
              <a className="topbar-signin" href="#profile">
                {t("Sign in")}
              </a>
            )}
            <NotificationsBell />
            <span className="balance" title={t("Coin balance")}>
              <Icon name="coin" />
              <b>{coins}</b>
              <span className="sr-only">{t("coins")}</span>
            </span>
            <a href="#profile" aria-label={t("Open profile")} className={`avatar small frame-${state.frame}`}>
              <AvatarFace url={serverAvatar} name={state.name} />
            </a>
          </div>
        </header>
        <main ref={mainRef} id="content" tabIndex={-1} className={`page-${page || "home"}`}>
          {storageError && (
            <div className="result error" role="alert">
              {t("Browser storage is unavailable. Changes may be lost when you close this page.")}
            </div>
          )}
          {page === "home" ? (
            <Home />
          ) : page === "learn" ? (
            id === "python" ? (
              <PythonCourse key={route} topicId={sub} />
            ) : id === "sql" || sub?.endsWith("-lesson") || (id && sub === "server") ? (
              <ServerLearning key={route} lessonId={sub} languageId={id} />
            ) : (
              <Learn key={route} languageId={id} lessonId={sub} />
            )
          ) : page === "algorithms" ? (
            <ServerProblems key={route} id={id} />
          ) : page === "trace" ? (
            <Trace key={id} id={id} />
          ) : page === "copy" ? (
            <TypingLab />
          ) : page === "chat" ? (
            <Chat key={route} peerId={id} />
          ) : page === "notifications" ? (
            <Notifications />
          ) : page === "players" ? (
            account ? <Players me={account.id} /> : <a href="#profile">{t("Sign in to find players")}</a>
          ) : page === "profile" ? (
            id && account && id !== account.id ? <PlayerProfile key={id} id={id} me={account.id} /> : <Profile />
          ) : page === "duel" || page === "friends" ? (
            <Arena key={page} friendly={page === "friends"} />
          ) : page === "leaderboard" ? (
            <LeaderboardPage />
          ) : page === "spectate" ? (
            <SpectatePage key={route} id={id} />
          ) : (
            <>
              <Heading title={t("A little off the path.")} description={t("That page does not exist. Your next step is waiting at home.")} />
              <a className="btn" href="#home">
                {t("Back to overview")} <Icon name="arrow" />
              </a>
            </>
          )}
        </main>
        <footer className="site-footer">
          <span>{t("© 2026 WorldOfCodes")}</span>
          <span>{t("Built, one line at a time.")}</span>
          <button className="footer-search" onClick={() => setPalette(true)}>
            <kbd>{shortcut}</kbd> {t("Search")}
          </button>
        </footer>
      </div>
      <nav className="bottom-nav" aria-label={t("Quick navigation")}>
        {QUICK.map((key) => {
          const r = routes.find((item) => item.id === key)!;
          return (
            <a key={key} href={`#${key}`} className={page === key ? "active" : ""} aria-current={page === key ? "page" : undefined}>
              <Icon name={r.icon} />
              <span>{r.name}</span>
            </a>
          );
        })}
      </nav>
      <CommandPalette open={palette} items={paletteItems} onClose={closePalette} />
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
