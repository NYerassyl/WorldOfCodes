-- Match rules: count judged attempts per player so the advertised
-- submission limit is enforced by the server.
ALTER TABLE "MatchPlayer" ADD COLUMN "submissionsUsed" INTEGER NOT NULL DEFAULT 0;
