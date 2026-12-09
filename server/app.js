import http from "node:http";
import express from "express";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  createAuthRouter,
  createCopyRouter,
  createLearningRouter,
  makeRequireAuth,
  createProblemsRouter,
  judgeLearning,
} from "../services/learning-backend/src/index.js";
import {
  MatchmakingQueue,
  attachBattleSocket,
  createBattleNotifier,
  createBattleRouter,
} from "../services/learning-backend/src/battle/index.js";
import {
  AppError,
  errorMiddleware,
} from "../services/learning-backend/src/lib/errors.js";
import { createTraceRouter } from "../services/learning-backend/src/trace/router.js";
import { readConfig } from "./config.js";
import { createJudgeQueue } from "./judge-queue.js";
import { createRemoteJudge } from "./remote-judge.js";
import { checkSharedJwtSecret } from "./jwt-readiness.js";

export function parseOrigins(value = "") {
  return String(value)
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function socketCors(origins = []) {
  return origins.length ? { origin: origins } : { origin: false };
}

function isSameHostOrigin(origin, host) {
  if (!origin || !host) return !origin;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Docker on this host, or a remote judge worker when JUDGE_URL is set. */
export function defaultJudge(config) {
  return config.judgeUrl
    ? createRemoteJudge({ url: config.judgeUrl, secret: config.judgeSecret, timeoutMs: config.remoteJudgeTimeoutMs })
    : judgeLearning;
}

export function createApp({
  prisma,
  config = readConfig(),
  judge = defaultJudge(config),
  judgeQueue,
  battleQueue = new MatchmakingQueue(prisma),
  battleNotifier,
  staticDirectory = resolve("frontend/dist"),
} = {}) {
  if (!prisma) throw new Error("Prisma client is required");
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxyHops);
  app.use((req, res, next) => {
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Referrer-Policy", "same-origin");
    if (req.path.startsWith("/api")) res.set("Cache-Control", "no-store");
    next();
  });
  app.use("/api", (req, res, next) =>
    cors({
      origin(origin, done) {
        if (
          !origin ||
          isSameHostOrigin(origin, req.get("host")) ||
          config.origins.includes(origin)
        ) {
          return done(null, true);
        }
        done(
          new AppError(403, "ORIGIN_NOT_ALLOWED", "This origin is not allowed"),
        );
      },
      methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
      credentials: false,
      maxAge: 600,
    })(req, res, next),
  );
  const limiter = (limit, windowMs, code) =>
    rateLimit({
      windowMs,
      limit,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: {
        error: { code, message: "Too many requests. Try again later." },
      },
    });
  app.use(
    ["/api/auth/login", "/api/auth/register"],
    limiter(config.authLimit, config.authWindow, "AUTH_RATE_LIMITED"),
  );
  const api = express.Router();
  const auth = makeRequireAuth(prisma);
  api.use(express.json({ limit: config.bodyLimit }));
  api.use(
    [
      "/problems/:id/submit",
      "/learning/lessons/:id/run-example",
      "/copy-exercises/:id/submit",
      "/problems/:id/run",
      "/trace/exercises/:exerciseId/attempts",
      "/battle/matches/:matchId/submit",
    ],
    limiter(
      config.submissionLimit,
      config.submissionWindow,
      "SUBMISSION_RATE_LIMITED",
    ),
  );
  const queuedJudge =
    judgeQueue ??
    createJudgeQueue(judge, {
      concurrency: config.judgeConcurrency,
      maxQueued: config.judgeQueueLimit,
    });
  api.get("/health", (_req, res) => res.json({ status: "ok" }));
  api.get("/readiness/jwt", limiter(30, 60000, "READINESS_RATE_LIMITED"), async (_req, res) => {
    const ready = await checkSharedJwtSecret(config);
    res.status(ready ? 200 : 503).json({
      status: ready ? "ready" : "not_ready",
      checks: { jwtSharedSecret: ready },
    });
  });
  api.use(createAuthRouter(prisma, { fastapiOrigin: config.fastapiInternalUrl, authTimeoutMs: config.authProxyTimeoutMs }));
  api.use(createLearningRouter(prisma, auth, { runExample: queuedJudge }));
  api.use(createProblemsRouter(prisma, auth, { judge: queuedJudge }));
  api.use(createCopyRouter(prisma, auth));
  api.use(createTraceRouter(prisma, auth));
  api.use(
    createBattleRouter(prisma, auth, {
      queue: battleQueue,
      judge: queuedJudge,
      notifier: battleNotifier,
      region: config.battleRegion,
    }),
  );
  api.use((_req, _res, next) =>
    next(new AppError(404, "NOT_FOUND", "API route not found")),
  );
  app.use("/api", api);
  if (existsSync(staticDirectory)) {
    app.use(express.static(staticDirectory));
    app.get("*", (_req, res) =>
      res.sendFile(resolve(staticDirectory, "index.html")),
    );
  }
  app.use(errorMiddleware);
  return app;
}

export function buildApp({
  prisma,
  battleQueue,
  corsOrigins = [],
  config = readConfig(),
  judge = judgeLearning,
  staticDirectory,
} = {}) {
  const queue = battleQueue ?? new MatchmakingQueue(prisma);
  const mergedConfig = corsOrigins.length
    ? { ...config, origins: corsOrigins }
    : config;
  const app = createApp({
    prisma,
    config: mergedConfig,
    judge,
    battleQueue: queue,
    staticDirectory,
  });
  return { app, battleQueue: queue };
}

export async function startServer({
  prisma,
  config = readConfig(),
  judge = defaultJudge(config),
  staticDirectory,
} = {}) {
  const battleQueue = new MatchmakingQueue(prisma);
  const battleNotifier = createBattleNotifier();
  const judgeQueue = createJudgeQueue(judge, {
    concurrency: config.judgeConcurrency,
    maxQueued: config.judgeQueueLimit,
  });
  const app = createApp({
    prisma,
    config,
    judgeQueue,
    battleQueue,
    battleNotifier,
    staticDirectory,
  });
  const server = http.createServer(app);
  const io = await attachBattleSocket(server, prisma, {
    queue: battleQueue,
    judge: judgeQueue,
    notifier: battleNotifier,
    region: config.battleRegion,
    cors: socketCors(config.origins),
    allowedOrigins: (origin) => !origin || config.origins.includes(origin),
  });
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, () => {
      server.off("error", reject);
      resolveListen();
    });
  });
  return { app, server, io, battleQueue };
}
