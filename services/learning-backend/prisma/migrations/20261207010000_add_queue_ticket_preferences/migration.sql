-- Matchmaking preferences (GPT 1): pair players by language, difficulty and topic.
-- NULL difficulty/topicSlug means "any"; language defaults to the only judgable track.
-- Depends on 20261207000000_add_queue_ticket and the "Difficulty" enum from init.
ALTER TABLE "QueueTicket" ADD COLUMN "language" TEXT NOT NULL DEFAULT 'python';
ALTER TABLE "QueueTicket" ADD COLUMN "difficulty" "Difficulty";
ALTER TABLE "QueueTicket" ADD COLUMN "topicSlug" TEXT;

CREATE INDEX "QueueTicket_language_difficulty_topicSlug_idx"
  ON "QueueTicket"("language", "difficulty", "topicSlug");
