// The night-theme shell, home planet and search palette: translation coverage
// and the contracts other tests and scripts rely on.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("../src", import.meta.url));
const read = (path) => readFileSync(join(src, path), "utf8");
const files = [
  "App.tsx",
  "pages/Home.tsx",
  "components/world/CodePlanet.tsx",
  "components/CommandPalette.tsx",
  "components/ThemeSwitcher.tsx",
  "lib/world-tracks.ts",
  "pages/ServerPractice.tsx",
  "pages/Leaderboard.tsx",
  "pages/Spectate.tsx",
  "pages/Trace.tsx",
  "pages/Profile.tsx",
  "pages/TypingLab.tsx",
  "pages/PythonCourse.tsx",
  "pages/PythonTopic.tsx",
  "components/PythonMarkdown.tsx",
];
const placeholders = (text) => [...text.matchAll(/\{\d+\}/g)].map((match) => match[0]).sort().join();

test("every shell and home string has Kazakh and Russian translations with the same placeholders", () => {
  // Same merge order as lib/i18n.ts: tracks, then content, then the UI dictionary.
  const merged = (language) => ({
    ...JSON.parse(read(`lib/locales/tracks.${language}.json`)),
    ...JSON.parse(read(`lib/locales/content.${language}.json`)),
    ...JSON.parse(read(`lib/locales/${language}.json`)),
  });
  const locales = { kk: merged("kk"), ru: merged("ru") };
  const keys = new Set();
  for (const file of files) for (const [, raw] of read(file).matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)) keys.add(JSON.parse(`"${raw}"`));
  assert.ok(keys.size > 80, `expected the shell strings, found ${keys.size}`);
  for (const [language, dictionary] of Object.entries(locales)) {
    assert.deepEqual([...keys].filter((key) => typeof dictionary[key] !== "string"), [], `${language} is missing strings`);
    assert.deepEqual([...keys].filter((key) => placeholders(dictionary[key]) !== placeholders(key)), [], `${language} placeholders differ`);
  }
});

test("three.js stays out of the main bundle: the planet scene is only imported dynamically", () => {
  const planet = read("components/world/CodePlanet.tsx");
  assert.match(planet, /import\("\.\/planet-scene"\)/);
  assert.doesNotMatch(planet, /^import .*from "three"/m);
  for (const file of ["App.tsx", "pages/Home.tsx", "main.tsx"]) assert.doesNotMatch(read(file), /from "three"/, file);
});

test("every track has its own continent colour", () => {
  const tracks = read("lib/world-tracks.ts");
  const colours = [...tracks.matchAll(/^\s+(\w+): "(#[0-9a-f]{6})",$/gm)].map(([, id, colour]) => [id, colour]);
  assert.deepEqual(colours.map(([id]) => id).sort(), ["cpp", "css", "html", "java", "javascript", "python", "sql"]);
  assert.equal(new Set(colours.map(([, colour]) => colour)).size, colours.length);
});

test("the shell keeps the class names the browser scripts read", () => {
  const app = read("App.tsx");
  for (const name of ["sidebar", "mobile-controls", "navitem", "balance", "sidebar-interior"]) assert.match(app, new RegExp(`className=[{\`"][^>]*\\b${name}\\b`), name);
  const css = read("style.css");
  assert.match(css, /--display: "Unbounded Variable"/);
  assert.match(css, /--body: "Geologica Variable"/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test("the theme switch offers dark, light and device, and paints before the app loads", () => {
  const theme = read("lib/theme.ts");
  assert.match(theme, /THEME_KEY = "worldofcodes-theme"/);
  for (const choice of ['"dark"', '"light"', '"system"']) assert.ok(theme.includes(choice), choice);
  assert.match(theme, /prefers-color-scheme: light/);
  const html = readFileSync(join(src, "../index.html"), "utf8");
  assert.match(html, /localStorage\.getItem\("worldofcodes-theme"\)/);
  assert.match(html, /setAttribute\("data-theme", theme\)/);
  const css = read("style.css");
  assert.match(css, /\[data-theme="light"\] \{/);
  // The hero planet and the arena stay on night colours in the day theme.
  assert.match(css, /\.world-hero,\n\.arena-tile,\n\.arena,/);
});

test("Kazakh headings use a face with the whole Kazakh alphabet", () => {
  const css = read("style.css");
  assert.match(css, /html:lang\(kk\) \{\n  --display: "Montserrat Variable"/);
  assert.match(css, /--mono: "Geist Mono Variable"/);
  assert.doesNotMatch(css, /JetBrains Mono/);
  assert.match(read("components/battle/arena.css"), /--a-display: var\(--display\);/);
});

test("every course catalog class used by Learn has a rule in learning.css", () => {
  const page = read("pages/Learn.tsx");
  const css = read("pages/learning.css");
  const used = new Set();
  for (const match of page.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
    for (const name of (match[1] ?? match[2]).matchAll(/\bcourse-[a-z][a-z-]*/g)) used.add(name[0]);
  }
  assert.ok(used.size >= 10, `expected the catalog classes, found ${used.size}`);
  for (const name of used) assert.match(css, new RegExp(`\\.${name}(?![\\w-])`), `${name} has no rule in learning.css`);
  assert.match(css, /\.course-card-sync\.is-synced\s*\{[^}]*var\(--mint-text\)/);
});

test("the challenge list shows one compact row per problem, not the full statement", () => {
  const page = read("pages/ServerPractice.tsx");
  const list = page.slice(page.indexOf("export function ServerProblems"), page.indexOf("function ProblemWorkspace"));
  assert.match(list, /className="challenge-list"/);
  assert.doesNotMatch(list, /<p className="server-statement">/);
  assert.match(read("pages/learning.css"), /\.challenge-preview \{[^}]*white-space: nowrap;/);
});

test("every Codeforces-style statement section and title is translated", async () => {
  const { STDIO_FORMATS } = await import("../../services/learning-backend/prisma/stdioFormat.js");
  const merged = (language) => ({
    ...JSON.parse(read(`lib/locales/tracks.${language}.json`)),
    ...JSON.parse(read(`lib/locales/content.${language}.json`)),
    ...JSON.parse(read(`lib/locales/${language}.json`)),
  });
  for (const language of ["kk", "ru"]) {
    const dictionary = merged(language);
    const missing = [];
    for (const format of Object.values(STDIO_FORMATS))
      for (const text of [format.title, format.legend, format.input, format.output, format.note]) if (text && !dictionary[text]) missing.push(text);
    assert.deepEqual([...new Set(missing)], [], `${language} statement translations`);
  }
});

test("site selects use the themed dropdown, not the browser popup", () => {
  for (const file of ["pages/ServerPractice.tsx", "pages/Profile.tsx", "pages/TypingLab.tsx"]) assert.doesNotMatch(read(file), /<select\b/, file);
  const select = read("components/Select.tsx");
  assert.match(select, /role="combobox"/);
  assert.match(select, /role="listbox"/);
  assert.match(select, /aria-activedescendant/);
});

test("the python course owns its route and stays on theme tokens", () => {
  const app = read("App.tsx");
  assert.match(app, /<PythonCourse key=\{route\} topicId=\{sub\} \/>/);
  const course = read("pages/PythonCourse.tsx");
  // The retired local Python lesson links redirect to the course page.
  assert.match(course, /location\.replace\("#learn\/python"\)/);
  const css = read("pages/learning.css");
  for (const name of ["python-module", "python-crumbs", "python-prose", "python-code", "python-exercise-tab", "python-topic-nav"])
    assert.match(css, new RegExp(`\\.${name}\\b`), name);
  // Code blocks use theme tokens, not hard-coded colours.
  assert.match(css, /\.python-code pre \{[^}]*var\(--code-block-ink\)/);
  assert.match(css, /\.python-prose \.tok-keyword \{[^}]*var\(--gold-text\)/);
});

test("the code editor keeps its keyboard escape hatches", () => {
  const editor = read("components/editor/CodeEditor.tsx");
  // Escape then Tab must leave the editor (no keyboard trap), Tab steps over a closer,
  // and SQL keeps the previous line's indentation.
  assert.match(editor, /key: "Escape"[^}]*setTabFocusMode/);
  assert.match(editor, /key: "Tab", run: stepOverCloser/);
  assert.match(editor, /sqlIndent = indentService\.of/);
  assert.match(editor, /closeBrackets\(\)/);
});
