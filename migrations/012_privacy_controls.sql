ALTER TABLE users
ADD COLUMN IF NOT EXISTS is_private BOOLEAN DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS user_blocks (
  id BIGSERIAL PRIMARY KEY,
  blocker_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT user_blocks_unique UNIQUE (blocker_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS user_restrictions (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restricted_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT user_restrictions_unique UNIQUE (user_id, restricted_user_id)
);

ALTER TABLE messages
ADD COLUMN IF NOT EXISTS is_request BOOLEAN DEFAULT FALSE;
