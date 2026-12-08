-- Disconnect settlement is deadline-based, not inactivity-based. Persist the
-- reconnect deadline so a sweep and a restarted server agree on it. Additive.
ALTER TABLE "MatchPlayer"
  ADD COLUMN "disconnectGraceAt" TIMESTAMP(3);

CREATE INDEX "MatchPlayer_disconnectGraceAt_idx"
  ON "MatchPlayer"("disconnectGraceAt");

-- Players already marked disconnected get the default 60-second window. The
-- server startup reset (which respects BATTLE_DISCONNECT_GRACE_SECONDS) moves
-- the deadline again for ACTIVE matches after a restart.
UPDATE "MatchPlayer"
SET "disconnectGraceAt" = NOW() + INTERVAL '60 seconds'
FROM "Match"
WHERE "MatchPlayer"."matchId" = "Match"."id"
  AND "Match"."status" = 'ACTIVE'
  AND "MatchPlayer"."disconnectedAt" IS NOT NULL;
