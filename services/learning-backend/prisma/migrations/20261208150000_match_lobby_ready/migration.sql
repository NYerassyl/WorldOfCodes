-- Pre-match ready lobby: each player's Ready press and the lobby deadline.
-- Additive only; earlier migrations stay untouched.
ALTER TABLE "MatchPlayer" ADD COLUMN "readyAt" TIMESTAMP(3);
ALTER TABLE "Match" ADD COLUMN "lobbyDeadline" TIMESTAMP(3);
CREATE INDEX "Match_status_lobbyDeadline_idx" ON "Match"("status", "lobbyDeadline");
