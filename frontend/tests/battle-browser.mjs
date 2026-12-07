// Real browser acceptance, no stub server and no fabricated verdicts.
// Start an isolated migrated/seeded PostgreSQL + Docker shared API on 4001, and Vite on 5185.
// BASE_URL=http://127.0.0.1:5185 node frontend/tests/battle-browser.mjs
// Uses two isolated Chrome contexts, real account forms, REST, Socket.IO, and Docker judging.
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
const base = process.env.BASE_URL || "http://127.0.0.1:5185";
const port = Number(process.env.CDP_PORT || 9345);
const artifacts = process.env.BATTLE_ARTIFACTS || join(process.env.JCODE_SCRATCH_DIR || tmpdir(), "woc-battle-browser");
await mkdir(artifacts, { recursive: true });
const profile = await mkdtemp(join(process.env.JCODE_SCRATCH_DIR || tmpdir(), "woc-gpt5-chrome-"));
const chrome = spawn(process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--no-first-run", "--no-default-browser-check", `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, "about:blank"], { stdio: "ignore" });
let ws;
const checks = [];
const pending = new Map();
const errors = [];
let sequence = 0;
const source = `def double(n): return n * 2
def rectangle_area(width, height): return width * height
def is_even(n): return n % 2 == 0
def grade(score): return 'A' if score >= 90 else 'B' if score >= 75 else 'C' if score >= 60 else 'D'
def sum_to_n(n): return n * (n + 1) // 2
def count_multiples(n, k): return n // k
def greet(name): return 'Hello, ' + name + '!'
def max_of_three(a, b, c): return max(a, b, c)
def first_and_last(items): return [items[0], items[-1]]
def unique_in_order(items): return list(dict.fromkeys(items))
def upper_name(name): return name.upper()
def word_lengths(words): return [len(word) for word in words]
def two_sum(nums, target):
    for i, first in enumerate(nums):
        for j in range(i + 1, len(nums)):
            if first + nums[j] == target: return [i, j]
def binary_search(nums, target):
    low, high = 0, len(nums) - 1
    while low <= high:
        mid = (low + high) // 2
        if nums[mid] == target: return mid
        if nums[mid] < target: low = mid + 1
        else: high = mid - 1
    return -1
def sort_numbers(nums): return sorted(nums)
def valid_parentheses(text):
    stack = []
    pairs = {')': '(', ']': '[', '}': '{'}
    for ch in text:
        if ch in '([{': stack.append(ch)
        elif ch in pairs:
            if not stack or stack.pop() != pairs[ch]: return False
    return not stack
`;
function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 20000);
    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
function check(name, actual, expected = true) { assert.deepEqual(actual, expected, name); checks.push(name); console.log(`PASS ${name}`); }
async function page() {
  const { browserContextId } = await send("Target.createBrowserContext");
  const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Page.enable", {}, sessionId); await send("Runtime.enable", {}, sessionId); await send("Network.enable", {}, sessionId);
  return {
    sessionId,
    ev: async expression => {
      const response = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
      return response.result?.value;
    },
    send: (method, params) => send(method, params, sessionId),
  };
}
async function wait(page, expression, timeout = 25000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = await page.ev(expression); if (value) return value; await sleep(200);
  }
  throw new Error(`Timed out waiting: ${expression}\n${await page.ev("document.body.innerText")}`);
}
async function click(page, label, selector = "button") {
  const ok = await page.ev(`(() => {const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.textContent.trim() === ${JSON.stringify(label)}); if (!el || el.disabled) return false; el.click(); return true;})()`);
  assert.ok(ok, `Clickable ${label}`);
}
async function fill(page, selector, value) {
  const ok = await page.ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; Object.getOwnPropertyDescriptor(el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', {bubbles: true})); return true; })()`);
  assert.ok(ok, `Input exists ${selector}`);
}
async function nav(page, hash) { await page.ev(`location.hash=${JSON.stringify(hash)}`); await sleep(300); }
async function register(page, name) {
  await page.send("Page.navigate", { url: `${base}/#profile` });
  await wait(page, "Boolean(document.querySelector('.account-tabs'))");
  await click(page, "Create account", ".account-tabs button");
  await fill(page, ".account-form input[type=email]", `${name.toLowerCase()}@example.com`);
  await fill(page, ".account-form input[type=password]", "Battle-ui-test-2026!");
  await fill(page, ".account-form input[autocomplete=username]", name);
  await click(page, "Create account", ".account-form button[type=submit]");
  await wait(page, "Boolean(document.querySelector('.account-identity'))");
  check(`${name} registered through UI`, await page.ev(`document.querySelector('.account-identity').innerText.includes(${JSON.stringify(name)})`));
}
async function serverState(page, path) {
  return page.ev(`fetch('/api${path}', {headers:{Authorization:'Bearer '+localStorage.getItem('worldofcodes-session-v1')}}).then(async r => {if(!r.ok) throw new Error('HTTP '+r.status); return r.json()})`);
}
async function screenshot(page, name) { const { data } = await page.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true }); await writeFile(join(artifacts, name), Buffer.from(data, "base64")); }
try {
  let endpoint;
  for (let i = 0; i < 80; i++) {
    try { endpoint = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl; break; } catch { await sleep(150); }
  }
  assert.ok(endpoint, "Chrome remote debugging started");
  ws = new WebSocket(endpoint);
  ws.onmessage = message => {
    const payload = JSON.parse(message.data);
    if (payload.id && pending.has(payload.id)) {
      const { resolve, reject, timer } = pending.get(payload.id); clearTimeout(timer); pending.delete(payload.id);
      if (payload.error) reject(new Error(payload.error.message)); else resolve(payload.result);
    }
    if (payload.method === "Runtime.exceptionThrown") errors.push(payload.params.exceptionDetails.exception?.description || payload.params.exceptionDetails.text);
  };
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const a = await page(); const b = await page();
  await a.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
  await b.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  const suffix = Date.now().toString().slice(-8);
  await register(a, `G5Ada${suffix}`); await register(b, `G5Grace${suffix}`);
  const userA = await serverState(a, "/users/me"); const userB = await serverState(b, "/users/me");
  await nav(a, "#duel"); await nav(b, "#duel");
  await wait(a, "document.body.innerText.includes('Live connection')"); await wait(b, "document.body.innerText.includes('Live connection')");
  await click(a, "Find ranked opponent"); await wait(a, "document.body.innerText.includes('Finding your next rival')");
  await click(a, "Cancel queue"); await wait(a, "document.body.innerText.includes('You have left the ranked queue')"); check("ranked queue cancellation", true);
  await click(a, "Find ranked opponent"); await wait(a, "document.body.innerText.includes('Finding your next rival')"); await click(b, "Find ranked opponent");
  await wait(a, "Boolean(document.querySelector('.battle-workspace textarea')?.value)"); await wait(b, "Boolean(document.querySelector('.battle-workspace textarea')?.value)");
  const rankedId = await a.ev("document.querySelector('.battle-id').textContent");
  check("ranked both accounts see the same persisted match", await b.ev("document.querySelector('.battle-id').textContent"), rankedId);
  check("ranked both participants shown", await a.ev("document.querySelectorAll('.battle-player').length"), 2);
  await screenshot(a, "ranked-desktop.png"); await screenshot(b, "ranked-mobile.png");
  check("mobile no page overflow", await b.ev("document.documentElement.scrollWidth <= innerWidth + 1"));
  const beforeReload = await a.ev("performance.timeOrigin");
  await a.send("Page.reload"); await wait(a, `performance.timeOrigin !== ${beforeReload} && Boolean(document.querySelector('.battle-workspace textarea')?.value)`);
  check("reload restores match via authenticated server read", await a.ev("document.querySelector('.battle-id').textContent"), rankedId);
  const starter = await a.ev("document.querySelector('textarea[aria-label=\"Code editor\"]').value");
  check("server complete Python starter", starter.startsWith("def "));
  await fill(a, "textarea[aria-label=\"Code editor\"]", starter.replace("pass", "return None"));
  await click(a, "Submit full function"); await wait(a, "document.querySelector('.battle-verdict')?.innerText.includes('WRONG ANSWER')", 90000);
  check("real Docker wrong-answer verdict", true);
  await a.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await wait(a, "document.body.innerText.includes('Reconnecting') || document.body.innerText.includes('offline')", 40000);
  await a.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await wait(a, "document.body.innerText.includes('Live connection')", 40000);
  check("reconnect retains authoritative match", await a.ev("document.querySelector('.battle-id').textContent"), rankedId);
  await fill(a, "textarea[aria-label=\"Code editor\"]", source);
  await click(a, "Submit full function");
  check("submit disabled while judging", await a.ev("[...document.querySelectorAll('button')].some(el => el.textContent === 'Judging…' && el.disabled)"));
  await wait(a, "Boolean(document.querySelector('.battle-result h2'))", 90000); await wait(b, "Boolean(document.querySelector('.battle-result h2'))", 90000);
  check("ranked same server winner shown", await a.ev("document.querySelector('.battle-result h2').textContent"), await b.ev("document.querySelector('.battle-result h2').textContent"));
  const rankedA = await serverState(a, `/battle/matches/${rankedId}`); const rankedB = await serverState(b, `/battle/matches/${rankedId}`);
  check("ranked persisted snapshots equal", rankedA, rankedB); check("ranked server winner correct", rankedA.winnerId, userA.id);
  check("ranked server positive and negative rating deltas", rankedA.players.some(p => p.ratingDelta > 0) && rankedA.players.some(p => p.ratingDelta < 0));
  const ratingA = await serverState(a, "/battle/rating/me"); const ratingB = await serverState(b, "/battle/rating/me");
  await screenshot(a, "ranked-result.png");
  await click(a, "Back to matchmaking"); await click(b, "Back to matchmaking");
  await nav(a, "#friends"); await nav(b, "#friends");
  await click(a, "Create invitation"); await wait(a, "Boolean(document.querySelector('#battle-share-code'))");
  const code = await a.ev("document.querySelector('#battle-share-code').value");
  check("friendly one-use invitation code displayed", Boolean(code));
  await click(a, "Copy code"); await wait(a, "document.body.innerText.includes('Invitation code copied') || document.body.innerText.includes('Clipboard unavailable')"); check("copy feedback", true);
  await fill(b, "#battle-invite-code", code);
  await b.ev("document.querySelector('#battle-invite-code').focus()");
  await b.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
  await b.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await wait(a, "Boolean(document.querySelector('.battle-workspace textarea')?.value)"); await wait(b, "Boolean(document.querySelector('.battle-workspace textarea')?.value)");
  check("keyboard invitation join activates creator via REST/polling", true);
  const friendlyId = await a.ev("document.querySelector('.battle-id').textContent");
  check("friendly both accounts see same match", await b.ev("document.querySelector('.battle-id').textContent"), friendlyId);
  await fill(b, "textarea[aria-label=\"Code editor\"]", source); await click(b, "Submit full function");
  await wait(a, "Boolean(document.querySelector('.battle-result h2'))", 90000); await wait(b, "Boolean(document.querySelector('.battle-result h2'))", 90000);
  check("friendly same server winner shown", await a.ev("document.querySelector('.battle-result h2').textContent"), await b.ev("document.querySelector('.battle-result h2').textContent"));
  const friendlyA = await serverState(a, `/battle/matches/${friendlyId}`); const friendlyB = await serverState(b, `/battle/matches/${friendlyId}`);
  check("friendly persisted snapshots equal", friendlyA, friendlyB); check("friendly server winner correct", friendlyA.winnerId, userB.id);
  check("friendly A rating unchanged", await serverState(a, "/battle/rating/me"), ratingA); check("friendly B rating unchanged", await serverState(b, "/battle/rating/me"), ratingB);
  check("Battle does not change learning balances A", [ (await serverState(a, "/users/me")).xp, (await serverState(a, "/users/me")).coins ], [userA.xp, userA.coins]);
  check("Battle does not change learning balances B", [ (await serverState(b, "/users/me")).xp, (await serverState(b, "/users/me")).coins ], [userB.xp, userB.coins]);
  check("friendly no rating delta persisted", friendlyA.players.every(p => p.ratingDelta === null));
  await screenshot(b, "friendly-result-mobile.png");
  check("mobile result no page overflow", await b.ev("document.documentElement.scrollWidth <= innerWidth + 1"));
  await a.ev("fetch('/api/auth/logout', {method:'POST',headers:{Authorization:'Bearer '+localStorage.getItem('worldofcodes-session-v1')}}).then(r=>r.status)");
  await wait(a, "document.body.innerText.includes('Sign in to enter the arena')"); check("revoked session returns to sign-in gate", true);
  check("no unhandled browser runtime errors", errors, []);
  await writeFile(join(artifacts, "report.json"), JSON.stringify({ passed: checks.length, checks, rankedId, friendlyId, errors }, null, 2));
  console.log(`BATTLE_BROWSER_PASS ${checks.length} checks. Artifacts: ${artifacts}`);
} catch (error) {
  await writeFile(join(artifacts, "failure.txt"), `${error.stack || String(error)}\nRuntime errors:\n${errors.join("\n")}`);
  console.error(error); process.exitCode = 1;
} finally {
  ws?.close(); chrome.kill("SIGTERM");
  for (const { reject, timer } of pending.values()) { clearTimeout(timer); reject(new Error("Browser test finished")); }
  await sleep(300); await rm(profile, { recursive: true, force: true });
}
