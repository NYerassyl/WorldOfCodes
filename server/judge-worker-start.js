import http from "node:http";
import { createJudgeWorker } from "./judge-worker.js";
import { intSetting } from "./config.js";

// Entry point of the judge worker (run it on a host with Docker; see docs/JUDGE_WORKER.md).
const env = process.env;
const app = createJudgeWorker({
  secret: env.JUDGE_SECRET,
  concurrency: intSetting(env.JUDGE_CONCURRENCY, 2, 1, 16),
  maxQueued: intSetting(env.JUDGE_QUEUE_LIMIT, 20, 0, 200),
  trustProxyHops: intSetting(env.TRUST_PROXY_HOPS, 0, 0, 5),
});
const host = env.HOST || "127.0.0.1";
const port = intSetting(env.PORT, 4040, 1, 65535);
const server = http.createServer(app);
// A verdict can take a while (Java compiles, 40 cases); keep the socket open for it.
server.requestTimeout = 300_000;
server.listen(port, host, () => console.log(`Judge worker listening on http://${host}:${port}`));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close(() => process.exit(0)));
