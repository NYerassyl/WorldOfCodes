-- Durable PostgreSQL-backed matchmaking queue and cross-mode reservations.
-- Additive only: existing users, matches, invitations and ratings are preserved.

CREATE TABLE "MatchQueueTicket" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "rating" INTEGER NOT NULL,
  "language" TEXT NOT NULL,
  "topicSlug" TEXT,
  "difficulty" "Difficulty",
  "region" TEXT NOT NULL,
  "pingMs" INTEGER,
  "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "presenceUntil" TIMESTAMP(3) NOT NULL,
  "disconnectAt" TIMESTAMP(3),
  CONSTRAINT "MatchQueueTicket_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MatchQueueTicket_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "MatchQueueTicket_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AuthSession"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "MatchQueueTicket_pingMs_check" CHECK ("pingMs" IS NULL OR "pingMs" >= 0)
);

CREATE UNIQUE INDEX "MatchQueueTicket_userId_key" ON "MatchQueueTicket"("userId");
CREATE INDEX "MatchQueueTicket_expiresAt_idx" ON "MatchQueueTicket"("expiresAt");
CREATE INDEX "MatchQueueTicket_presenceUntil_idx" ON "MatchQueueTicket"("presenceUntil");
CREATE INDEX "MatchQueueTicket_sessionId_idx" ON "MatchQueueTicket"("sessionId");
CREATE INDEX "MatchQueueTicket_filters_idx" ON "MatchQueueTicket"("language","region","topicSlug","difficulty","rating","joinedAt");

CREATE TABLE "MatchReservation" (
  "userId" TEXT NOT NULL,
  "matchId" TEXT NOT NULL,
  "kind" "MatchType" NOT NULL,
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MatchReservation_pkey" PRIMARY KEY ("userId"),
  CONSTRAINT "MatchReservation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "MatchReservation_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "MatchReservation_matchId_idx" ON "MatchReservation"("matchId");
CREATE INDEX "MatchReservation_expiresAt_idx" ON "MatchReservation"("expiresAt");

-- Backfill existing active matches and pending friendly invitations.
-- If a user already appears in more than one live match, stop explicitly instead
-- of silently choosing one and corrupting active battle state.
DO $$
BEGIN
  IF EXISTS (
    SELECT "userId"
    FROM "MatchPlayer" mp JOIN "Match" m ON m."id" = mp."matchId"
    WHERE m."status" IN ('ACTIVE','PENDING')
    GROUP BY "userId"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot install matchmaking reservations: duplicate live match membership exists; audit MatchPlayer rows first';
  END IF;
END $$;

INSERT INTO "MatchReservation" ("userId","matchId","kind","expiresAt","createdAt")
SELECT mp."userId", m."id", m."type",
       CASE WHEN m."status" = 'PENDING' THEN fb."expiresAt" ELSE NULL END,
       CURRENT_TIMESTAMP
FROM "MatchPlayer" mp
JOIN "Match" m ON m."id" = mp."matchId"
LEFT JOIN "FriendBattle" fb ON fb."matchId" = m."id"
WHERE m."status" IN ('ACTIVE','PENDING')
ON CONFLICT ("userId") DO NOTHING;

-- Track each live socket/tab separately so one tab disconnecting cannot
-- evict another active tab for the same authenticated session.
CREATE TABLE "MatchQueuePresence" (
  "connectionId" TEXT NOT NULL,
  "ticketId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MatchQueuePresence_pkey" PRIMARY KEY ("connectionId"),
  CONSTRAINT "MatchQueuePresence_ticketId_fkey" FOREIGN KEY ("ticketId")
    REFERENCES "MatchQueueTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "MatchQueuePresence_ticketId_expiresAt_idx" ON "MatchQueuePresence"("ticketId","expiresAt");
CREATE INDEX "MatchQueuePresence_sessionId_expiresAt_idx" ON "MatchQueuePresence"("sessionId","expiresAt");


ALTER TABLE "MatchQueuePresence"
  ADD CONSTRAINT "MatchQueuePresence_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "AuthSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
