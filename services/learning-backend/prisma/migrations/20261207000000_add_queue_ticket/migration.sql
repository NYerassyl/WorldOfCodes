-- Persistent ranked matchmaking queue (GPT 1). Replaces the in-process Map so
-- waiting tickets survive restarts and can be scanned with rating-aware locking.
-- Depends on 20261103000000_init ("User") and 20261103170000_add_battle_models.
CREATE TABLE "QueueTicket" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "rating" INTEGER NOT NULL,
  "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "QueueTicket_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "QueueTicket_userId_key" ON "QueueTicket"("userId");
CREATE INDEX "QueueTicket_rating_idx" ON "QueueTicket"("rating");
CREATE INDEX "QueueTicket_joinedAt_idx" ON "QueueTicket"("joinedAt");

ALTER TABLE "QueueTicket"
  ADD CONSTRAINT "QueueTicket_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
