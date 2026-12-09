// Two-account verification for the integrated Chat + Ranked Arena build.
// Requires the API (with real Docker judge) and PostgreSQL:
//   npm run dev:api
//   node --env-file=.env scripts/verify-arena-two-account.mjs
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { PrismaClient } from "../server/prisma.js";
import { solutions } from "../tests/solutions.mjs";
import { STDIO_FORMATS } from "../services/learning-backend/prisma/stdioFormat.js";

const BASE = process.env.BASE_URL || "http://127.0.0.1:4001";
const prisma = new PrismaClient();
const learningPack = JSON.parse(
  await readFile("services/learning-backend/prisma/learning-pack.json", "utf8"),
);
const referenceSolutions = Object.fromEntries(
  learningPack.lessons.flatMap((lesson) =>
    lesson.problems.map((problem) => [problem.id, problem.referenceCode]),
  ),
);
const solutionFor = (problemId) => solutions[problemId] ?? referenceSolutions[problemId];
const results = [];
const pass = (name, detail = "") => {
  results.push({ name, ok: true });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ""}`);
};

async function request(path, { token, method = "GET", body } = {}) {
  const response = await fetch(`${BASE}/api${path}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await response.json(); } catch { /* empty body */ }
  return { status: response.status, json };
}

const letters = (length) =>
  Array.from({ length }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join("");
const stamp = Date.now();

async function register(label) {
  const nickname = `${label}${letters(6)}`;
  const { status, json } = await request("/auth/register", {
    method: "POST",
    body: { email: `${nickname}.${stamp}@example.com`, password: "Passw0rd!123", nickname },
  });
  assert.equal(status, 201, `register ${label}`);
  return { token: json.token, user: json.user, nickname };
}

async function state(account) {
  const { status, json } = await request("/battle/state", { token: account.token });
  assert.equal(status, 200);
  return json;
}

async function pollLobby(account, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const current = await state(account);
    if (current.match?.status === "PENDING") return current.match;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("match did not open a ready lobby");
}

async function pollMatch(account, matchId, statuses, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const current = await state(account);
    if (current.match?.id === matchId && statuses.includes(current.match.status)) {
      return current.match;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`match ${matchId} did not reach ${statuses.join(" or ")}`);
}

async function pressReady(account, matchId) {
  const { status, json } = await request(`/battle/matches/${matchId}/ready`, {
    token: account.token, method: "POST", body: {},
  });
  assert.equal(status, 200, `ready press ${matchId}: ${JSON.stringify(json)}`);
  return json.match;
}

async function rating(account) {
  const { json } = await request("/battle/rating/me", { token: account.token });
  return json;
}

async function setPoints(userId, points) {
  await prisma.rating.upsert({
    where: { userId },
    create: { userId, points },
    update: { points },
  });
}

async function playMatch(first, second, label) {
  const queuedFirst = await request("/battle/ranked/queue", { token: first.token, method: "POST", body: {} });
  const queuedSecond = await request("/battle/ranked/queue", { token: second.token, method: "POST", body: {} });
  assert.ok([201, 202].includes(queuedFirst.status), `${label}: first queue accepted`);
  assert.ok([201, 202].includes(queuedSecond.status), `${label}: second queue accepted`);
  const lobbyFirst = await pollLobby(first);
  const lobbySecond = await pollLobby(second);
  assert.equal(lobbyFirst.id, lobbySecond.id, `${label}: both accounts hold the same lobby`);
  assert.equal(lobbyFirst.type, "RANKED");
  assert.equal(lobbyFirst.players.length, 2);
  assert.equal(lobbyFirst.problemId, undefined, `${label}: the lobby hides the problem id`);
  assert.equal(lobbyFirst.problem, undefined, `${label}: the lobby hides the problem`);
  pass(`${label}: two queued accounts pair into a ready lobby`, lobbyFirst.id);

  const firstReady = await pressReady(first, lobbyFirst.id);
  assert.equal(firstReady.status, "PENDING", `${label}: one ready press keeps the lobby pending`);
  const secondReady = await pressReady(second, lobbyFirst.id);
  assert.equal(secondReady.status, "ACTIVE", `${label}: the second ready press starts the match`);
  const matchFirst = await pollMatch(first, lobbyFirst.id, ["ACTIVE"]);
  const matchSecond = await pollMatch(second, lobbyFirst.id, ["ACTIVE"]);
  assert.equal(matchFirst.id, matchSecond.id, `${label}: both accounts hold the same match`);
  assert.ok(matchFirst.problemId, `${label}: the active match exposes the problem id`);
  pass(`${label}: both players pressed Ready and the match is ACTIVE`, matchFirst.id);
  return matchFirst;
}

try {
  const alice = await register("alice");
  const bob = await register("bob");
  const eve = await register("eve");
  const aliceProfileEdit = await request("/users/me", {
    token: alice.token, method: "PATCH",
    body: { displayName: "GPT4 QA Alice", bio: "Two-account integration acceptance" },
  });
  assert.equal(aliceProfileEdit.status, 200, "Alice can edit her canonical profile");
  assert.equal(aliceProfileEdit.json.displayName, "GPT4 QA Alice");
  pass("profile: Alice updates display name and bio");

  // --- Friendly match: wrong verdict, accepted verdict, reload restore -----
  const invite = await request("/battle/friendly", { token: alice.token, method: "POST", body: {} });
  assert.equal(invite.status, 201);
  const joined = await request(`/battle/friendly/${invite.json.inviteCode}/join`, { token: bob.token, method: "POST" });
  assert.equal(joined.status, 200);
  assert.equal(joined.json.status, "PENDING");
  assert.equal(joined.json.type, "FRIENDLY");
  assert.equal(joined.json.problemId, undefined, "joining opens a lobby without the problem id");
  pass("friendly: invite joined into a PENDING ready lobby", joined.json.id);

  const earlySubmit = await request(`/battle/matches/${joined.json.id}/submit`, {
    token: bob.token, method: "POST", body: { code: "def solve(): return None" },
  });
  assert.equal(earlySubmit.status, 409);
  assert.equal(earlySubmit.json.error?.code ?? earlySubmit.json.code, "MATCH_NOT_READY");
  pass("friendly: submissions are rejected until both players press Ready");

  const beforeRestore = await state(alice);
  assert.equal(beforeRestore.match?.id, joined.json.id);
  assert.equal(beforeRestore.match.status, "PENDING");
  const afterReload = await state(alice);
  assert.equal(afterReload.match?.id, joined.json.id, "friendly: ready lobby survives a fresh state read");
  assert.equal(afterReload.match.status, "PENDING");
  assert.equal(afterReload.match.problemId, undefined, "the restored lobby still hides the problem id");
  assert.ok(afterReload.match.lobby?.deadline, "the lobby exposes its server-side deadline");
  pass("friendly: reload restores the same ready lobby", afterReload.match.id);

  const aliceReady = await pressReady(alice, joined.json.id);
  assert.equal(aliceReady.status, "PENDING", "the creator's ready press alone keeps the lobby pending");
  const bobReady = await pressReady(bob, joined.json.id);
  assert.equal(bobReady.status, "ACTIVE", "the guest's ready press starts the friendly match");
  const activeFriendly = await pollMatch(alice, joined.json.id, ["ACTIVE"]);
  const friendlyProblemId = activeFriendly.problemId;
  assert.ok(friendlyProblemId, "the active friendly match exposes the problem id");
  pass("friendly: both players ready and the match is ACTIVE", joined.json.id);

  const friendlyProblem = await request(`/problems/${friendlyProblemId}`);
  assert.equal(friendlyProblem.status, 200);
  const correctFriendly = solutionFor(friendlyProblemId);
  assert.ok(correctFriendly, `solution fixture exists for ${friendlyProblemId}`);
  // Practice problems are whole programs (stdin → stdout); this one prints a wrong answer.
  const wrongFriendly = 'print("wrong answer")\n';

  const bobWrong = await request(`/battle/matches/${joined.json.id}/submit`, {
    token: bob.token, method: "POST", body: { code: wrongFriendly },
  });
  assert.equal(bobWrong.status, 200);
  assert.equal(bobWrong.json.status, "WRONG_ANSWER");
  assert.equal(bobWrong.json.matchCompleted, false);
  assert.equal((await state(bob)).match.status, "ACTIVE");
  pass("friendly: wrong answer keeps the match active");

  const aliceWin = await request(`/battle/matches/${joined.json.id}/submit`, {
    token: alice.token, method: "POST", body: { code: correctFriendly },
  });
  assert.equal(aliceWin.status, 200);
  assert.equal(aliceWin.json.status, "ACCEPTED");
  assert.equal(aliceWin.json.matchCompleted, true);
  assert.equal(aliceWin.json.winnerId, alice.user.id);
  const friendlyDone = await request(`/battle/matches/${joined.json.id}`, { token: bob.token });
  assert.equal(friendlyDone.json.status, "COMPLETED");
  assert.equal(friendlyDone.json.winnerId, alice.user.id);
  assert.equal(friendlyDone.json.players[0].ratingDelta, null, "friendly matches do not change rating");
  const friendlyRatings = [await rating(alice), await rating(bob)];
  assert.deepEqual(friendlyRatings.map((value) => value.points), [1000, 1000]);
  pass("friendly: accepted verdict completes the match without a rating change");

  const aliceAgain = await request(`/battle/matches/${joined.json.id}/submit`, {
    token: alice.token, method: "POST", body: { code: correctFriendly },
  });
  assert.equal(aliceAgain.status, 404, "completed friendly matches reject new submissions");
  pass("friendly: a completed match cannot be submitted again");

  // --- Ranked: 1099 -> 1130 (provisional +31) crosses into Silver ----------
  await setPoints(alice.user.id, 1099);
  await setPoints(bob.user.id, 1090);
  const rankedOne = await playMatch(alice, bob, "ranked 1099/1090");
  const snapshots = await prisma.matchPlayer.findMany({
    where: { matchId: rankedOne.id }, select: { ratingBefore: true },
  });
  assert.deepEqual(
    snapshots.map((player) => player.ratingBefore).sort((a, b) => a - b),
    [1090, 1099],
    "pre-match rating snapshot is stored",
  );

  const rankedProblem = await request(`/problems/${rankedOne.problemId}`);
  const wrongRanked = 'print("wrong answer")\n';
  const bobWrongRanked = await request(`/battle/matches/${rankedOne.id}/submit`, {
    token: bob.token, method: "POST", body: { code: wrongRanked },
  });
  assert.equal(bobWrongRanked.json.status, "WRONG_ANSWER");
  assert.equal((await rating(alice)).points, 1099, "wrong answers do not settle ranked");
  assert.equal((await rating(bob)).points, 1090);
  pass("ranked: wrong answers leave both ratings unchanged");

  const aliceRankedWin = await request(`/battle/matches/${rankedOne.id}/submit`, {
    token: alice.token, method: "POST", body: { code: solutionFor(rankedOne.problemId) },
  });
  assert.equal(aliceRankedWin.json.status, "ACCEPTED");
  assert.equal(aliceRankedWin.json.matchCompleted, true);
  assert.equal(aliceRankedWin.json.winnerId, alice.user.id);
  const aliceAfter = await rating(alice);
  const bobAfter = await rating(bob);
  assert.equal(aliceAfter.points, 1130, "1099 + 31 provisional elo gain");
  assert.equal(aliceAfter.rank, "Silver", "the provisional win crosses 1100 into Silver");
  assert.equal(bobAfter.points, 1059, "1090 - 31 provisional elo loss");
  assert.equal(bobAfter.rank, "Bronze");
  const settled = await request(`/battle/matches/${rankedOne.id}`, { token: bob.token });
  const deltas = new Map(settled.json.players.map((player) => [player.userId, player.ratingDelta]));
  assert.equal(deltas.get(alice.user.id), 31);
  assert.equal(deltas.get(bob.user.id), -31);
  pass("ranked: provisional elo moves the winner +31 and the loser -31", `rankedProblem=${rankedProblem.json.problem.functionName}`);

  const bobReplay = await request(`/battle/matches/${rankedOne.id}/submit`, {
    token: bob.token, method: "POST", body: { code: solutionFor(rankedOne.problemId) },
  });
  assert.equal(bobReplay.status, 404, "a settled match rejects the second submission");
  assert.deepEqual([(await rating(alice)).points, (await rating(bob)).points], [1130, 1059]);
  assert.equal((await rating(alice)).wins, 1, "settlement happened exactly once");
  pass("ranked: settlement is claimed exactly once");

  // --- Ranked boundary: 1249 + 32 = 1281 crosses into Gold -----------------
  await setPoints(alice.user.id, 1249);
  await setPoints(bob.user.id, 1248);
  const rankedTwo = await playMatch(alice, bob, "ranked 1249/1248");
  const secondWin = await request(`/battle/matches/${rankedTwo.id}/submit`, {
    token: alice.token, method: "POST", body: { code: solutionFor(rankedTwo.problemId) },
  });
  assert.equal(secondWin.json.status, "ACCEPTED");
  const aliceCrossed = await rating(alice);
  const bobDropped = await rating(bob);
  assert.equal(aliceCrossed.points, 1281, "1249 + 32 provisional elo gain");
  assert.equal(aliceCrossed.rank, "Gold", "the provisional win crosses 1250 into Gold");
  assert.equal(bobDropped.points, 1216, "1248 - 32 provisional elo loss");
  assert.equal(aliceCrossed.wins, 2, "second settlement applied once");
  pass("ranked: 1249+32=1281 crosses to Gold", `loser ${bobDropped.points}`);

  // --- Chat: history, unread, notifications, isolation ----------------------
  const follow = await request(`/players/${bob.user.id}/follow`, { token: alice.token, method: "PUT" });
  assert.equal(follow.status, 204);
  const followAgain = await request(`/players/${bob.user.id}/follow`, { token: alice.token, method: "PUT" });
  assert.equal(followAgain.status, 204);
  const unreadAfterFollow = await request("/notifications/unread-count", { token: bob.token });
  assert.equal(unreadAfterFollow.json.unreadCount, 1, "repeat follow does not duplicate notifications");
  const bobNotifications = await request("/notifications", { token: bob.token });
  const followNotice = bobNotifications.json.items.find((item) => item.type === "FOLLOW");
  assert.ok(followNotice, "follow notification exists");
  assert.equal(followNotice.actor.id, alice.user.id);
  pass("chat: follow notification is deduplicated", JSON.stringify(unreadAfterFollow.json));

  const firstMessage = await request(`/chat/${bob.user.id}/messages`, {
    token: alice.token, method: "POST", body: { body: "Hello from the arena check" },
  });
  assert.equal(firstMessage.status, 201);
  const secondMessage = await request(`/chat/${bob.user.id}/messages`, {
    token: alice.token, method: "POST", body: { body: "Second message for history" },
  });
  assert.equal(secondMessage.status, 201);

  const bobConversations = await request("/chat/conversations", { token: bob.token });
  const conversation = bobConversations.json.items.find((item) => item.peer.id === alice.user.id);
  assert.ok(conversation, "Bob has a conversation with Alice");
  assert.equal(conversation.unread, 2, "two unread messages");
  assert.equal(conversation.lastMessage.body, "Second message for history");
  const bobThread = await request(`/chat/${alice.user.id}/messages`, { token: bob.token });
  assert.deepEqual(bobThread.json.messages.map((message) => message.body),
    ["Hello from the arena check", "Second message for history"]);
  pass("chat: history and unread count are correct", `unread=${conversation.unread}`);

  await request(`/chat/${alice.user.id}/read`, { token: bob.token, method: "POST", body: {} });
  const afterRead = await request("/chat/conversations", { token: bob.token });
  assert.equal(afterRead.json.items.find((item) => item.peer.id === alice.user.id).unread, 0);
  const unreadAfterMessages = await request("/notifications/unread-count", { token: bob.token });
  assert.equal(unreadAfterMessages.json.unreadCount, 3, "follow + two message notifications");
  await request("/notifications/read", { token: bob.token, method: "POST", body: { all: true } });
  const unreadCleared = await request("/notifications/unread-count", { token: bob.token });
  assert.equal(unreadCleared.json.unreadCount, 0);
  pass("chat: unread messages clear, notification list stays readable");

  const eveConversations = await request("/chat/conversations", { token: eve.token });
  assert.deepEqual(eveConversations.json.items, [], "third account sees no conversations");
  const eveMatch = await request(`/battle/matches/${rankedTwo.id}`, { token: eve.token });
  assert.equal(eveMatch.status, 404, "third account cannot read the ranked match");
  const eveNotifications = await request("/notifications", { token: eve.token });
  assert.deepEqual(eveNotifications.json.items, [], "third account sees no notifications");
  const eveRating = await request("/battle/rating/me", { token: eve.token });
  assert.equal(eveRating.json.points, 1000, "third account rating untouched");
  pass("chat: another account cannot read match, chat or notifications data");

  // --- One continuous learning -> judged submission -> analytics -> comment path ----
  const lessonCandidates = await prisma.lesson.findMany({
    where: {
      prerequisiteId: null,
      topic: { course: { isPublished: true } },
      problems: { some: { isPublished: true } },
    },
    include: { problems: { where: { isPublished: true }, select: { id: true } } },
    orderBy: [{ position: "asc" }, { id: "asc" }],
  });
  const lessonFixture = lessonCandidates.find((lesson) =>
    lesson.problems.some((problem) => solutionFor(problem.id)),
  );
  assert.ok(lessonFixture, "seeded catalog has a prerequisite-free lesson with a reference solution");
  const lessonId = lessonFixture.id;
  const lessonResponse = await request(`/learning/lessons/${lessonId}`);
  assert.equal(lessonResponse.status, 200, "lesson is readable through the canonical API");
  const problemFixture = lessonFixture.problems.find((problem) => solutionFor(problem.id));
  const problemId = problemFixture.id;
  const started = await request(`/learning/lessons/${lessonId}/start`, {
    token: alice.token, method: "POST",
  });
  assert.equal(started.status, 200);
  assert.equal(started.json.state, "IN_PROGRESS");
  pass("learning: Alice starts a seeded lesson", lessonId);

  for (const lessonProblem of lessonFixture.problems) {
    const judged = await request(`/problems/${lessonProblem.id}/submit`, {
      // The fixtures are Python programs; whole-program problems accept them in any course.
      token: alice.token, method: "POST",
      body: { code: solutionFor(lessonProblem.id), ...(STDIO_FORMATS[lessonProblem.id] ? { language: "python" } : {}) },
    });
    assert.equal(judged.status, 200, `judge submission ${lessonProblem.id}: ${JSON.stringify(judged.json)}`);
    assert.equal(judged.json.status, "ACCEPTED", `real judge accepts ${lessonProblem.id}`);
  }
  pass("learning: real Docker judge accepts every required problem in the lesson", lessonId);

  const fastApiBase = process.env.FASTAPI_BASE_URL || "http://127.0.0.1:8000";
  async function fastApi(path, { token, method = "GET", body } = {}) {
    const response = await fetch(`${fastApiBase}/api${path}`, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    let json = null;
    try { json = await response.json(); } catch {}
    return { status: response.status, json };
  }

  const completed = await fastApi(`/users/${alice.user.id}/progress`, {
    token: alice.token, method: "POST", body: { lesson_id: lessonId },
  });
  assert.equal(completed.status, 200, `lesson completion: ${JSON.stringify(completed.json)}`);
  const progressBeforeRestart = await fastApi(`/users/${alice.user.id}/progress`, { token: alice.token });
  assert.equal(progressBeforeRestart.status, 200);
  assert.ok(
    (progressBeforeRestart.json.lessons ?? []).some((item) => item.lessonId === lessonId && item.completedAt),
    "lesson completion is persisted in canonical PostgreSQL",
  );
  pass("learning: judged completion is recorded in canonical progress", lessonId);

  const analytics = await fastApi(`/players/${alice.user.id}/activity`, { token: alice.token });
  assert.equal(analytics.status, 200, `activity analytics: ${JSON.stringify(analytics.json)}`);
  assert.ok(analytics.json.year.submissions >= lessonFixture.problems.length, "accepted submissions appear in activity analytics");
  assert.ok(analytics.json.year.solved >= lessonFixture.problems.length, "accepted problems appear in solved analytics");
  pass("analytics: accepted lesson submission appears in FastAPI activity view");

  const comment = await fastApi(`/problems/${problemId}/comments`, {
    token: alice.token, method: "POST", body: { body: "GPT4 QA two-account persistence comment" },
  });
  assert.equal(comment.status, 201, `comment create: ${JSON.stringify(comment.json)}`);
  const commentsBeforeRestart = await fastApi(`/problems/${problemId}/comments`);
  assert.ok(
    commentsBeforeRestart.json.comments.some((item) => item.id === comment.json.id),
    "comment is visible from a fresh FastAPI request",
  );
  pass("comments: authenticated comment is stored in shared PostgreSQL", comment.json.id);

  // Final ranked duel comes after profile, follow, chat, lesson, analytics and comment.
  await setPoints(alice.user.id, 1300);
  await setPoints(bob.user.id, 1290);
  const finalRanked = await playMatch(alice, bob, "post-learning/comment ranked duel");
  const finalRankedProblem = await request(`/problems/${finalRanked.problemId}`);
  assert.equal(finalRankedProblem.status, 200);
  const finalRankedWin = await request(`/battle/matches/${finalRanked.id}/submit`, {
    token: alice.token, method: "POST",
    body: { code: solutionFor(finalRanked.problemId) },
  });
  assert.equal(finalRankedWin.json.status, "ACCEPTED");
  assert.equal(finalRankedWin.json.matchCompleted, true);
  const finalRatings = { alice: (await rating(alice)).points, bob: (await rating(bob)).points };
  pass("ranked: duel completes after learning, analytics and comments", finalRanked.id);

  if (process.env.GPT4_QA_STATE_FILE) {
    await writeFile(process.env.GPT4_QA_STATE_FILE, JSON.stringify({
      alice: { id: alice.user.id, token: alice.token },
      bob: { id: bob.user.id, token: bob.token },
      eve: { id: eve.user.id, token: eve.token },
      rankedMatchId: finalRanked.id,
      expectedMessages: ["Hello from the arena check", "Second message for history"],
      expectedRatings: finalRatings,
      lessonId,
      problemId,
      expectedCommentId: comment.json.id,
      expectedProfile: { displayName: "GPT4 QA Alice", bio: "Two-account integration acceptance" },
    }, null, 2));
  }
  console.log(`\nALL ${results.length} CHECKS PASSED`);
} catch (error) {
  console.error("FAIL", error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
