-- Prevent delayed heartbeats from resurrecting a socket after disconnect.
-- A tombstone is retained until the ticket's absolute queue timeout.
ALTER TABLE "MatchQueuePresence"
  ADD COLUMN "disconnectedAt" TIMESTAMP(3);
