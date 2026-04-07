ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS post_id UUID REFERENCES posts(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS reel_id UUID REFERENCES posts(id) ON DELETE CASCADE;

ALTER TABLE messages
  ALTER COLUMN text DROP NOT NULL;

CREATE INDEX IF NOT EXISTS messages_post_id_idx
  ON messages (post_id)
  WHERE post_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS messages_reel_id_idx
  ON messages (reel_id)
  WHERE reel_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'messages_single_share_target'
  ) THEN
    ALTER TABLE messages
      ADD CONSTRAINT messages_single_share_target
      CHECK (((post_id IS NOT NULL)::int + (reel_id IS NOT NULL)::int) <= 1);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'messages_requires_text_or_share'
  ) THEN
    ALTER TABLE messages
      ADD CONSTRAINT messages_requires_text_or_share
      CHECK (
        NULLIF(BTRIM(COALESCE(text, '')), '') IS NOT NULL
        OR post_id IS NOT NULL
        OR reel_id IS NOT NULL
      );
  END IF;
END $$;
