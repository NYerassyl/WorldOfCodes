-- Duel submission ledger: one row per judged attempt plus its per-case status,
-- and the exact battle verdict (MEMORY_LIMIT/OUTPUT_LIMIT are not normalized).
-- Additive only; existing tables are untouched.
CREATE TYPE "BattleVerdict" AS ENUM ('ACCEPTED', 'WRONG_ANSWER', 'RUNTIME_ERROR', 'TIME_LIMIT', 'MEMORY_LIMIT', 'OUTPUT_LIMIT');

CREATE TYPE "BattleCaseStatus" AS ENUM ('PASSED', 'NOT_RUN', 'WRONG_ANSWER', 'RUNTIME_ERROR', 'TIME_LIMIT', 'MEMORY_LIMIT', 'OUTPUT_LIMIT');

CREATE TABLE "BattleSubmission" (
  "id" TEXT NOT NULL,
  "matchId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "language" TEXT NOT NULL,
  "sourceCode" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "verdict" "BattleVerdict",
  "runtimeMs" INTEGER,
  "memoryBytes" INTEGER,
  "passedCases" INTEGER,
  "totalCases" INTEGER,
  "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "judgedAt" TIMESTAMP(3),
  CONSTRAINT "BattleSubmission_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BattleSubmissionCase" (
  "id" TEXT NOT NULL,
  "submissionId" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "status" "BattleCaseStatus" NOT NULL,
  "timeMs" INTEGER,
  CONSTRAINT "BattleSubmissionCase_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BattleSubmission_matchId_userId_codeHash_key" ON "BattleSubmission"("matchId", "userId", "codeHash");
CREATE INDEX "BattleSubmission_matchId_userId_submittedAt_idx" ON "BattleSubmission"("matchId", "userId", "submittedAt");
CREATE INDEX "BattleSubmission_userId_submittedAt_idx" ON "BattleSubmission"("userId", "submittedAt");
CREATE UNIQUE INDEX "BattleSubmissionCase_submissionId_position_key" ON "BattleSubmissionCase"("submissionId", "position");

ALTER TABLE "BattleSubmission"
  ADD CONSTRAINT "BattleSubmission_matchId_fkey"
  FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BattleSubmission"
  ADD CONSTRAINT "BattleSubmission_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "BattleSubmissionCase"
  ADD CONSTRAINT "BattleSubmissionCase_submissionId_fkey"
  FOREIGN KEY ("submissionId") REFERENCES "BattleSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;
