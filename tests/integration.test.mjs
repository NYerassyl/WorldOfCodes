import test from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createApp } from "../server/app.js";
import { readConfig } from "../server/config.js";
import { resolveSession } from "../server/socket-auth.js";
import { judgePython } from "../services/learning-backend/src/index.js";
import {
  exercisesForLesson,
  exerciseRewards,
  pythonLessons,
  quizAnswers,
  quizRewards,
} from "../services/learning-backend/src/learning/pythonCourse.js";
import { solutions } from "./solutions.mjs";
const db = new URL(process.env.DATABASE_URL ?? "http://missing");
if (
  !["localhost", "127.0.0.1"].includes(db.hostname) ||
  !db.pathname.endsWith("_test")
)
  throw Error(
    "Integration tests require an isolated localhost database ending in _test",
  );
const prisma = new PrismaClient();
const exerciseCount = pythonLessons.reduce(
  (count, lesson) => count + exercisesForLesson(lesson.id).length,
  0,
);
const serve = async (app) =>
  new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () =>
      resolve({ server: s, url: `http://127.0.0.1:${s.address().port}/api` }),
    );
  });
const suffix = Date.now().toString().replace(/\d/g, d => String.fromCharCode(97 + Number(d)));
let token, user, other;
let server, url;
async function request(
  path,
  { method = "GET", body, auth = token, base = url } = {},
) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: res.status,
    body: res.status === 204 ? null : await res.json(),
  };
}
const submit = (id, code = solutions[id]) =>
  request(`/problems/${id}/submit`, { method: "POST", body: { code } });
test(
  "PostgreSQL + HTTP + Docker integration",
  { timeout: 600000 },
  async (t) => {
    ({ server, url } = await serve(
      createApp({
        prisma,
        config: readConfig({
          AUTH_RATE_LIMIT: "100",
          SUBMISSION_RATE_LIMIT: "200",
        }),
        staticDirectory: "/missing",
      }),
    ));
    try {
      await t.test("migration history and seed counts", async () => {
        const migrations =
          await prisma.$queryRaw`SELECT migration_name, checksum, finished_at FROM _prisma_migrations ORDER BY migration_name`;
        const migrationDirectories = (await readdir("services/learning-backend/prisma/migrations"))
          .filter((name) => /^\d{14}_/.test(name))
          .sort();
        assert.equal(migrations.length, migrationDirectories.length);
        for (const m of migrations) {
          assert.ok(m.finished_at);
          const source = await readFile(
            `services/learning-backend/prisma/migrations/${m.migration_name}/migration.sql`,
          );
          assert.equal(
            createHash("sha256").update(source).digest("hex"),
            m.checksum,
          );
        }
        assert.equal(await prisma.problem.count(), 187);
        assert.equal(
          await prisma.problem.count({ where: { isLessonExercise: true } }),
          exerciseCount,
        );
        assert.equal(await prisma.lesson.count(), 62);
        assert.equal(await prisma.copyExercise.count(), 3);
      });
      await t.test(
        "registration, login, session restoration, profile privacy and authorization",
        async () => {
          const r = await request("/auth/register", {
            method: "POST",
            auth: null,
            body: {
              email: `integration-${suffix}@example.com`,
              nickname: `it${suffix}`,
              password: "LongTestPassword_123",
            },
          });
          assert.equal(r.status, 201);
          ({ token, user } = r.body);
          assert.equal((await request("/users/me")).body.id, user.id);
          const bad = await request("/auth/login", {
            method: "POST",
            auth: null,
            body: { email: user.email, password: "wrong_password" },
          });
          assert.equal(bad.status, 401);
          const second = await request("/auth/register", {
            method: "POST",
            auth: null,
            body: {
              email: `second-${suffix}@example.com`,
              nickname: `second${suffix}`,
              password: "LongTestPassword_123",
            },
          });
          assert.equal(second.status, 201);
          other = second.body.user;
          assert.equal(
            (
              await request("/users/me", {
                method: "PATCH",
                body: { userId: other.id, nickname: "intruder" },
              })
            ).status,
            400,
          );
          assert.equal(
            (
              await request(`/users/${other.nickname}`, {
                method: "PATCH",
                body: { nickname: "intruder" },
              })
            ).status,
            404,
          );
          assert.equal(
            (
              await request("/users/me", {
                method: "PATCH",
                body: { xp: 9999, coins: 9999 },
              })
            ).status,
            400,
          );
          const publicProfile = (
            await request(`/users/${other.nickname}`, { auth: null })
          ).body;
          assert.deepEqual(
            Object.keys(publicProfile).sort(),
            [
              "id",
              "nickname",
              "displayName",
              "bio",
              "avatarUrl",
              "xp",
              "level",
              "completedLessons",
            ].sort(),
          );
          const own = await request("/users/me", {
            method: "PATCH",
            body: { nickname: `renamed${suffix}` },
          });
          assert.equal(own.status, 200);
          user = own.body;
          assert.equal(
            (
              await request("/users/me", {
                method: "PATCH",
                body: { nickname: `again${suffix}` },
              })
            ).status,
            402,
          );
          assert.equal((await resolveSession(prisma, token)).userId, user.id);
        },
      );
      const bank = (await request("/problems", { auth: null })).body.problems;
      const pythonBank = bank.filter((p) => p.language === "python");
      await t.test(
        "published problems are public; lesson exercises and hidden tests stay private",
        async () => {
          assert.equal(bank.length, 22);
          assert.ok(pythonBank.length > 0);
          for (const p of bank) {
            assert.equal(typeof p.starterCode, "string");
            assert.equal(p.isLessonExercise, undefined);
            if (p.language === "sql") assert.match(p.starterCode, /select/i);
            else assert.equal(p.starterCode, "");
            assert.ok(p.examples.length >= 1);
            assert.ok(!("testCases" in p));
            assert.equal(
              (await request(`/problems/${p.id}`)).body.problem.starterCode,
              p.starterCode,
            );
          }
          assert.ok(
            bank.every((p) => p.format === "stdio" || p.format === "sql"),
          );
          assert.ok(!bank.some((p) => p.id.startsWith("pcc-")));
          const exercise = await request("/problems/pcc-ch02-first-program-1", {
            auth: null,
          });
          assert.equal(exercise.status, 200);
          assert.equal(exercise.body.problem.examples.length, 1);
          assert.equal(exercise.body.problem.functionName, "");
          assert.equal(exercise.body.problem.testCases, undefined);
          assert.ok(exercise.body.problem.statement.includes("## Input"));
          assert.ok(
            (
              await request("/problems?topic=sorting&difficulty=EASY")
            ).body.problems.every(
              (p) => p.topicSlug === "sorting" && p.difficulty === "EASY",
            ),
          );
        },
      );
      await t.test(
        "locked lessons stay closed until the previous quiz passes; failed practices award nothing",
        async () => {
          const [intro, next] = [pythonLessons[2], pythonLessons[3]];
          const exercise = exercisesForLesson(next.id)[0];
          const locked = await request(
            `/learning/lessons/${next.id}/start`,
            { method: "POST" },
          );
          assert.equal(locked.status, 409);
          assert.equal(locked.body.error.code, "LESSON_LOCKED");
          const quiz = await request(`/learning/lessons/${intro.id}/quiz`, {
            method: "POST",
            body: { answers: quizAnswers(intro.id) },
          });
          assert.equal(quiz.status, 200, JSON.stringify(quiz.body));
          assert.equal(quiz.body.passed, true);
          assert.equal(quiz.body.rewarded, true);
          assert.equal(
            (await request(`/learning/lessons/${next.id}/start`, {
              method: "POST",
            })).status,
            200,
          );
          assert.equal(
            (
              await submit(
                exercise.id,
                'print("definitely not the expected output")',
              )
            ).body.status,
            "WRONG_ANSWER",
          );
          assert.equal(
            (await submit(exercise.id, "raise ValueError()")).body.status,
            "RUNTIME_ERROR",
          );
          const me = (await request("/users/me")).body;
          assert.equal(me.xp, quizRewards.xp);
          assert.equal(me.coins, quizRewards.coins);
          const row = (await request("/learning/progress")).body.lessons.find(
            (l) => l.lessonId === next.id,
          );
          assert.equal(row.state, "IN_PROGRESS");
          assert.equal(row.quizPassed, false);
          assert.equal(row.exercisesDone, 0);
        },
      );
      await t.test(
        "concurrent first completions award exactly once",
        async () => {
          const exercise = exercisesForLesson(pythonLessons[3].id)[0];
          const results = await Promise.all([
            submit(exercise.id, exercise.solution),
            submit(exercise.id, exercise.solution),
          ]);
          for (const r of results) {
            assert.equal(r.status, 200);
            assert.equal(r.body.status, "ACCEPTED");
          }
          assert.equal(results.filter((r) => r.body.rewarded).length, 1);
          assert.equal(
            (await request("/users/me")).body.xp,
            quizRewards.xp + exerciseRewards.xp,
          );
          assert.equal(
            (await submit(exercise.id, exercise.solution)).body.earnedXp,
            0,
          );
          const row = (await request("/learning/progress")).body.lessons.find(
            (l) => l.lessonId === pythonLessons[3].id,
          );
          assert.equal(row.state, "IN_PROGRESS");
          assert.equal(row.exercisesTotal, 3);
          assert.equal(row.exercisesDone, 1);
        },
      );
      await t.test(
        "all 58 topics complete only after their quiz and every practice; bank problems execute",
        async () => {
          const courses = (await request("/learning/courses")).body.courses;
          const pythonCourse = courses.find((c) => c.id === "python-course");
          assert.equal(pythonCourse.topics.length, 10);
          assert.equal(
            pythonCourse.topics.reduce((n, t) => n + t.exerciseCount, 0),
            exerciseCount,
          );
          for (const lesson of pythonLessons) {
            assert.equal(
              (await request(`/learning/lessons/${lesson.id}/start`, {
                method: "POST",
              })).status,
              200,
              lesson.id,
            );
            const quiz = await request(`/learning/lessons/${lesson.id}/quiz`, {
              method: "POST",
              body: { answers: quizAnswers(lesson.id) },
            });
            assert.equal(quiz.status, 200, JSON.stringify(quiz.body));
            assert.equal(quiz.body.passed, true, lesson.id);
            for (const exercise of exercisesForLesson(lesson.id)) {
              const r = await submit(exercise.id, exercise.solution);
              assert.equal(r.status, 200, JSON.stringify(r.body));
              assert.equal(r.body.status, "ACCEPTED", exercise.id);
            }
          }
          for (const p of pythonBank.filter((p) => !p.lessonId))
            assert.equal((await submit(p.id)).body.status, "ACCEPTED", p.id);
          const progress = (await request("/learning/progress")).body;
          const pythonIds = new Set(pythonLessons.map((l) => l.id));
          assert.equal(
            progress.lessons.filter(
              (l) => l.state === "COMPLETED" && pythonIds.has(l.lessonId),
            ).length,
            pythonLessons.length,
          );
          assert.equal(
            progress.completedProblems.length,
            exerciseCount + pythonBank.length,
          );
          const me = (await request("/users/me")).body;
          const expectedXp =
            pythonLessons.length * quizRewards.xp +
            exerciseCount * exerciseRewards.xp +
            pythonBank.reduce((n, p) => n + p.rewardXp, 0);
          const expectedCoins =
            pythonLessons.length * quizRewards.coins +
            exerciseCount * exerciseRewards.coins +
            pythonBank.reduce((n, p) => n + p.rewardCoins, 0);
          assert.equal(me.xp, expectedXp);
          assert.equal(me.coins, expectedCoins);
          assert.equal(me.level, Math.floor(me.xp / 100) + 1);
        },
      );
      await t.test(
        "exact-copy comparisons and concurrent duplicate rewards",
        async () => {
          for (const e of (await request("/copy-exercises")).body.exercises) {
            const exercise = (await request(`/copy-exercises/${e.id}`)).body
              .exercise;
            const send = (code) =>
              request(`/copy-exercises/${e.id}/submit`, {
                method: "POST",
                body: { code },
              });
            assert.equal(
              (await send(exercise.templateCode + " ")).body.isExact,
              false,
            );
            const results = await Promise.all([
              send(exercise.templateCode),
              send(exercise.templateCode),
            ]);
            assert.equal(results.filter((r) => r.body.rewarded).length, 1);
            for (const r of results) assert.equal(r.body.isExact, true);
          }
          assert.equal(
            (await request("/copy-exercises/progress")).body.completed.length,
            3,
          );
        },
      );
      await t.test(
        "authenticated submission rate limit returns 429",
        async () => {
          const limited = await serve(
            createApp({
              prisma,
              config: readConfig({ SUBMISSION_RATE_LIMIT: "1" }),
              staticDirectory: "/missing",
            }),
          );
          try {
            const options = {
              method: "POST",
              body: { code: "wrong" },
              base: limited.url,
            };
            assert.equal(
              (await request("/copy-exercises/copy-if/submit", options)).status,
              200,
            );
            assert.equal(
              (await request("/copy-exercises/copy-if/submit", options)).status,
              429,
            );
          } finally {
            await new Promise((r) => limited.server.close(r));
          }
        },
      );
      await t.test(
        "judge infrastructure failure creates no false Accepted or reward",
        async () => {
          const before = await prisma.submission.count({
            where: { userId: user.id },
          });
          const broken = await serve(
            createApp({
              prisma,
              judge: (input) =>
                judgePython({
                  ...input,
                  image: "woc-deliberately-missing:never",
                }),
              staticDirectory: "/missing",
            }),
          );
          try {
            const exercise = exercisesForLesson(pythonLessons[3].id)[0];
            const r = await request(
              `/problems/${exercise.id}/submit`,
              {
                method: "POST",
                body: { code: exercise.solution },
                base: broken.url,
              },
            );
            assert.equal(r.status, 503);
            assert.equal(r.body.error.code, "JUDGE_UNAVAILABLE");
            assert.equal(
              await prisma.submission.count({ where: { userId: user.id } }),
              before,
            );
          } finally {
            await new Promise((r) => broken.server.close(r));
          }
        },
      );
      await t.test("time limit stops the container", async () => {
        const began = Date.now();
        const verdict = await judgePython({
          sourceCode: "def hang():\n    while True: pass",
          functionName: "hang",
          cases: [{ argsJson: "[]", expectedJson: "null" }],
          timeoutMs: 1500,
        });
        assert.equal(verdict.status, "TIME_LIMIT");
        assert.ok(
          Date.now() - began < 10000,
          "timeout must promptly stop its container",
        );
        const running = execFileSync(
          "docker",
          ["ps", "--filter", "name=woc-judge-", "--format", "{{.Names}}"],
          { encoding: "utf8" },
        );
        assert.equal(running.trim(), "");
      });
      await t.test(
        "logout revocation, relogin and persistent PostgreSQL progress",
        async () => {
          const before = (await request("/users/me")).body;
          const [ledgerCount, problemCompletionCount, copyCompletionCount, copyLedgerCount] = await Promise.all([
            prisma.rewardLedger.count({ where: { userId: user.id } }),
            prisma.problemCompletion.count({ where: { userId: user.id } }),
            prisma.copyCompletion.count({ where: { userId: user.id } }),
            prisma.rewardLedger.count({ where: { userId: user.id, kind: "COPY" } }),
          ]);
          assert.equal(
            ledgerCount,
            pythonLessons.length + exerciseCount + pythonBank.length + 3,
            JSON.stringify({
              pythonProblems: pythonBank.length,
              problemCompletionCount,
              copyCompletionCount,
              copyLedgerCount,
              ledgerCount,
            }),
          );
          assert.equal(
            (await request("/auth/logout", { method: "POST" })).status,
            204,
          );
          assert.equal((await request("/users/me")).status, 401);
          assert.equal(await resolveSession(prisma, token), null);
          const login = await request("/auth/login", {
            method: "POST",
            auth: null,
            body: { email: user.email, password: "LongTestPassword_123" },
          });
          assert.equal(login.status, 200);
          token = login.body.token;
          const restored = (await request("/users/me")).body;
          assert.equal(restored.xp, before.xp);
          assert.equal(restored.coins, before.coins);
          assert.equal(restored.completedLessons, pythonLessons.length);
          assert.equal(
            (await request("/learning/progress")).body.completedProblems.length,
            exerciseCount + pythonBank.length,
          );
        },
      );
    } finally {
      await new Promise((r) => server.close(r));
      await prisma.$disconnect();
    }
  },
);
