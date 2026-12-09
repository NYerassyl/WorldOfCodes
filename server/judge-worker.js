import { createHash, timingSafeEqual } from "node:crypto";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { AppError, badRequest, errorMiddleware } from "../services/learning-backend/src/lib/errors.js";
import { judgeLearning } from "../services/learning-backend/src/problems/learningJudge.js";
import { createJudgeQueue } from "./judge-queue.js";
import { MIN_SECRET_LENGTH } from "./remote-judge.js";

/**
 * The judge worker: the only process that talks to Docker. It accepts judge
 * jobs from the API (server/remote-judge.js), runs them in the usual isolated
 * containers and returns the verdict. Every request needs the shared secret,
 * and every job is validated before it reaches a container.
 */
const LANGUAGES = ["python", "javascript", "java", "cpp", "sql"];
const KINDS = [undefined, "example", "run"];
const KEYS = ["kind", "language", "sourceCode", "functionName", "cases", "args", "fixture", "input"];
const MAX_SOURCE = 20_000;
const MAX_CASES = 40;
const MAX_CASE_TEXT = 1_000_000;

const digest = (value) => createHash("sha256").update(String(value)).digest();

export function validateJob(job) {
  if (!job || typeof job !== "object" || Array.isArray(job)) throw badRequest("Job must be an object");
  const extra = Object.keys(job).filter((key) => !KEYS.includes(key));
  if (extra.length) throw badRequest(`Unknown job fields: ${extra.join(", ")}`);
  if (!KINDS.includes(job.kind)) throw badRequest("Unknown job kind");
  if (!LANGUAGES.includes(job.language ?? "python")) throw badRequest("Unsupported language");
  if (typeof job.sourceCode !== "string" || job.sourceCode.length > MAX_SOURCE)
    throw badRequest(`sourceCode must be a string of up to ${MAX_SOURCE} characters`);
  if (job.functionName !== undefined && (typeof job.functionName !== "string" || job.functionName.length > 100))
    throw badRequest("functionName must be a short string");
  if (job.input !== undefined && (typeof job.input !== "string" || job.input.length > 64_000))
    throw badRequest("input must be a string of up to 64000 characters");
  if (job.args !== undefined && (!Array.isArray(job.args) || JSON.stringify(job.args).length > 8000))
    throw badRequest("args must be a JSON array of up to 8000 characters");
  if (job.fixture !== undefined && (typeof job.fixture !== "object" || job.fixture === null || Array.isArray(job.fixture)))
    throw badRequest("fixture must be an object");
  if (job.kind === undefined) {
    if (!Array.isArray(job.cases) || job.cases.length < 1 || job.cases.length > MAX_CASES) throw badRequest("A judge job needs 1 to 40 cases");
    for (const testCase of job.cases)
      if (
        !testCase ||
        typeof testCase.argsJson !== "string" ||
        typeof testCase.expectedJson !== "string" ||
        testCase.argsJson.length > MAX_CASE_TEXT ||
        testCase.expectedJson.length > MAX_CASE_TEXT
      )
        throw badRequest("Every case needs argsJson and expectedJson strings");
  } else if (job.cases !== undefined) throw badRequest("Only judge jobs carry cases");
  return job;
}

export function createJudgeWorker({
  secret,
  judge = judgeLearning,
  concurrency = 2,
  maxQueued = 20,
  bodyLimit = "8mb",
  trustProxyHops = 0,
  ratePerMinute = 600,
} = {}) {
  if (typeof secret !== "string" || secret.length < MIN_SECRET_LENGTH)
    throw new Error(`JUDGE_SECRET must be at least ${MIN_SECRET_LENGTH} characters`);
  const expected = digest(secret);
  const queue = createJudgeQueue(judge, { concurrency, maxQueued });
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", trustProxyHops);
  app.get("/health", (_req, res) => res.json({ status: "ok", role: "judge-worker" }));
  app.use(rateLimit({ windowMs: 60_000, limit: ratePerMinute, standardHeaders: true, legacyHeaders: false }));
  app.post(
    "/judge",
    (req, _res, next) => {
      const header = req.get("authorization") ?? "";
      const token = header.startsWith("Bearer ") ? header.slice(7) : "";
      if (!timingSafeEqual(digest(token), expected)) return next(new AppError(401, "UNAUTHORIZED", "Judge credentials required"));
      next();
    },
    express.json({ limit: bodyLimit }),
    async (req, res, next) => {
      try {
        const result = await queue(validateJob(req.body));
        res.set("Cache-Control", "no-store").json({ result });
      } catch (error) {
        next(error);
      }
    },
  );
  app.use(errorMiddleware);
  return app;
}
