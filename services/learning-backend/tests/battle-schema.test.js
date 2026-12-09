import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const schema = read('../prisma/schema.prisma');
const init = read('../prisma/migrations/20261103000000_init/migration.sql');
const additive = read('../prisma/migrations/20261103170000_add_battle_models/migration.sql');
const model = name => {
  const match = schema.match(new RegExp('^model ' + name + ' \\{([\\s\\S]*?)^\\}', 'm'));
  assert.ok(match, 'Prisma model missing: ' + name);
  return match[1];
};

test('all prior learning and account models remain present', () => {
  for (const name of [
    'User','AuthSession','Course','Topic','Lesson','Problem','TestCase',
    'Submission','ProblemCompletion','LessonProgress','CopyExercise',
    'CopyAttempt','CopyCompletion','RewardLedger'
  ]) assert.ok(model(name).length > 0);
  assert.match(schema, /provider\s*=\s*"postgresql"/);
});

test('Match uses existing Problem and User with inverse relations', () => {
  const m = model('Match');
  assert.match(m, /problemId\s+String/);
  assert.match(m, /winnerId\s+String\?/);
  assert.match(m, /type\s+MatchType/);
  assert.match(m, /status\s+MatchStatus\s+@default\(PENDING\)/);
  assert.match(m, /problem\s+Problem\s+@relation\(fields: \[problemId\], references: \[id\]/);
  assert.match(m, /winner\s+User\?\s+@relation\("MatchWinner", fields: \[winnerId\]/);
  assert.match(model('Problem'), /matches\s+Match\[\]/);
  assert.match(model('User'), /wonMatches\s+Match\[\]\s+@relation\("MatchWinner"\)/);
  assert.match(model('User'), /matchPlayers\s+MatchPlayer\[\]/);
});

test('MatchPlayer has composite PK, unique seat, and nullable result', () => {
  const m = model('MatchPlayer');
  assert.match(m, /@@id\(\[matchId, userId\]\)/);
  assert.match(m, /@@unique\(\[matchId, seat\]\)/);
  assert.match(m, /verdict\s+SubmissionStatus\?/);
  assert.match(m, /submittedAt\s+DateTime\?/);
  assert.match(m, /ratingBefore\s+Int\?/);
  assert.match(m, /ratingDelta\s+Int\?/);
  assert.match(additive, /PRIMARY KEY \("matchId", "userId"\)/);
  assert.match(additive, /CREATE UNIQUE INDEX "MatchPlayer_matchId_seat_key"/);
});

test('ready lobby state is additive and persisted for restart recovery', () => {
  assert.match(model('MatchPlayer'), /readyAt\s+DateTime\?/);
  assert.match(model('Match'), /lobbyDeadline\s+DateTime\?/);
  assert.match(model('Match'), /@@index\(\[status, lobbyDeadline\]\)/);
  const lobby = read('../prisma/migrations/20261208150000_match_lobby_ready/migration.sql');
  assert.match(lobby, /ALTER TABLE "MatchPlayer" ADD COLUMN "readyAt" TIMESTAMP\(3\)/);
  assert.match(lobby, /ALTER TABLE "Match" ADD COLUMN "lobbyDeadline" TIMESTAMP\(3\)/);
  assert.match(lobby, /CREATE INDEX "Match_status_lobbyDeadline_idx" ON "Match"\("status", "lobbyDeadline"\)/);
  assert.doesNotMatch(lobby, /DROP|UPDATE |DELETE /);
});

test('in-flight submission tracking is additive and defaults to none pending', () => {
  assert.match(model('MatchPlayer'), /pendingAttempts\s+Int\s+@default\(0\)/);
  assert.match(model('MatchPlayer'), /pendingSince\s+DateTime\?/);
  const pending = read('../prisma/migrations/20261208130000_match_player_pending_attempts/migration.sql');
  assert.match(pending, /ALTER TABLE "MatchPlayer" ADD COLUMN "pendingAttempts" INTEGER NOT NULL DEFAULT 0/);
  assert.doesNotMatch(pending, /DROP|UPDATE |DELETE /);
  const lease = read('../prisma/migrations/20261208140000_match_player_pending_since/migration.sql');
  assert.match(lease, /ALTER TABLE "MatchPlayer" ADD COLUMN "pendingSince" TIMESTAMP\(3\)/);
  assert.doesNotMatch(lease, /DROP|UPDATE |DELETE /);
});

test('Rating is separate from learning XP and starts at 1000', () => {
  const m = model('Rating');
  assert.match(m, /userId\s+String\s+@id/);
  assert.match(m, /points\s+Int\s+@default\(1000\)/);
  for (const field of ['wins','losses','draws','matchesPlayed','winStreak','bestStreak','abandons']) {
    assert.match(m, new RegExp(field + '\\s+Int\\s+@default\\(0\\)'));
  }
  assert.match(m, /updatedAt\s+DateTime\s+@updatedAt/);
  assert.match(model('User'), /rating\s+Rating\?/);
  assert.match(additive, /"points" INTEGER NOT NULL DEFAULT 1000/);
});

test('rating v2 migration adds end reason, disconnect marker and season tables', () => {
  const ratingMigration = read('../prisma/migrations/20261208160000_rating_seasons/migration.sql');
  const match = model('Match');
  assert.match(match, /lobbyDeadline\s+DateTime\?/);
  assert.match(match, /endReason\s+String\?/);
  assert.doesNotMatch(match, /deadlineAt/);
  const player = model('MatchPlayer');
  assert.match(player, /matchesBefore\s+Int\?/);
  assert.match(player, /streakBefore\s+Int\?/);
  assert.match(player, /disconnectedAt\s+DateTime\?/);
  assert.doesNotMatch(player, /attempts\s+Int\s+@default\(0\)/);
  assert.doesNotMatch(player, /lastActivityAt/);
  assert.doesNotMatch(player, /forfeitedAt/);
  assert.match(model('User'), /seasonRatings\s+SeasonRating\[\]/);
  const season = model('Season');
  assert.match(season, /id\s+String\s+@id/);
  assert.match(season, /startsAt\s+DateTime/);
  assert.match(season, /endsAt\s+DateTime/);
  assert.match(season, /ratings\s+SeasonRating\[\]/);
  const seasonRating = model('SeasonRating');
  assert.match(seasonRating, /@@id\(\[seasonId, userId\]\)/);
  assert.match(seasonRating, /points\s+Int\s+@default\(1000\)/);
  assert.match(seasonRating, /season\s+Season\s+@relation/);
  assert.match(seasonRating, /user\s+User\s+@relation/);
  for (const name of ['Season', 'SeasonRating']) {
    assert.match(ratingMigration, new RegExp('CREATE TABLE "' + name + '"'));
  }
  assert.match(ratingMigration, /ADD COLUMN "endReason" TEXT/);
  assert.match(ratingMigration, /ADD COLUMN "disconnectedAt" TIMESTAMP\(3\)/);
  assert.match(ratingMigration, /UPDATE "Rating" SET "matchesPlayed" = "wins" \+ "losses" \+ "draws"/);
  assert.doesNotMatch(ratingMigration, /deadlineAt|forfeitedAt|lastActivityAt/);
  assert.doesNotMatch(ratingMigration, /DROP TABLE|ALTER TABLE "User" ADD COLUMN|ALTER TABLE "Problem" ADD COLUMN/);
});

test('AFK activity tracking is additive and independent of socket disconnects', () => {
  assert.match(model('MatchPlayer'), /lastActiveAt\s+DateTime\?/);
  assert.match(model('MatchPlayer'), /disconnectedAt\s+DateTime\?/);
  const activity = read('../prisma/migrations/20261208170000_match_player_last_active/migration.sql');
  assert.match(activity, /ADD COLUMN "lastActiveAt" TIMESTAMP\(3\)/);
  assert.match(activity, /UPDATE "MatchPlayer"[\s\S]*"Match"\."status" = 'ACTIVE'/);
  assert.doesNotMatch(activity, /DROP |DELETE /);
});

test('duel submission ledger is a later additive migration with an exact-code unique key', () => {
  const ledger = read('../prisma/migrations/20261208180000_battle_submissions/migration.sql');
  assert.ok('20261208180000_battle_submissions' > '20261208170000_match_player_last_active');

  const submission = model('BattleSubmission');
  assert.match(submission, /matchId\s+String/);
  assert.match(submission, /userId\s+String/);
  assert.match(submission, /sourceCode\s+String\s+@db\.Text/);
  assert.match(submission, /codeHash\s+String/);
  assert.match(submission, /verdict\s+BattleVerdict\?/);
  assert.match(submission, /runtimeMs\s+Int\?/);
  assert.match(submission, /memoryBytes\s+Int\?/);
  assert.match(submission, /@@unique\(\[matchId, userId, codeHash\]\)/);
  assert.match(submission, /onDelete: Cascade/);
  assert.match(submission, /onDelete: Restrict/);
  const cases = model('BattleSubmissionCase');
  assert.match(cases, /status\s+BattleCaseStatus/);
  assert.match(cases, /@@unique\(\[submissionId, position\]\)/);
  assert.match(model('User'), /battleSubmissions\s+BattleSubmission\[\]/);
  assert.match(model('Match'), /submissions\s+BattleSubmission\[\]/);

  assert.match(schema, /enum BattleVerdict \{\s+ACCEPTED\s+WRONG_ANSWER\s+RUNTIME_ERROR\s+TIME_LIMIT\s+MEMORY_LIMIT\s+OUTPUT_LIMIT\s+\}/);
  assert.match(schema, /enum BattleCaseStatus \{\s+PASSED\s+NOT_RUN\s+WRONG_ANSWER\s+RUNTIME_ERROR\s+TIME_LIMIT\s+MEMORY_LIMIT\s+OUTPUT_LIMIT\s+\}/);
  assert.match(ledger, /CREATE TYPE "BattleVerdict" AS ENUM \('ACCEPTED', 'WRONG_ANSWER', 'RUNTIME_ERROR', 'TIME_LIMIT', 'MEMORY_LIMIT', 'OUTPUT_LIMIT'\)/);
  assert.match(ledger, /CREATE TYPE "BattleCaseStatus" AS ENUM \('PASSED', 'NOT_RUN', 'WRONG_ANSWER', 'RUNTIME_ERROR', 'TIME_LIMIT', 'MEMORY_LIMIT', 'OUTPUT_LIMIT'\)/);
  for (const name of ['BattleSubmission', 'BattleSubmissionCase']) {
    assert.match(ledger, new RegExp('CREATE TABLE "' + name + '"'));
  }
  assert.match(ledger, /CREATE UNIQUE INDEX "BattleSubmission_matchId_userId_codeHash_key" ON "BattleSubmission"\("matchId", "userId", "codeHash"\)/);
  assert.match(ledger, /REFERENCES "Match"\("id"\) ON DELETE CASCADE/);
  assert.match(ledger, /REFERENCES "User"\("id"\) ON DELETE RESTRICT/);
  assert.doesNotMatch(ledger, /DROP TABLE|DROP TYPE|DROP INDEX|DELETE FROM|UPDATE "|ALTER TABLE "User"|ALTER TABLE "Match"|ALTER TABLE "Problem"/);
});

test('FriendBattle is one-to-one with Match and has unique inviteCode', () => {
  const m = model('FriendBattle');
  assert.match(m, /matchId\s+String\s+@unique/);
  assert.match(m, /inviteCode\s+String\s+@unique/);
  assert.match(m, /createdById\s+String/);
  assert.match(m, /expiresAt\s+DateTime/);
  assert.match(m, /createdAt\s+DateTime\s+@default\(now\(\)\)/);
  assert.match(model('User'), /createdFriendBattles\s+FriendBattle\[\]/);
  assert.match(model('Match'), /friendBattle\s+FriendBattle\?/);
  assert.match(additive, /CREATE UNIQUE INDEX "FriendBattle_matchId_key"/);
  assert.match(additive, /CREATE UNIQUE INDEX "FriendBattle_inviteCode_key"/);
});

test('additive migration has four tables, two enums and seven foreign keys', () => {
  assert.equal((additive.match(/CREATE TABLE /g)||[]).length, 4);
  assert.equal((additive.match(/CREATE TYPE /g)||[]).length, 2);
  assert.equal((additive.match(/FOREIGN KEY /g)||[]).length, 7);
  assert.equal((additive.match(/CREATE UNIQUE INDEX /g)||[]).length, 3);
  for (const name of ['Match','MatchPlayer','Rating','FriendBattle']) {
    assert.match(additive, new RegExp('CREATE TABLE "'+name+'"'));
  }
  assert.match(additive, /REFERENCES "Problem"\("id"\)/);
  assert.match(additive, /REFERENCES "User"\("id"\)/);
  assert.match(additive, /"verdict" "SubmissionStatus"/);
  assert.doesNotMatch(additive, /DROP TABLE|ALTER TABLE "User" ADD COLUMN|ALTER TABLE "Problem" ADD COLUMN/);
});

test('original migration stays learning-only; battle schema is a later migration', () => {
  for (const name of ['Match','MatchPlayer','Rating','FriendBattle']) {
    assert.doesNotMatch(init, new RegExp('CREATE TABLE "'+name+'"'));
  }
  assert.match(init, /CREATE TABLE "User"/);
  assert.match(init, /CREATE TABLE "Problem"/);
});

test('enum names match the proposed migration', () => {
  assert.match(schema, /enum MatchType \{\s+RANKED\s+FRIENDLY\s+\}/);
  assert.match(schema, /enum MatchStatus \{\s+PENDING\s+ACTIVE\s+COMPLETED\s+CANCELLED\s+EXPIRED\s+\}/);
  assert.match(additive, /CREATE TYPE "MatchType" AS ENUM \('RANKED', 'FRIENDLY'\)/);
  assert.match(additive, /CREATE TYPE "MatchStatus" AS ENUM \('PENDING', 'ACTIVE', 'COMPLETED', 'CANCELLED', 'EXPIRED'\)/);
});

test('GPT 3 status/type index added without changing the original Battle index', () => {
  const followUp = read('../prisma/migrations/20261103220000_match_status_type_index/migration.sql');
  assert.match(model('Match'), /@@index\(\[type, status\]\)/);
  assert.match(model('Match'), /@@index\(\[status, type\]\)/);
  assert.match(additive, /CREATE INDEX "Match_type_status_idx" ON "Match"\("type", "status"\)/);
  assert.match(followUp, /CREATE INDEX "Match_status_type_idx" ON "Match"\("status", "type"\)/);
  assert.doesNotMatch(followUp, /ALTER TABLE|DROP TABLE|DROP INDEX/);
});

test('approved battle lifecycle and rating rules are documented for GPT 3', () => {
  const contract = read('../../../docs/contracts.md');
  assert.match(contract, /PENDING ready lobby/);
  assert.match(contract, /only when both players are ready/);
  assert.match(contract, /Friendly invitation creation is PENDING with `lobbyDeadline: null`/);
  assert.match(contract, /K = 32/);
  assert.match(contract, /30-minute expiry/);
  assert.match(contract, /one transaction/);
});
