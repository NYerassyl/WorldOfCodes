-- AFK is decided by inactivity, not by a socket lifetime. Persist the last
-- evidence that each player was present; state reads, heartbeats, Ready,
-- socket connections and submissions update it. Additive only.
ALTER TABLE "MatchPlayer"
  ADD COLUMN "lastActiveAt" TIMESTAMP(3);

-- An ACTIVE match may already exist when this migration is deployed. Grant
-- those players a fresh activity window instead of treating their old NULL
-- timestamp as a past deadline; the next state read updates it again.
UPDATE "MatchPlayer"
SET "lastActiveAt" = NOW()
FROM "Match"
WHERE "MatchPlayer"."matchId" = "Match"."id"
  AND "Match"."status" = 'ACTIVE';
