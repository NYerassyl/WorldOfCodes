// Arena display logic and translation coverage. Pure functions only: results,
// ratings and verdicts always come from the server.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const frontend = fileURLToPath(new URL("..", import.meta.url));
const repo = fileURLToPath(new URL("../..", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "woc-arena-ui-"));
const entry = join(temp, "entry.ts");
writeFileSync(entry, `export * from ${JSON.stringify(join(frontend, "src/components/battle/arena-kit.ts"))};`);
execFileSync(fileURLToPath(import.meta.resolve("esbuild/bin/esbuild")), [
  entry, "--bundle", "--format=esm", "--platform=node", `--outfile=${join(temp, "kit.mjs")}`, "--log-level=warning",
]);
const kit = await import(pathToFileURL(join(temp, "kit.mjs")).href);
after(() => rmSync(temp, { recursive: true, force: true }));

const player = (userId, overrides = {}) => ({
  userId, seat: userId === "me" ? 0 : 1, submittedAt: null, verdict: null, ratingDelta: null, submissionsUsed: 0,
  user: { nickname: userId === "me" ? "Ada" : "Grace", avatarUrl: null }, ...overrides,
});
const match = (overrides = {}) => ({
  id: "m1", type: "RANKED", status: "COMPLETED", problemId: "p1", winnerId: null,
  startedAt: "2026-12-09T10:00:00.000Z", completedAt: "2026-12-09T10:12:34.000Z",
  players: [player("me"), player("rival")], ...overrides,
});

test("league thresholds match the backend ladder", () => {
  const ranks = readFileSync(join(repo, "services/learning-backend/src/battle/ranks.js"), "utf8");
  const backend = [...ranks.matchAll(/name: '(\w+)', min: (\d+)/g)].map(([, name, min]) => ({ name, min: Number(min) }));
  assert.equal(backend.length, 7);
  assert.deepEqual(kit.LEAGUES.map(({ name, min }) => ({ name, min })), backend);
  assert.equal(kit.leagueFor(1099).name, "Bronze");
  assert.equal(kit.leagueFor(1100).name, "Silver");
  assert.equal(kit.leagueFor(2400).name, "Grandmaster");
  const progress = kit.leagueProgress(1175);
  assert.equal(progress.next.name, "Gold");
  assert.equal(progress.toNext, 75);
  assert.equal(progress.ratio, 0.5);
  assert.equal(kit.leagueProgress(1900).ratio, 1);
});

test("clock and measurement formatting", () => {
  assert.equal(kit.formatClock(30 * 60_000), "30:00");
  assert.equal(kit.formatClock(61_001), "01:02");
  assert.equal(kit.formatClock(-5), "00:00");
  assert.equal(kit.formatElapsed(754_999), "12:34");
  assert.equal(kit.formatBytes(16 * 1024 * 1024), "16.0 MB");
  assert.equal(kit.formatBytes(2048), "2 KB");
  assert.equal(kit.formatBytes(null), null);
});

test("opponent presence compares two server timestamps, not the device clock", () => {
  const me = player("me", { lastActiveAt: "2026-12-09T10:05:00.000Z" });
  const wrongClock = Date.parse("2030-01-01T00:00:00Z");
  assert.equal(kit.presenceOf(player("rival", { lastActiveAt: "2026-12-09T10:04:58.000Z" }), me, wrongClock).state, "online");
  const away = kit.presenceOf(player("rival", { lastActiveAt: "2026-12-09T10:02:00.000Z" }), me, wrongClock);
  assert.equal(away.state, "away");
  assert.equal(away.seconds, 180);
  assert.equal(kit.presenceOf(player("rival", { lastActiveAt: "2026-12-09T10:04:40.000Z", disconnected: true }), me, wrongClock).state, "unstable");
  const deadline = kit.presenceOf(player("rival", { reconnectDeadline: "2026-12-09T10:05:42.000Z" }), me, Date.parse("2026-12-09T10:05:00.000Z"));
  assert.deepEqual(deadline, { state: "reconnecting", seconds: 42 });
  assert.equal(kit.presenceOf(player("rival"), me, wrongClock).state, "unknown");
});

test("result explanations follow the server's end reason from the player's side", () => {
  const solved = match({ winnerId: "me", endReason: "SOLVED", players: [player("me", { submissionsUsed: 2 }), player("rival")] });
  assert.equal(kit.matchOutcome(solved, "me"), "victory");
  assert.equal(kit.explainResult(solved, "me", 3), "You solved it first in 12:34, using 2 of 3 submissions.");
  assert.equal(kit.matchOutcome(solved, "rival"), "defeat");
  assert.equal(kit.explainResult(solved, "rival", 3), "Ada solved it first in 12:34. The first accepted solution wins.");
  const forfeit = match({ winnerId: "rival", endReason: "FORFEIT" });
  assert.equal(kit.explainResult(forfeit, "me", 3), "You surrendered, so Grace takes the win.");
  assert.equal(kit.explainResult(forfeit, "rival", 3), "Ada surrendered, so the win is yours.");
  const allUsed = match({ endReason: "DRAW", players: [player("me", { submissionsUsed: 3 }), player("rival", { submissionsUsed: 3 })] });
  assert.equal(kit.matchOutcome(allUsed, "me"), "draw");
  assert.equal(kit.explainResult(allUsed, "me", 3), "Both players used all 3 submissions without an accepted solution.");
  assert.equal(kit.explainResult(match({ endReason: "DRAW" }), "me", 3), "Time ran out before anyone solved the problem.");
  assert.match(kit.explainResult(match({ endReason: "AFK" }), "me", 3), /Both players stayed inactive/);
  const cancelled = match({ status: "CANCELLED", endReason: "LOBBY_CANCELLED", completedAt: null });
  assert.equal(kit.matchOutcome(cancelled, "me"), "cancelled");
  assert.match(kit.explainResult(cancelled, "me", 3), /No rating changed/);
});

const arenaFiles = [
  "pages/Arena.tsx",
  "components/battle/arena-kit.ts",
  "components/battle/ArenaParts.tsx",
  "components/battle/ArenaHud.tsx",
  "components/battle/ArenaLobby.tsx",
  "components/battle/ReadyCheck.tsx",
  "components/battle/MatchResult.tsx",
  "components/battle/SubmissionPanel.tsx",
  "lib/battle-session.ts",
];
const source = (path) => readFileSync(join(frontend, "src", path), "utf8");
const placeholders = (text) => [...text.matchAll(/\{\d+\}/g)].map((match) => match[0]).sort().join();

test("every Arena string has Kazakh and Russian translations with the same placeholders", () => {
  const locales = {
    kk: JSON.parse(source("lib/locales/kk.json")),
    ru: JSON.parse(source("lib/locales/ru.json")),
  };
  const keys = new Set();
  for (const file of arenaFiles) {
    for (const [, raw] of source(file).matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)) keys.add(JSON.parse(`"${raw}"`));
  }
  assert.ok(keys.size > 250, `expected the Arena strings, found ${keys.size}`);
  for (const [language, dictionary] of Object.entries(locales)) {
    const missing = [...keys].filter((key) => typeof dictionary[key] !== "string");
    assert.deepEqual(missing, [], `${language} is missing Arena strings`);
    const broken = [...keys].filter((key) => placeholders(dictionary[key]) !== placeholders(key));
    assert.deepEqual(broken, [], `${language} placeholders differ`);
  }
});

test("labels the browser acceptance scripts rely on stay in the Arena", () => {
  const arena = arenaFiles.map(source).join("\n");
  for (const label of ["Find ranked opponent", "Cancel queue", "I'm ready", "READY CHECK", "Match ID:", "Synced with server"])
    assert.ok(arena.includes(`t("${label}")`), `missing ${label}`);
  assert.match(source("pages/Arena.tsx"), /className="arena-panel arena-code battle-solution"/);
});
