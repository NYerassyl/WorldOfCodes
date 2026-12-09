-- Additive Python course schema: exercises are hidden from challenges and
-- battles, quiz grades are stored per learner and topic, quiz rewards get a
-- dedicated ledger kind. No existing rows are rewritten.
ALTER TABLE "Problem" ADD COLUMN "isLessonExercise" BOOLEAN NOT NULL DEFAULT false;

ALTER TYPE "RewardKind" ADD VALUE 'QUIZ';

CREATE TABLE "QuizResult" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "bestScore" INTEGER NOT NULL DEFAULT 0,
    "passedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuizResult_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "QuizResult_userId_lessonId_key" ON "QuizResult"("userId", "lessonId");
CREATE INDEX "QuizResult_lessonId_idx" ON "QuizResult"("lessonId");

ALTER TABLE "QuizResult" ADD CONSTRAINT "QuizResult_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "QuizResult" ADD CONSTRAINT "QuizResult_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "Lesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;
