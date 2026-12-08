-- Rating v2 on top of the ready-lobby match rules: provisional Elo, streaks,
-- abandons, end reasons and quarterly seasons. Additive only; prior migrations
-- stay immutable and existing rows keep working.
ALTER TABLE "Match"
  ADD COLUMN "endReason" TEXT;

ALTER TABLE "MatchPlayer"
  ADD COLUMN "matchesBefore" INTEGER,
  ADD COLUMN "streakBefore" INTEGER,
  ADD COLUMN "disconnectedAt" TIMESTAMP(3);

ALTER TABLE "Rating"
  ADD COLUMN "matchesPlayed" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "winStreak" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "bestStreak" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "abandons" INTEGER NOT NULL DEFAULT 0;

UPDATE "Rating" SET "matchesPlayed" = "wins" + "losses" + "draws";

CREATE TABLE "Season" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Season_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SeasonRating" (
  "seasonId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "points" INTEGER NOT NULL DEFAULT 1000,
  "matchesPlayed" INTEGER NOT NULL DEFAULT 0,
  "wins" INTEGER NOT NULL DEFAULT 0,
  "losses" INTEGER NOT NULL DEFAULT 0,
  "draws" INTEGER NOT NULL DEFAULT 0,
  "winStreak" INTEGER NOT NULL DEFAULT 0,
  "bestStreak" INTEGER NOT NULL DEFAULT 0,
  "abandons" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SeasonRating_pkey" PRIMARY KEY ("seasonId", "userId")
);

CREATE INDEX "Season_startsAt_endsAt_idx" ON "Season"("startsAt", "endsAt");
CREATE INDEX "SeasonRating_seasonId_points_idx" ON "SeasonRating"("seasonId", "points");
CREATE INDEX "SeasonRating_userId_idx" ON "SeasonRating"("userId");

ALTER TABLE "SeasonRating"
  ADD CONSTRAINT "SeasonRating_seasonId_fkey"
  FOREIGN KEY ("seasonId") REFERENCES "Season"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SeasonRating"
  ADD CONSTRAINT "SeasonRating_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
