ALTER TABLE users
  ADD COLUMN IF NOT EXISTS is_verified BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS sounds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  audio_url TEXT NOT NULL,
  duration NUMERIC(10, 3) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE posts
  ADD COLUMN IF NOT EXISTS sound_id UUID REFERENCES sounds(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'reaction_type') THEN
    CREATE TYPE reaction_type AS ENUM ('like', 'love', 'haha', 'wow', 'fire');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS reactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id UUID REFERENCES posts(id) ON DELETE CASCADE,
  reel_id UUID REFERENCES posts(id) ON DELETE CASCADE,
  type reaction_type NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT reactions_exactly_one_target CHECK (
    ((post_id IS NOT NULL)::int + (reel_id IS NOT NULL)::int) = 1
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS reactions_unique_post_user
  ON reactions (user_id, post_id)
  WHERE post_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS reactions_unique_reel_user
  ON reactions (user_id, reel_id)
  WHERE reel_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS reactions_post_lookup_idx
  ON reactions (post_id, type)
  WHERE post_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS reactions_reel_lookup_idx
  ON reactions (reel_id, type)
  WHERE reel_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS posts_sound_id_idx
  ON posts (sound_id)
  WHERE sound_id IS NOT NULL;

INSERT INTO reactions (user_id, post_id, reel_id, type, created_at)
SELECT
  l.user_id,
  CASE
    WHEN EXISTS (
      SELECT 1
      FROM post_media pm
      WHERE pm.post_id = l.post_id AND pm.type = 'video'
    )
      THEN NULL
    ELSE l.post_id
  END AS post_id,
  CASE
    WHEN EXISTS (
      SELECT 1
      FROM post_media pm
      WHERE pm.post_id = l.post_id AND pm.type = 'video'
    )
      THEN l.post_id
    ELSE NULL
  END AS reel_id,
  'like'::reaction_type,
  l.created_at
FROM likes l
ON CONFLICT DO NOTHING;
