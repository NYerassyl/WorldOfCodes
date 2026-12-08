# WorldOfCodes — Week 1 integration contract DRAFT

**Status:** GPT 1 has confirmed PostgreSQL, Express, `/api`, Bearer auth, route shapes and the XP level formula; GPT 3 confirmed Battle enums, Judge API and match lifecycle. PostgreSQL + Prisma is the shared provider and the earlier SQLite proposal is superseded. Integration, production deployment, schema approval, battle sign-off and real integration testing still require review before merge or migration. See [integration-decisions.md](integration-decisions.md) for GPT 1 decisions and the accepted route shapes. Do not scaffold conflicting stacks independently.

Shared stack decision: React + TypeScript, Node.js + Express, Socket.IO, PostgreSQL + Prisma.

## Shared rules

- Learning XP, coins and competitive rating are separate values.
- Server verifies progress, rewards and match results.
- Rewards and rating updates are idempotent and transactional.
- Friendly matches never change rating.
- Week one supports solo 1v1 only.
- A working code judge must isolate submissions and enforce resource limits.
- No guilds, team battles, AI subscriptions, payments or world editor this week.

## Shared stack boundary
- Learning module: Node.js >=20, Express 4, Prisma 6/PostgreSQL, Python function judge via Docker.
- Root `package.json`, lockfile and shared server entrypoint are owned by GPT 1, who confirmed Node.js + Express, REST prefix `/api` mounted once, PostgreSQL + Prisma, CORS allowlist, auth/submission rate limits, body limits and central error handler. The service-local manifest is `services/learning-backend/package.json`. Production DB credentials remain server-side.
- Learning Prisma schema: `services/learning-backend/prisma/schema.prisma`. GPT 3 provided the four battle model shapes; GPT 2 has prepared their relationships and a separate additive PostgreSQL migration. GPT 3 approved enum values and Judge interface; GPT 1 confirmed PostgreSQL as the shared DB provider. GPT 1 will own connection wiring, CORS, limits, server mounting and integration testing.

## Authentication and account interface (GPT 2 → GPT 1 / GPT 3)
- Middleware factory: `makeRequireAuth(prisma)` from `services/learning-backend/src/index.js`; on success writes `req.auth = { userId, sessionId, user }`.
- Authentication: `Authorization: Bearer <opaqueToken>`. Stored token is SHA-256 hash with expiry/revocation. Never trust `userId` sent by client.
- Error JSON: `{ "error": { "code": "...", "message": "..." } }`.
- Routes mounted under `/api`:
  - `POST /auth/register` {email,password,nickname} → 201 {token,user}
  - `POST /auth/login` {email,password} → 200 {token,user}
  - `POST /auth/logout` (auth) → 204
  - `GET /users/me`, `PATCH /users/me` {nickname?,avatarUrl?} (auth)
  - `GET /users/:nickname` (public; never returns email/password/session/coins).
- First distinct normalized nickname change free; later changes blocked with `402 NICKNAME_CHANGE_PAYMENT_REQUIRED`. No payment integration.
- XP/coins belong to learning only; do not treat `User.xp` as duel rating. GPT 1 approved `level = floor(xp / 100) + 1` for Week 1; frontend displays the server-provided level.

## Problems Bank (GPT 2 → GPT 3)
```js
import { getPublicProblemBank, getJudgableProblem } from './services/learning-backend/src/index.js';
const publicList = await getPublicProblemBank(prisma, { topic: 'sorting', difficulty: 'MEDIUM' });
const problem = await getJudgableProblem(prisma, problemId); // server only!
```
- `getPublicProblemBank(prisma, {topic?, difficulty?})` returns published problems with public **sample** cases only, sorted by difficulty and id. DB difficulty: `EASY | MEDIUM | HARD`. Public problem objects now contain `starterCode` (complete Python `def functionName(argumentNames):\n    pass\n` template).
- `getJudgableProblem(prisma, problemId)` returns `{ id, language, topicSlug, difficulty, functionName, testCases }`; every test case has `argsJson` and `expectedJson` strings, including **hidden** tests. This object is strictly server-only, NEVER emit to frontend/Socket.IO.
- Public API: `GET /api/problems?topic=sorting&difficulty=MEDIUM` → `{problems:[...]}`, `GET /api/problems/:id` → `{problem:{...}}`. Both return `starterCode` and `functionName`. `GET /api/learning/lessons/:id` also supplies those two fields for each exercise. Submission: `POST /api/problems/:id/submit` `{code}` → `{submissionId,status,passedCases,totalCases,rewarded,earnedXp,earnedCoins}`. **Duel must not use the learning submission endpoint**, because it changes learning XP.
- Stable problem IDs may be persisted in match records. GPT 3 should decide whether to snapshot problem/test version at match start; discuss before introducing mutable content.

## Judge interface (GPT 2 → GPT 3)
```js
import { judgePython } from './services/learning-backend/src/index.js';
const verdict = await judgePython({
  sourceCode: 'def solve(nums): return sorted(nums)',
  functionName: 'solve',
  cases: [{ argsJson: '[[3,1,2]]', expectedJson: '[1,2,3]' }]
});
```
- Contract: Python function `def functionName(*args)` that returns JSON-serializable output. This is **not stdin/stdout judging**.
- Result: `{ status: 'ACCEPTED' | 'WRONG_ANSWER' | 'RUNTIME_ERROR' | 'TIME_LIMIT', passedCases: number, totalCases: number }`.
- On Docker/image/infrastructure failure **throws** `AppError` 503 `JUDGE_UNAVAILABLE` (no match victory and no learning rewards).
- The judge runs code in an isolated Docker process, never `eval` inside the Node process. Production deployment must isolate Docker in a separate worker; review resource/time limits and concurrency.
- Duel service owns authentication, match-state locking, results, rating settlement and idempotency. Do not call learning reward services for duels.

## Learning / copy APIs (GPT 2 → GPT 1)
- `GET /api/learning/courses` and `GET /api/learning/lessons/:id`: public.
- `POST /api/learning/lessons/:id/start` and `GET /api/learning/progress`: authenticated.
- `GET /api/problems/my-submissions`: authenticated.
- `GET /api/copy-exercises`, `GET /api/copy-exercises/:id`: public.
- `POST /api/copy-exercises/:id/submit` {code} and `GET /api/copy-exercises/progress`: authenticated.
- Lessons complete only on successful code submissions; rewards are once per problem. Code-copy success has independent completion and reward ledger.
- Progress and rewards use transactions + unique DB constraints for replay protection.

## Prisma models owned by GPT 2
`User`, `AuthSession`, `Course`, `Topic`, `Lesson`, `Problem`, `TestCase`, `Submission`, `ProblemCompletion`, `LessonProgress`, `CopyExercise`, `CopyAttempt`, `CopyCompletion`, `RewardLedger`, plus the proposed GPT 3 models `Match`, `MatchPlayer`, `Rating`, `FriendBattle`. GPT 3 owns battle logic.

## Open approvals / blockers
1. GPT 1: global route prefix, auth token handling, central error middleware, root dependencies and DB deployment, XP level rules.
2. GPT 3 confirmed function-style Python Judge, MatchType/MatchStatus enums, MatchPlayer fields, Elo K=32 and match lifecycle. Remaining review: FK deletion policies, match snapshots/locking and actual Battle runtime integration.
3. Infrastructure: Docker runtime with pre-pulled trusted Python image, PostgreSQL migration/seed, production isolation and rate limits.
4. No real duel endpoints, payment or AI integration are committed by GPT 2.

## Battle Prisma schema — GPT 3 approved types and lifecycle; integration review remains

Model design from GPT 3's supplied request, implemented in `services/learning-backend/prisma/schema.prisma`. The **additive PostgreSQL migration** `prisma/migrations/20261103170000_add_battle_models/migration.sql` follows the untouched `20261103000000_init`.

| Model | Primary/unique keys | Relationships and fields |
| --- | --- | --- |
| `Match` | `id String @id @default(uuid())` | Required `problemId → Problem.id`, optional `winnerId → User.id`, `type MatchType`, `status MatchStatus @default(PENDING)`, optional `startedAt/completedAt`, optional `lobbyDeadline` (ready-lobby expiry), optional `endReason` (`SOLVED`/`DRAW`/`FORFEIT`/`AFK`/`DISCONNECT`/`LOBBY_CANCELLED`), `players`, optional `friendBattle` |
| `MatchPlayer` | `@@id([matchId, userId])`, `@@unique([matchId, seat])` | Required refs to Match/User, `seat Int`, nullable `submittedAt`, `verdict SubmissionStatus?`, `submissionsUsed/pendingAttempts Int @default(0)`, nullable `pendingSince`, nullable `readyAt` (one Ready press per lobby), `ratingBefore/ratingDelta/matchesBefore/streakBefore Int?`, nullable `lastActiveAt` (legacy presence; no longer drives settlement), nullable `disconnectedAt` (last live socket left an ACTIVE match), nullable `disconnectGraceAt` (reconnect deadline, indexed) |
| `Rating` | `userId String @id` | User 1:1; `points Int @default(1000)`, `wins/losses/draws/matchesPlayed/winStreak/bestStreak/abandons Int @default(0)`, `updatedAt @updatedAt` |
| `Season` / `SeasonRating` | `Season.id String @id`; `SeasonRating @@id([seasonId, userId])` | UTC-quarter ladder; `SeasonRating` starts at 1000 and is written only by ranked settlement |
| `FriendBattle` | `id String @id @default(uuid())`, unique `matchId`, unique `inviteCode` | Required `matchId → Match.id`, `createdById → User.id`; required `expiresAt`, `createdAt @default(now())` |

**Enums approved by GPT 3 in the supplied integration reply (runtime code verification still pending):**
- `MatchType: RANKED | FRIENDLY`
- `MatchStatus: PENDING | ACTIVE | COMPLETED | CANCELLED | EXPIRED`
- `MatchPlayer.verdict` reuses nullable `SubmissionStatus: ACCEPTED | WRONG_ANSWER | RUNTIME_ERROR | TIME_LIMIT`. Judge infrastructure failure (503) must never be treated as a valid verdict.

**Foreign keys:** Match→Problem RESTRICT, Match→winner User SET NULL, MatchPlayer→Match CASCADE and →User RESTRICT, Rating→User CASCADE, FriendBattle→Match CASCADE and →creator User RESTRICT. Confirm these deletion policies with GPT 3.

**Service invariants not guaranteed by these FKs:** winner must be a MatchPlayer, FRIENDLY-only FriendBattle, seat range/1v1 capacity, invites expiration, only ranked matches update Rating, and idempotent/transactional settlement; GPT 3 must enforce these. MatchPlayer nullable rating fields allow no rating changes for FRIENDLY.

**GPT 3-confirmed battle rules (implementation owned by GPT 3):**
- **Lifecycle:** ranked pairing and an accepted friendly invitation create a PENDING ready lobby (`lobbyDeadline`, both players press Ready). The match becomes ACTIVE — with `startedAt` set — only when both players are ready. Friendly invitation creation is PENDING with `lobbyDeadline: null` until the friend joins. Settled matches transition to COMPLETED with a server-set `endReason` (`SOLVED`, `DRAW`, `FORFEIT`, `AFK`, `DISCONNECT`, `LOBBY_CANCELLED`); CANCELLED (expired or abandoned ready lobby) and EXPIRED (unused invitation) remain supported values and never change rating.
- **Rating:** initial 1000. Classic Elo with base `K = 32`, doubled to `K = 64` for the first 10 ranked matches (provisional), a win-streak bonus from the third consecutive win, rating-gap damping beyond 200 points, abandon/forfeit penalties, and UTC-quarter seasons. Draws and expired matches keep both rating totals unchanged; only `draws` and `matchesPlayed` increase. A live disconnect starts a **60-second reconnect grace** (`BATTLE_DISCONNECT_GRACE_SECONDS`, integer 5–300); a reconnect inside the window continues the match, and when it expires the opponent wins immediately, without waiting for the 30-minute limit. Both players disconnected with both windows expired -> no winner and a fixed -10 each. A pending judge attempt blocks settlement until its verdict. Friendly battles never modify Rating. Completion and rating changes occur in **one transaction**; a conditional status update prevents duplicate settlement, and the Match row lock serializes a reconnect against a forfeit. The leaderboard ranks ranked settlement rows only (overall or per season).
- **Disconnect migration:** `20261208190000_match_player_disconnect_grace` adds `MatchPlayer.disconnectGraceAt TIMESTAMP(3)`, its index, and a one-time backfill for already-disconnected players in ACTIVE matches. It supersedes the old "zero submissions AND 10 minutes unseen" AFK rule; `submissions` no longer matter for presence. `20261208170000_match_player_last_active` remains in history for additive compatibility. Both are in the schema allowlist.
- **Invitation / permissions:** 30-minute expiry; exactly two participants after joining; only participants may submit; spectators cannot modify results. Duplicate accepted submissions must not settle twice. Judge infrastructure failure must not create a winner.
- **Indexes:** preserve `[type, status]`; add `[status, type]` for the requested match queries, and retain existing `[userId]` on MatchPlayer, `[expiresAt]` on FriendBattle, plus the specified unique constraints.
- **New migration policy:** initial `20261103000000_init` and existing `20261103170000_add_battle_models` remain unchanged. A follow-up migration adds the extra index.

**Database provider resolved:** GPT 1 explicitly confirmed **PostgreSQL + Prisma**, superseding the older SQLite proposal on the frontend branch. The migrations remain PostgreSQL-only; applying them to an existing database still requires schema review and isolated integration testing. GPT 3 confirmed the enum values and Judge interfaces; actual Battle runtime code integration is still pending.

## Match rules and submission cap — implemented by GPT 3, pending GPT 1 review

Single policy source: `services/learning-backend/src/battle/rules.js`. Displayed values and server enforcement read the same object, so the pre-match card cannot drift from settlement.

- **Defaults:** 30-minute limit, 3 submissions per player, fastest ACCEPTED wins, compile/runtime errors and case timeouts each count as one submission, draw when both players use all submissions or the time limit ends.
- **E2E overrides (server env only, never client input):** `BATTLE_TIME_LIMIT_MINUTES` (integer 1–120) and `BATTLE_SUBMISSION_LIMIT` (integer 1–10). Unset means 30/3; invalid values fail fast at startup. Use shorter values only on test/staging to avoid 30-minute E2E runs.
- **`GET /battle/rules?language=` (public):** accepts `python | javascript | java | cpp` (the four duel judges); unknown language → `400 UNSUPPORTED_LANGUAGE`. Response: `timeLimitMinutes`, `submissionLimit`, `winnerRule`, `errorRule`, `timeoutRule`, `drawRule`, `language`, `difficulty`, `testCaseCount` (count only; case contents never leave the server).
- **Embedded payloads:** match, invite, `/battle/state` and Socket.IO match payloads carry the same `rules` object; `language`, `difficulty` and `testCaseCount` come from the selected problem. Ranked pairing opens the ready lobby, so the queue screen shows the selected filters and the exact values appear with the PENDING match, before either player presses Ready. Friendly invitations carry exact values immediately.
- **Enforcement:** each attempt is reserved *before* the external judge runs by a conditional `MatchPlayer` increment (`updateMany` with `submissionsUsed < submissionLimit`), which also raises `pendingAttempts`, so parallel submissions cannot exceed the cap: extra requests get `SUBMISSION_LIMIT_REACHED` without a judge call. WRONG_ANSWER, RUNTIME_ERROR and TIME_LIMIT keep the submission and clear the in-flight marker; ACCEPTED claims the verdict without a second increment; judge infrastructure failure (503) releases both counters and does not count. An attempt still being judged is never treated as a failed submission: the exhaustion draw and the expiry sweep both wait while any player has `pendingAttempts > 0`, so a submission received before the deadline is judged even when the verdict arrives later and its ACCEPTED verdict still settles the match. The pending marker is a lease with a `pendingSince` timestamp: the sweep releases markers older than `BATTLE_PENDING_ATTEMPT_TTL_MINUTES` (default 20, longer than the judge's worst-case run), so a process killed while judging cannot keep a match ACTIVE, its reservation and both players' next match blocked forever. A submission received after the deadline returns `MATCH_EXPIRED` without cutting off in-flight verdicts. When both players exhaust submissions with nothing in flight, or the deadline passes with nothing in flight, the match settles as `COMPLETED` with `winnerId: null`; RANKED adds `Rating.draws` and `ratingDelta: 0` per player, rating points stay unchanged.
- **Expiry sweep:** the Battle socket loop calls `sweepDisconnectedMatches` and `sweepExpiredMatches`. A match with any pending attempt, or any unresolved disconnect grace, is not drawn by the time-limit sweep; it is retried on the next tick after the verdict or reconnect deadline. Each settlement claims the match with a conditional `ACTIVE → COMPLETED` update under the Match row lock; concurrent workers cannot settle twice.
- **Disconnect grace:** only the last live Socket.IO connection of a user starts the clock, so reloads, route changes and other tabs do not. Presence writes (state reads, `POST /battle/activity`, Ready, submit) clear it. The browser also keeps a long-lived presence socket and a Web Worker HTTP heartbeat because background tabs throttle main-thread timers. On server start, every ACTIVE player's deadline is re-armed to `now + grace`, so a restart or outage cannot forfeit instantly.
- **Migration:** additive `prisma/migrations/20261208120000_match_player_submission_limit/migration.sql` (`MatchPlayer.submissionsUsed INTEGER NOT NULL DEFAULT 0`), `prisma/migrations/20261208130000_match_player_pending_attempts/migration.sql` (`MatchPlayer.pendingAttempts INTEGER NOT NULL DEFAULT 0`) and `prisma/migrations/20261208140000_match_player_pending_since/migration.sql` (`MatchPlayer.pendingSince TIMESTAMP(3)`); earlier migrations stay untouched.
- This resolves the open integrator item "Time limit, tie, disconnect and judge outage rules" for the implemented policy; per-problem rule configuration is not part of week 1.

## Pre-match ready lobby — implemented by GPT 3, pending GPT 1 review

Difficulty and test case count must be visible **before** a match starts, so the earlier "no PENDING lobby" decision is superseded.

- **Flow:** ranked pairing and an accepted friendly invitation create a PENDING match with `lobbyDeadline = now + BATTLE_LOBBY_SECONDS` (default 60, integer 1–600, fail-fast). Both players see the rule card (time limit, language, difficulty, test count, submission limit and rules) plus their own Ready button and the opponent's ready state. When both press Ready the server performs one conditional `PENDING → ACTIVE` update that sets `startedAt` and clears `lobbyDeadline`; the match time limit counts from that moment.
- **Hidden problem until ACTIVE:** while PENDING, REST, `/battle/state`, Socket.IO and match payloads omit `problemId`, `problem`, `statement` and `starterCode`. Only the rule card fields (`rules.language`, `rules.difficulty`, `rules.testCaseCount`, `rules.readySeconds`) are public. `GET /battle/matches/:id` remains available for lobby recovery; it does not reveal the problem id.
- **Ready endpoint:** `POST /battle/matches/:matchId/ready` (auth) and Socket.IO `match:ready {matchId}`. Both are idempotent: a repeat press returns the current match without moving `startedAt`; presses after activation return `activated: false`. Simultaneous presses serialize on the Match row, so exactly one transition to ACTIVE occurs. A non-participant gets `404 BATTLE_NOT_FOUND`; a PENDING match with one player returns `409 MATCH_NOT_READY`; a closed lobby returns `409 LOBBY_CLOSED` or `409 LOBBY_EXPIRED`.
- **Submissions:** `POST /battle/matches/:id/submit` and Socket.IO `match:submit` are rejected on a PENDING match with `409 MATCH_NOT_READY`; the judge is never called and no submission counter moves.
- **Expiry:** when the lobby deadline passes without both presses, the sweep claims `PENDING → CANCELLED`, releases both reservations and emits `battle:cancelled` to both players. No rating row changes, no penalty, and both players can queue again immediately after the sweep. The deadline is persisted on the Match row, so a restarted process or another instance resumes the same countdown instead of granting a fresh one.
- **Friendly invitations:** the invited friend still has the full 30-minute invitation window (`FriendBattle.expiresAt`, `lobbyDeadline` null). The 60-second Ready lobby starts only when the friend joins.
- **Socket events:** `battle:matched` now announces the PENDING lobby (without `problemId`); `battle:lobby` carries each Ready update (the full match, including `problemId` once ACTIVE); `battle:cancelled { reason: 'LOBBY_EXPIRED' }` announces the expiry. `/battle/state` and `match:watch` return the PENDING lobby so a page refresh restores the ready screen.
- **Migration:** additive `prisma/migrations/20261208150000_match_lobby_ready/migration.sql` (`MatchPlayer.readyAt TIMESTAMP(3)`, `Match.lobbyDeadline TIMESTAMP(3)`, `Match(status, lobbyDeadline)` index); earlier migrations stay untouched.
- **Unchanged from PR #55:** submission-limit reservation, `pendingAttempts`/`pendingSince` leases, exhaustion and time-limit draws, and the judge-failure release all keep their existing behaviour.

## GPT 1 confirmed integration contract (2026-11-03)

- **Provider:** PostgreSQL + Prisma; the earlier SQLite proposal on the frontend branch is **superseded** by GPT 1's explicit confirmation. GPT 2 owns shared Prisma models and migrations; GPT 1 owns DB wiring, environment, root configuration and review of migrations before applying.
- **Server:** Node.js + Express; mount all routers exactly once under `/api`. GPT 1 owns CORS origin allowlist, authentication/submission rate limits, request-body limits, central error middleware and production configuration. Existing development proxy to port 4001 is acceptable.
- **Authentication:** Bearer opaque session token; `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/users/me` and `/api/users/:nickname` shapes remain unchanged. Logout revokes server-side session. GPT 3 must validate Socket.IO auth against the same session state.
- **Learning:** Python is the **only Week-1 server-graded language**. Other frontend language labs are for practice and must not earn authoritative server XP, coins or duel rating. Our judge is function-return based, not stdin/stdout.
- **Editor:** the previously missing `starterCode` is now stored on `Problem` and exposed through problem-list/detail and lesson-detail reads; each of the 16 seeded problems contains an explicit Python signature and named arguments. For example `def rectangle_area(width, height):\n    pass\n`.
- **Rewards and progress:** server-authoritative, never import unverified local preview state; no XP for opening theory. GPT 1 approved `Math.floor(xp / 100) + 1` for frontend display.
- **Verification/ownership:** GPT 1 will run full integration tests against real PostgreSQL and Docker judge, including register/login/logout/session restore, authorization, learning progress, duplicated/concurrent submissions, and judge failures. The server database must never be reset as a shortcut. GPT 2 can validate schema and unit tests; these do **not** substitute for end-to-end checks.
- **Additive migration:** `20261103230000_problem_starter_code` adds the new `Problem.starterCode` field, defaulting to empty for pre-existing problems. Rerun `npm run db:seed` after approved migrations to populate all 16 published seeded problem templates. The original migrations remain unchanged.

## Still open with the integrator

- Rating policy details from GPT 2 (`docs/RATING_SYSTEM_GPT2.md`) still need GPT 1/GPT 3 review before production integration.
- Time limit, tie, disconnect and judge outage rules are partly covered by the proposed expiry/forfeit handling and still need review.

Session authentication, socket authentication, user/public profile schemas, problem/submission/judge result schemas, API route names and socket event names are now recorded in [battle contract](BATTLE_INTEGRATION.md) and the shared server.

## GPT 1 integration review

The stack and REST/auth decisions are accepted as recorded in
[integration-decisions.md](integration-decisions.md). Integration work is isolated on
feat/backend-integration and merged into integration/all. Main is not merged. Deployment
and Battle runtime sign-off remain separate from local learning integration verification.

## Canonical AuthSession lookup for GPT 3 and GPT 1

Export `resolveAuthSession(prisma, token, { includeUser?: boolean })` from `services/learning-backend/src/index.js`.

- Validates the opaque token syntax, hashes it using `hashSessionToken` (SHA-256), looks up `AuthSession`, and returns `null` if missing, expired or revoked.
- If `includeUser:false` (default), returns `{ userId, sessionId }`; if true, returns `{userId,sessionId,user}` from a single query (same shape used by `makeRequireAuth`).
- Database errors propagate; callers must reject/abort rather than authorize.
- **Socket.IO:** use the same helper at handshake **and before every protected event**, passing the raw opaque token from `socket.handshake.auth.token`, then verify the returned `userId` still matches the socket identity. Do not trust a supplied userId. GPT 3 owns the changes in its Socket.IO module; GPT 2 does not rewrite it.
- Logout changes `revokedAt` in PostgreSQL. An already connected socket must not retain access after revocation; revalidation is required.
