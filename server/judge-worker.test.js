import test from "node:test";
import assert from "node:assert/strict";
import { createJudgeWorker, validateJob } from "./judge-worker.js";
import { createRemoteJudge, validateRemoteJudgeConfig } from "./remote-judge.js";
import { readConfig } from "./config.js";
import { defaultJudge } from "./app.js";

const SECRET = "s".repeat(40);
const job = { language: "python", sourceCode: "print(1)", functionName: "", cases: [{ argsJson: '"1\\n"', expectedJson: '"1"' }] };

async function listen(app) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  return { server, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((done) => server.close(done)) };
}

test("the worker needs a long secret and rejects wrong or missing credentials", async () => {
  assert.throws(() => createJudgeWorker({ secret: "short" }), /JUDGE_SECRET/);
  const worker = await listen(createJudgeWorker({ secret: SECRET, judge: async () => ({ status: "ACCEPTED" }) }));
  try {
    for (const authorization of [undefined, "Bearer nope", `Basic ${SECRET}`]) {
      const response = await fetch(`${worker.url}/judge`, { method: "POST", headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) }, body: JSON.stringify(job) });
      assert.equal(response.status, 401);
    }
    assert.equal((await fetch(`${worker.url}/health`)).status, 200, "health needs no credentials");
  } finally {
    await worker.close();
  }
});

test("jobs are validated before they reach a container", () => {
  assert.doesNotThrow(() => validateJob(job));
  assert.doesNotThrow(() => validateJob({ kind: "run", language: "cpp", sourceCode: "x", input: "1\n" }));
  assert.doesNotThrow(() => validateJob({ kind: "example", language: "sql", sourceCode: "SELECT 1", functionName: "q", args: [], fixture: { setupSQL: "x" } }));
  for (const bad of [
    null,
    { ...job, extra: 1 },
    { ...job, language: "ruby" },
    { ...job, sourceCode: "x".repeat(20_001) },
    { ...job, cases: [] },
    { ...job, cases: Array(41).fill(job.cases[0]) },
    { ...job, cases: [{ argsJson: 1, expectedJson: "x" }] },
    { ...job, kind: "shell" },
    { kind: "run", language: "python", sourceCode: "x", cases: job.cases },
    { kind: "run", language: "python", sourceCode: "x", input: "x".repeat(64_001) },
  ])
    assert.throws(() => validateJob(bad), (error) => error.status === 400);
});

test("the API's remote judge gets the worker's verdict end to end", async () => {
  const seen = [];
  const worker = await listen(createJudgeWorker({ secret: SECRET, judge: async (input) => (seen.push(input), { status: "ACCEPTED", passedCases: 1, totalCases: 1 }) }));
  try {
    const judge = createRemoteJudge({ url: worker.url, secret: SECRET });
    assert.deepEqual(await judge(job), { status: "ACCEPTED", passedCases: 1, totalCases: 1 });
    assert.equal(seen[0].sourceCode, "print(1)");
    await assert.rejects(judge({ ...job, language: "ruby" }), (error) => error.status === 400 && error.code === "INVALID_INPUT");
    const wrong = createRemoteJudge({ url: worker.url, secret: "w".repeat(40) });
    await assert.rejects(wrong(job), (error) => error.status === 503 && error.code === "JUDGE_UNAVAILABLE", "a rejected secret is an outage, not a verdict");
  } finally {
    await worker.close();
  }
});

test("an unreachable or broken worker is JUDGE_UNAVAILABLE and a full queue is JUDGE_BUSY", async () => {
  const nobody = createRemoteJudge({ url: "http://127.0.0.1:9", secret: SECRET, timeoutMs: 2000 });
  await assert.rejects(nobody(job), (error) => error.status === 503 && error.code === "JUDGE_UNAVAILABLE");
  const html = await listen((await import("express")).default().use((_req, res) => res.status(200).send("<html></html>")));
  try {
    await assert.rejects(createRemoteJudge({ url: html.url, secret: SECRET })(job), (error) => error.code === "JUDGE_UNAVAILABLE");
  } finally {
    await html.close();
  }
  let release;
  const slow = () => new Promise((done) => (release = done));
  const busy = await listen(createJudgeWorker({ secret: SECRET, judge: slow, concurrency: 1, maxQueued: 0 }));
  try {
    const judge = createRemoteJudge({ url: busy.url, secret: SECRET });
    const first = judge(job);
    await new Promise((done) => setTimeout(done, 50));
    await assert.rejects(judge(job), (error) => error.status === 503 && error.code === "JUDGE_BUSY");
    release({ status: "ACCEPTED", passedCases: 1, totalCases: 1 });
    assert.equal((await first).status, "ACCEPTED");
  } finally {
    await busy.close();
  }
});

test("JUDGE_URL must be https (localhost excepted) and the secret long enough", () => {
  assert.throws(() => validateRemoteJudgeConfig({ url: "http://judge.example.com", secret: SECRET }), /https/);
  assert.throws(() => validateRemoteJudgeConfig({ url: "https://judge.example.com", secret: "short" }), /JUDGE_SECRET/);
  assert.throws(() => validateRemoteJudgeConfig({ url: "not a url", secret: SECRET }), /absolute URL/);
  assert.doesNotThrow(() => validateRemoteJudgeConfig({ url: "https://judge.example.com", secret: SECRET }));
  assert.doesNotThrow(() => validateRemoteJudgeConfig({ url: "http://127.0.0.1:4040", secret: SECRET }));
});

test("the API uses Docker unless JUDGE_URL is set", () => {
  const local = defaultJudge(readConfig({}));
  assert.equal(local.name, "judgeLearning");
  const remote = defaultJudge(readConfig({ JUDGE_URL: "https://judge.example.com", JUDGE_SECRET: SECRET }));
  assert.equal(remote.name, "remoteJudge");
});
