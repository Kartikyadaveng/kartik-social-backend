const { Pool } = require("pg");
const { v4: uuidv4 } = require("uuid");

const AI_BOT_ALIAS_ID = "ai-bot";
const AI_BOT_DB_ID = "11111111-1111-4111-8111-111111111111";
const AI_BOT_USERNAME = "ai-bot";
const AI_BOT_EMAIL = "ai-bot@spark-app.local";
const AI_BOT_NAME = "AI Assistant";
const AI_BOT_AVATAR = createPlaceholderImage("AI", 210, 265);

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required");
}

const useSsl = process.env.PGSSL === "false"
  ? false
  : { rejectUnauthorized: false };

const pool = new Pool({
  connectionString: databaseUrl,
  ssl: useSsl,
});

async function ensureDatabaseConnection(client = pool) {
  await client.query("SELECT 1");
}

function createPlaceholderImage(label, hueA, hueB) {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1080">
      <defs>
        <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="hsl(${hueA}, 80%, 58%)" />
          <stop offset="100%" stop-color="hsl(${hueB}, 80%, 48%)" />
        </linearGradient>
      </defs>
      <rect width="1080" height="1080" fill="url(#g)" />
      <circle cx="220" cy="240" r="120" fill="rgba(255,255,255,0.15)" />
      <circle cx="860" cy="820" r="160" fill="rgba(255,255,255,0.08)" />
      <text x="84" y="930" fill="white" font-family="Arial, sans-serif" font-size="84" font-weight="700">${label}</text>
    </svg>
  `.trim();

  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function isAiBotId(id) {
  return String(id || "").trim() === AI_BOT_ALIAS_ID || String(id || "").trim() === AI_BOT_DB_ID;
}

function createAiBotUser() {
  return {
    _id: AI_BOT_ALIAS_ID,
    username: AI_BOT_USERNAME,
    displayName: AI_BOT_NAME,
    email: AI_BOT_EMAIL,
    avatar: AI_BOT_AVATAR,
    bio: "Friendly AI assistant inside the app.",
    isVerified: false,
    followers: [],
    following: [],
    isOnline: true,
    lastSeen: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };
}

function toDatabaseUserId(id) {
  return isAiBotId(id) ? AI_BOT_DB_ID : id;
}

function rowToUser(row) {
  if (!row) return null;
  if (isAiBotId(row.id)) {
    return {
      ...createAiBotUser(),
      lastSeen: row.last_seen || new Date().toISOString(),
      createdAt: row.created_at || new Date().toISOString(),
    };
  }
  return {
    _id: row.id,
    username: row.username,
    displayName: row.display_name,
    email: row.email,
    isVerified: Boolean(row.is_verified),
    avatar: row.avatar || "",
    bio: row.bio || "",
    followers: row.followers || [],
    following: row.following || [],
    isOnline: row.is_online,
    isPrivate: Boolean(row.is_private),
    isBlockedByMe: Boolean(row.is_blocked_by_viewer),
    isRestrictedByMe: Boolean(row.is_restricted_by_viewer),
    hasRestrictedMe: Boolean(row.has_restricted_viewer),
    lastSeen: row.last_seen,
    createdAt: row.created_at,
  };
}

function buildSharedContentPreview(row, author) {
  if (!row || !author) return null;

  return {
    _id: row.id,
    author,
    caption: row.caption || "",
    media: row.media || [],
    createdAt: row.created_at,
    kind: row.is_video ? "reel" : "post",
  };
}

function rowToPrivateUser(row) {
  if (!row) return null;
  return { ...rowToUser(row), password: row.password };
}

async function fetchUserById(id, client = pool) {
  const normalizedId = toDatabaseUserId(id);
  const { rows } = await client.query(
    `
      SELECT
        u.*,
        COALESCE((SELECT array_agg(f.follower_id ORDER BY f.follower_id) FROM follows f WHERE f.following_id = u.id), '{}') AS followers,
        COALESCE((SELECT array_agg(f.following_id ORDER BY f.following_id) FROM follows f WHERE f.follower_id = u.id), '{}') AS following
      FROM users u
      WHERE u.id = $1
    `,
    [normalizedId]
  );
  return rowToPrivateUser(rows[0]);
}

async function fetchPublicUserById(id, client = pool) {
  const user = await fetchUserById(id, client);
  if (!user) return null;
  const { password, ...publicUser } = user;
  return publicUser;
}

async function fetchUsersByIds(ids, client = pool) {
  return Promise.all(ids.map((id) => fetchPublicUserById(id, client)));
}

async function findUserByEmail(email, client = pool) {
  const { rows } = await client.query(
    `
      SELECT
        u.*,
        COALESCE((SELECT array_agg(f.follower_id ORDER BY f.follower_id) FROM follows f WHERE f.following_id = u.id), '{}') AS followers,
        COALESCE((SELECT array_agg(f.following_id ORDER BY f.following_id) FROM follows f WHERE f.follower_id = u.id), '{}') AS following
      FROM users u
      WHERE LOWER(u.email) = LOWER($1)
    `,
    [email]
  );
  return rowToPrivateUser(rows[0]);
}

async function userExists(username, email, client = pool) {
  const { rows } = await client.query(
    `SELECT 1 FROM users WHERE LOWER(username) = LOWER($1) OR LOWER(email) = LOWER($2) LIMIT 1`,
    [username, email]
  );
  return rows.length > 0;
}

async function createUserRecord({ username, email, password, displayName, bio, avatar, isOnline }, client = pool) {
  const id = uuidv4();
  await client.query(
    `
      INSERT INTO users (id, username, email, password, display_name, bio, avatar, is_online, last_seen, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
    `,
    [id, username, email, password, displayName, bio, avatar, isOnline]
  );
  return fetchPublicUserById(id, client);
}

async function ensureAiBotUser(client = pool) {
  await client.query(
    `
      INSERT INTO users (id, username, email, password, display_name, bio, avatar, is_online, last_seen, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, NOW(), NOW())
      ON CONFLICT (id) DO UPDATE
      SET
        username = EXCLUDED.username,
        email = EXCLUDED.email,
        display_name = EXCLUDED.display_name,
        bio = EXCLUDED.bio,
        avatar = EXCLUDED.avatar,
        is_online = TRUE,
        last_seen = NOW()
    `,
    [AI_BOT_DB_ID, AI_BOT_USERNAME, AI_BOT_EMAIL, "__ai_bot__", AI_BOT_NAME, "Friendly AI assistant inside the app.", AI_BOT_AVATAR]
  );

  return fetchPublicUserById(AI_BOT_ALIAS_ID, client);
}

async function markUserOnline(userId, client = pool) {
  await client.query(`UPDATE users SET is_online = TRUE, last_seen = NOW() WHERE id = $1`, [userId]);
}

async function markUserOffline(userId, client = pool) {
  await client.query(`UPDATE users SET is_online = FALSE, last_seen = NOW() WHERE id = $1`, [userId]);
}

async function updateUserProfile(userId, { username, displayName, bio, avatar, isPrivate }, client = pool) {
  const normalizedUsername =
    typeof username === "string" && username.trim()
      ? username.trim().toLowerCase()
      : null;

  if (normalizedUsername) {
    const existing = await client.query(
      `SELECT 1 FROM users WHERE LOWER(username) = LOWER($1) AND id <> $2 LIMIT 1`,
      [normalizedUsername, userId]
    );

    if (existing.rowCount > 0) {
      const error = new Error("Username is already taken");
      error.statusCode = 400;
      throw error;
    }
  }

  await client.query(
    `
      UPDATE users
      SET
        username = COALESCE($2, username),
        display_name = COALESCE($3, display_name),
        bio = COALESCE($4, bio),
        avatar = COALESCE($5, avatar),
        is_private = COALESCE($6, is_private)
      WHERE id = $1
    `,
    [
      userId,
      normalizedUsername,
      typeof displayName === "string" && displayName.trim() ? displayName.trim() : null,
      typeof bio === "string" ? bio.trim() : null,
      typeof avatar === "string" && avatar.trim() ? avatar.trim() : null,
      typeof isPrivate === "boolean" ? isPrivate : null,
    ]
  );
  return fetchPublicUserById(userId, client);
}

async function updateUserPassword(userId, passwordHash, client = pool) {
  await client.query(`UPDATE users SET password = $2 WHERE id = $1`, [userId, passwordHash]);
}

async function getUserProfileSummary(userId, viewerId = null, client = pool) {
  const user = await fetchPublicUserById(userId, client);
  if (!user) {
    return null;
  }

  const normalizedViewerId = viewerId ? toDatabaseUserId(viewerId) : null;
  const relationshipRows = normalizedViewerId
    ? (await client.query(
      `
        SELECT
          EXISTS (
            SELECT 1
            FROM user_blocks ub
            WHERE ub.blocker_id = $2
              AND ub.blocked_id = $1
          ) AS is_blocked_by_viewer,
          EXISTS (
            SELECT 1
            FROM user_restrictions ur
            WHERE ur.user_id = $2
              AND ur.restricted_user_id = $1
          ) AS is_restricted_by_viewer,
          EXISTS (
            SELECT 1
            FROM user_restrictions ur
            WHERE ur.user_id = $1
              AND ur.restricted_user_id = $2
          ) AS has_restricted_viewer
      `,
      [toDatabaseUserId(userId), normalizedViewerId]
    )).rows
    : [{}];

  const { rows } = await client.query(
    `
      SELECT
        (SELECT COUNT(*)::int FROM posts WHERE author_id = $1) AS posts_count,
        (SELECT COUNT(*)::int FROM follows WHERE following_id = $1) AS followers_count,
        (SELECT COUNT(*)::int FROM follows WHERE follower_id = $1) AS following_count
    `,
    [toDatabaseUserId(userId)]
  );

  return {
    ...user,
    isBlockedByMe: Boolean(relationshipRows[0]?.is_blocked_by_viewer),
    isRestrictedByMe: Boolean(relationshipRows[0]?.is_restricted_by_viewer),
    hasRestrictedMe: Boolean(relationshipRows[0]?.has_restricted_viewer),
    stats: {
      posts: rows[0]?.posts_count || 0,
      followers: rows[0]?.followers_count || 0,
      following: rows[0]?.following_count || 0,
    },
  };
}

async function deleteUserAccount(userId, client = pool) {
  const { rowCount } = await client.query(`DELETE FROM users WHERE id = $1`, [userId]);
  return rowCount > 0;
}

async function getStories(userId, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const { rows } = await client.query(
    `
      SELECT s.user_id AS id
      FROM stories s
      WHERE s.expires_at > NOW()
        AND s.user_id <> $1
      GROUP BY s.user_id
      ORDER BY MAX(s.created_at) DESC
      LIMIT 8
    `,
    [normalizedUserId]
  );
  return fetchUsersByIds(rows.map((row) => row.id), client);
}

function rowToNotification(row, sender = null) {
  if (!row) return null;

  return {
    id: String(row.id),
    userId: row.user_id,
    senderId: row.sender_id,
    sender: sender || null,
    type: row.type,
    postId: row.post_id || null,
    reelId: row.reel_id || null,
    createdAt: row.created_at,
    isRead: Boolean(row.is_read),
  };
}

function rowToStory(row) {
  if (!row) return null;

  return {
    _id: row.id,
    userId: row.user_id,
    mediaUrl: row.media_url,
    mediaType: row.media_type,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    hasViewed: row.has_viewed === null || row.has_viewed === undefined
      ? undefined
      : Boolean(row.has_viewed),
  };
}

async function cleanupExpiredStories(client = pool) {
  const { rowCount } = await client.query(`DELETE FROM stories WHERE expires_at <= NOW()`);
  return rowCount || 0;
}

async function getUserStories(userId, viewerId = null, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const normalizedViewerId = viewerId ? toDatabaseUserId(viewerId) : null;
  const user = await fetchPublicUserById(normalizedUserId, client);

  if (!user) {
    return null;
  }

  const { rows } = await client.query(
    `
      SELECT
        s.id,
        s.user_id,
        s.media_url,
        s.media_type,
        s.created_at,
        s.expires_at,
        CASE
          WHEN $2::uuid IS NULL THEN NULL
          ELSE EXISTS (
            SELECT 1
            FROM story_views sv
            WHERE sv.story_id = s.id
              AND sv.viewer_id = $2
          )
        END AS has_viewed
      FROM stories s
      WHERE s.user_id = $1
        AND s.expires_at > NOW()
      ORDER BY s.created_at ASC
    `,
    [normalizedUserId, normalizedViewerId]
  );

  if (rows.length === 0) {
    return null;
  }

  const stories = rows.map(rowToStory);
  const hasUnseen = stories.some((story) => !story.hasViewed);

  return {
    user,
    stories,
    hasUnseen,
  };
}

async function getActiveStories(viewerId, client = pool) {
  const normalizedViewerId = toDatabaseUserId(viewerId);

  const { rows } = await client.query(
    `
      SELECT s.user_id
      FROM stories s
      WHERE s.expires_at > NOW()
      GROUP BY s.user_id
      ORDER BY
        CASE WHEN s.user_id = $1 THEN 0 ELSE 1 END,
        MAX(s.created_at) DESC
    `,
    [normalizedViewerId]
  );

  const groups = await Promise.all(
    rows.map((row) => getUserStories(row.user_id, normalizedViewerId, client))
  );

  return groups.filter(Boolean);
}

async function createStory(userId, mediaUrl, mediaType, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const { rows } = await client.query(
    `
      INSERT INTO stories (user_id, media_url, media_type, created_at, expires_at)
      VALUES ($1, $2, $3, NOW(), NOW() + INTERVAL '24 hours')
      RETURNING id, user_id, media_url, media_type, created_at, expires_at
    `,
    [normalizedUserId, mediaUrl, mediaType]
  );

  return rowToStory(rows[0]);
}

async function deleteStory(storyId, userId, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const { rowCount } = await client.query(
    `
      DELETE FROM stories
      WHERE id = $1
        AND user_id = $2
    `,
    [storyId, normalizedUserId]
  );

  return rowCount > 0;
}

async function addStoryView(storyId, viewerId, client = pool) {
  const normalizedViewerId = toDatabaseUserId(viewerId);
  await client.query(
    `
      INSERT INTO story_views (story_id, viewer_id, viewed_at)
      SELECT s.id, $2, NOW()
      FROM stories s
      WHERE s.id = $1
        AND s.expires_at > NOW()
      ON CONFLICT (story_id, viewer_id)
      DO UPDATE SET viewed_at = EXCLUDED.viewed_at
    `,
    [storyId, normalizedViewerId]
  );
}

async function getStoryViewers(storyId, requesterId = null, client = pool) {
  const normalizedRequesterId = requesterId ? toDatabaseUserId(requesterId) : null;
  if (normalizedRequesterId) {
    const ownStory = await client.query(`SELECT 1 FROM stories WHERE id = $1 AND user_id = $2`, [storyId, normalizedRequesterId]);
    if (ownStory.rowCount === 0) {
      const error = new Error("Not authorized to view story viewers");
      error.statusCode = 403;
      throw error;
    }
  }

  const { rows } = await client.query(
    `
      SELECT
        u.id,
        u.username,
        u.display_name,
        u.avatar,
        sv.viewed_at
      FROM story_views sv
      JOIN users u ON u.id = sv.viewer_id
      WHERE sv.story_id = $1
      ORDER BY sv.viewed_at DESC
    `,
    [storyId]
  );

  return rows.map((row) => ({
    _id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatar: row.avatar || "",
    viewedAt: row.viewed_at,
  }));
}

async function getOnlineUsers(userId, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const { rows } = await client.query(
    `
      SELECT u.id
      FROM users u
      WHERE u.id <> $1
        AND u.is_online = TRUE
        AND NOT EXISTS (
          SELECT 1
          FROM user_blocks ub
          WHERE (ub.blocker_id = u.id AND ub.blocked_id = $1)
             OR (ub.blocker_id = $1 AND ub.blocked_id = u.id)
        )
      ORDER BY u.username ASC
    `,
    [normalizedUserId]
  );
  return fetchUsersByIds(rows.map((row) => row.id), client);
}

async function searchUsers(queryText, viewerId = null, client = pool) {
  const normalizedViewerId = viewerId ? toDatabaseUserId(viewerId) : null;
  const { rows } = await client.query(
    `
      SELECT u.id
      FROM users u
      WHERE (LOWER(u.username) LIKE $1 OR LOWER(u.display_name) LIKE $1 OR LOWER(COALESCE(u.bio, '')) LIKE $1)
        AND (
          $2::uuid IS NULL
          OR NOT EXISTS (
            SELECT 1
            FROM user_blocks ub
            WHERE (ub.blocker_id = u.id AND ub.blocked_id = $2::uuid)
               OR (ub.blocker_id = $2::uuid AND ub.blocked_id = u.id)
          )
        )
      ORDER BY u.username ASC
    `,
    [`%${queryText.toLowerCase()}%`, normalizedViewerId]
  );
  const users = await fetchUsersByIds(rows.map((row) => row.id), client);
  const normalizedQuery = queryText.toLowerCase();
  if (
    AI_BOT_NAME.toLowerCase().includes(normalizedQuery)
    || AI_BOT_USERNAME.includes(normalizedQuery)
    || "assistant ai bot".includes(normalizedQuery)
  ) {
    users.unshift(createAiBotUser());
  }

  return users.filter((user, index, all) => all.findIndex((candidate) => candidate?._id === user?._id) === index);
}

async function toggleFollow(userId, targetId, client = pool) {
  const existing = await client.query(`SELECT 1 FROM follows WHERE follower_id = $1 AND following_id = $2`, [userId, targetId]);
  let isFollowing = false;
  if (existing.rowCount > 0) {
    await client.query(`DELETE FROM follows WHERE follower_id = $1 AND following_id = $2`, [userId, targetId]);
  } else {
    await client.query(`INSERT INTO follows (follower_id, following_id) VALUES ($1, $2)`, [userId, targetId]);
    isFollowing = true;
    await createNotification({
      userId: targetId,
      senderId: userId,
      type: "follow",
    }, client);
  }
  return {
    profile: await fetchPublicUserById(targetId, client),
    isFollowing,
  };
}

async function isBlocked(blockerId, blockedId, client = pool) {
  const normalizedBlockerId = toDatabaseUserId(blockerId);
  const normalizedBlockedId = toDatabaseUserId(blockedId);
  const { rowCount } = await client.query(
    `SELECT 1 FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2 LIMIT 1`,
    [normalizedBlockerId, normalizedBlockedId]
  );
  return rowCount > 0;
}

async function isBlockedBetween(userA, userB, client = pool) {
  return (await isBlocked(userA, userB, client)) || (await isBlocked(userB, userA, client));
}

async function blockUser(blockerId, blockedId, client = pool) {
  const normalizedBlockerId = toDatabaseUserId(blockerId);
  const normalizedBlockedId = toDatabaseUserId(blockedId);
  await client.query(
    `
      INSERT INTO user_blocks (blocker_id, blocked_id, created_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT (blocker_id, blocked_id) DO NOTHING
    `,
    [normalizedBlockerId, normalizedBlockedId]
  );
  await client.query(`DELETE FROM follows WHERE (follower_id = $1 AND following_id = $2) OR (follower_id = $2 AND following_id = $1)`, [
    normalizedBlockerId,
    normalizedBlockedId,
  ]);
  return true;
}

async function unblockUser(blockerId, blockedId, client = pool) {
  const normalizedBlockerId = toDatabaseUserId(blockerId);
  const normalizedBlockedId = toDatabaseUserId(blockedId);
  await client.query(`DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2`, [normalizedBlockerId, normalizedBlockedId]);
  return true;
}

async function getBlockedUsers(userId, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const { rows } = await client.query(
    `
      SELECT u.*
      FROM user_blocks ub
      INNER JOIN users u ON u.id = ub.blocked_id
      WHERE ub.blocker_id = $1
      ORDER BY ub.created_at DESC
    `,
    [normalizedUserId]
  );
  return rows.map((row) => rowToPublicUser(row));
}

async function restrictUser(userId, restrictedUserId, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const normalizedRestrictedUserId = toDatabaseUserId(restrictedUserId);
  await client.query(
    `
      INSERT INTO user_restrictions (user_id, restricted_user_id, created_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT (user_id, restricted_user_id) DO NOTHING
    `,
    [normalizedUserId, normalizedRestrictedUserId]
  );
  return true;
}

async function unrestrictUser(userId, restrictedUserId, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const normalizedRestrictedUserId = toDatabaseUserId(restrictedUserId);
  await client.query(`DELETE FROM user_restrictions WHERE user_id = $1 AND restricted_user_id = $2`, [normalizedUserId, normalizedRestrictedUserId]);
  return true;
}

async function isRestrictedBy(ownerId, targetUserId, client = pool) {
  const normalizedOwnerId = toDatabaseUserId(ownerId);
  const normalizedTargetUserId = toDatabaseUserId(targetUserId);
  const { rowCount } = await client.query(
    `SELECT 1 FROM user_restrictions WHERE user_id = $1 AND restricted_user_id = $2 LIMIT 1`,
    [normalizedOwnerId, normalizedTargetUserId]
  );
  return rowCount > 0;
}

async function canViewPrivateProfile(ownerId, viewerId, client = pool) {
  const normalizedOwnerId = toDatabaseUserId(ownerId);
  const normalizedViewerId = viewerId ? toDatabaseUserId(viewerId) : null;
  if (!normalizedOwnerId) return false;
  if (!normalizedViewerId || normalizedOwnerId === normalizedViewerId) return true;
  const owner = await fetchPublicUserById(normalizedOwnerId, client);
  if (!owner) return false;
  if (!owner.isPrivate) return true;
  const { rowCount } = await client.query(
    `SELECT 1 FROM follows WHERE follower_id = $1 AND following_id = $2 LIMIT 1`,
    [normalizedViewerId, normalizedOwnerId]
  );
  return rowCount > 0;
}

function buildViewerVisibilityClause(authorColumn, viewerParamIndex) {
  return `
    NOT EXISTS (
      SELECT 1
      FROM user_blocks ub
      WHERE (ub.blocker_id = ${authorColumn} AND ub.blocked_id = $${viewerParamIndex}::uuid)
         OR (ub.blocker_id = $${viewerParamIndex}::uuid AND ub.blocked_id = ${authorColumn})
    )
    AND (
      ${authorColumn} = $${viewerParamIndex}::uuid
      OR EXISTS (
        SELECT 1
        FROM users owner
        WHERE owner.id = ${authorColumn}
          AND COALESCE(owner.is_private, FALSE) = FALSE
      )
      OR EXISTS (
        SELECT 1
        FROM follows f
        WHERE f.following_id = ${authorColumn}
          AND f.follower_id = $${viewerParamIndex}::uuid
      )
    )
  `;
}

async function fetchCommentsForPost(postId, viewerId = null, client = pool) {
  const normalizedViewerId = viewerId ? toDatabaseUserId(viewerId) : null;
  const { rows } = await client.query(
    `
      SELECT
        c.id,
        c.text,
        c.created_at,
        u.id AS author_id,
        u.username,
        u.display_name,
        u.email,
        u.avatar,
        u.bio,
        u.is_verified,
        u.is_online,
        u.last_seen,
        u.created_at AS user_created_at,
        p.author_id AS post_owner_id,
        EXISTS (
          SELECT 1
          FROM user_restrictions ur
          WHERE ur.user_id = p.author_id
            AND ur.restricted_user_id = c.author_id
        ) AS is_restricted_comment,
        COALESCE((SELECT array_agg(f.follower_id ORDER BY f.follower_id) FROM follows f WHERE f.following_id = u.id), '{}') AS followers,
        COALESCE((SELECT array_agg(f.following_id ORDER BY f.following_id) FROM follows f WHERE f.follower_id = u.id), '{}') AS following
      FROM comments c
      JOIN users u ON u.id = c.author_id
      JOIN posts p ON p.id = c.post_id
      WHERE c.post_id = $1
      ORDER BY c.created_at ASC
    `,
    [postId]
  );

  return rows
    .filter((row) => {
      if (!row.is_restricted_comment) return true;
      if (!normalizedViewerId) return false;
      return normalizedViewerId === row.post_owner_id || normalizedViewerId === row.author_id;
    })
    .map((row) => ({
    _id: row.id,
    text: row.text,
    createdAt: row.created_at,
    author: rowToUser({
      id: row.author_id,
      username: row.username,
      display_name: row.display_name,
      email: row.email,
      avatar: row.avatar,
      bio: row.bio,
      is_verified: row.is_verified,
      followers: row.followers,
      following: row.following,
      is_online: row.is_online,
      last_seen: row.last_seen,
      created_at: row.user_created_at,
    }),
    }));
}

const REACTION_TYPES = ["like", "love", "haha", "wow", "fire"];

function createEmptyReactionCounts() {
  return {
    like: 0,
    love: 0,
    haha: 0,
    wow: 0,
    fire: 0,
  };
}

function buildReactionSummary(counts, viewerReaction = null) {
  const normalizedCounts = {
    ...createEmptyReactionCounts(),
    ...(counts || {}),
  };

  return {
    counts: normalizedCounts,
    total: Object.values(normalizedCounts).reduce((sum, value) => sum + Number(value || 0), 0),
    viewerReaction: viewerReaction || null,
  };
}

async function fetchSoundsByIds(soundIds, client = pool) {
  const uniqueIds = Array.from(new Set(soundIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return new Map();
  }

  const { rows } = await client.query(
    `
      SELECT id, title, audio_url, duration, created_at
      FROM sounds
      WHERE id = ANY($1::uuid[])
      ORDER BY created_at DESC
    `,
    [uniqueIds]
  );

  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        title: row.title,
        audioUrl: row.audio_url,
        duration: Number(row.duration || 0),
        createdAt: row.created_at,
      },
    ])
  );
}

async function getReactionSummaryMap(contentIds, viewerId = null, client = pool) {
  const uniqueIds = Array.from(new Set((contentIds || []).filter(Boolean)));
  const summaryMap = new Map();

  uniqueIds.forEach((contentId) => {
    summaryMap.set(contentId, buildReactionSummary());
  });

  if (uniqueIds.length === 0) {
    return summaryMap;
  }

  const { rows } = await client.query(
    `
      SELECT
        COALESCE(post_id, reel_id) AS content_id,
        type,
        COUNT(*)::int AS count
      FROM reactions
      WHERE COALESCE(post_id, reel_id) = ANY($1::uuid[])
      GROUP BY COALESCE(post_id, reel_id), type
    `,
    [uniqueIds]
  );

  rows.forEach((row) => {
    const existing = summaryMap.get(row.content_id) || buildReactionSummary();
    summaryMap.set(
      row.content_id,
      buildReactionSummary({
        ...existing.counts,
        [row.type]: Number(row.count || 0),
      }, existing.viewerReaction)
    );
  });

  if (!viewerId) {
    return summaryMap;
  }

  const normalizedViewerId = toDatabaseUserId(viewerId);
  const viewerRows = await client.query(
    `
      SELECT
        COALESCE(post_id, reel_id) AS content_id,
        type
      FROM reactions
      WHERE user_id = $2
        AND COALESCE(post_id, reel_id) = ANY($1::uuid[])
    `,
    [uniqueIds, normalizedViewerId]
  );

  viewerRows.rows.forEach((row) => {
    const existing = summaryMap.get(row.content_id) || buildReactionSummary();
    summaryMap.set(row.content_id, buildReactionSummary(existing.counts, row.type));
  });

  return summaryMap;
}

async function isVideoContent(postId, client = pool) {
  const { rowCount } = await client.query(
    `
      SELECT 1
      FROM post_media
      WHERE post_id = $1 AND type = 'video'
      LIMIT 1
    `,
    [postId]
  );

  return rowCount > 0;
}

async function resolveReactionTarget({ postId = null, reelId = null, kind = null }, client = pool) {
  const directPostId = String(postId || "").trim();
  const directReelId = String(reelId || "").trim();

  if (directPostId && directReelId) {
    const error = new Error("Choose either a post or a reel");
    error.statusCode = 400;
    throw error;
  }

  if (directPostId) {
    if (kind === "reel") {
      return { column: "reel_id", contentId: directPostId, kind: "reel" };
    }

    if (kind === "post") {
      return { column: "post_id", contentId: directPostId, kind: "post" };
    }

    return (await isVideoContent(directPostId, client))
      ? { column: "reel_id", contentId: directPostId, kind: "reel" }
      : { column: "post_id", contentId: directPostId, kind: "post" };
  }

  if (directReelId) {
    return { column: "reel_id", contentId: directReelId, kind: "reel" };
  }

  const error = new Error("A post or reel is required");
  error.statusCode = 400;
  throw error;
}

async function syncLegacyLikeRow(target, userId, reactionType, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);

  if (reactionType === "like") {
    await client.query(
      `
        INSERT INTO likes (post_id, user_id, created_at)
        VALUES ($1, $2, NOW())
        ON CONFLICT (post_id, user_id) DO NOTHING
      `,
      [target.contentId, normalizedUserId]
    );
    return;
  }

  await client.query(`DELETE FROM likes WHERE post_id = $1 AND user_id = $2`, [
    target.contentId,
    normalizedUserId,
  ]);
}

async function hydratePosts(rows, client = pool, viewerId = null) {
  const postIds = rows.map((row) => row.id);
  const soundMap = await fetchSoundsByIds(rows.map((row) => row.sound_id), client);
  const reactionMap = await getReactionSummaryMap(postIds, viewerId, client);

  return Promise.all(
    rows.map(async (row) => {
      const reactionSummary = reactionMap.get(row.id) || buildReactionSummary();

      return {
        _id: row.id,
        author: await fetchPublicUserById(row.author_id, client),
        caption: row.caption,
        media: row.media || [],
        video: (row.media || []).find((item) => item?.type === "video")?.url || "",
        sound: row.sound_id ? soundMap.get(row.sound_id) || null : null,
        likes: row.likes || [],
        reactions: reactionSummary.counts,
        reactionTotal: reactionSummary.total,
        viewerReaction: reactionSummary.viewerReaction,
        comments: await fetchCommentsForPost(row.id, viewerId, client),
        createdAt: row.created_at,
      };
    })
  );
}

async function fetchPosts(sql, params = [], client = pool, viewerId = null) {
  const { rows } = await client.query(sql, params);
  return hydratePosts(rows, client, viewerId);
}

async function fetchSharedContentPreviewMap(rows, client = pool) {
  const contentIds = Array.from(
    new Set(
      rows
        .flatMap((row) => [row.post_id, row.reel_id])
        .filter(Boolean)
    )
  );

  if (contentIds.length === 0) {
    return new Map();
  }

  const { rows: contentRows } = await client.query(
    `
      SELECT
        p.id,
        p.author_id,
        p.caption,
        p.created_at,
        COALESCE(
          (
            SELECT json_agg(json_build_object('url', pm.url, 'type', pm.type) ORDER BY pm.position ASC, pm.id ASC)
            FROM post_media pm
            WHERE pm.post_id = p.id
          ),
          '[]'::json
        ) AS media,
        EXISTS (
          SELECT 1
          FROM post_media pm2
          WHERE pm2.post_id = p.id AND pm2.type = 'video'
        ) AS is_video
      FROM posts p
      WHERE p.id = ANY($1::uuid[])
    `,
    [contentIds]
  );

  const authors = await fetchUsersByIds(contentRows.map((row) => row.author_id), client);
  const authorMap = new Map(contentRows.map((row, index) => [row.author_id, authors[index]]));

  return new Map(
    contentRows.map((row) => [row.id, buildSharedContentPreview(row, authorMap.get(row.author_id))])
  );
}

async function getSinglePost(postId, viewerId = null, client = pool) {
  const normalizedViewerId = viewerId ? toDatabaseUserId(viewerId) : null;
  const posts = await fetchPosts(
    `
      SELECT
        p.id,
        p.author_id,
        p.caption,
        p.sound_id,
        p.created_at,
        COALESCE((SELECT json_agg(json_build_object('url', pm.url, 'type', pm.type) ORDER BY pm.position ASC, pm.id ASC) FROM post_media pm WHERE pm.post_id = p.id), '[]'::json) AS media,
        COALESCE((SELECT array_agg(l.user_id ORDER BY l.user_id) FROM likes l WHERE l.post_id = p.id), '{}') AS likes
      FROM posts p
      WHERE p.id = $1
        AND ${buildViewerVisibilityClause("p.author_id", 2)}
    `,
    [postId, normalizedViewerId],
    client,
    viewerId
  );
  return posts[0] || null;
}

async function createNotification({
  userId,
  senderId,
  type,
  postId = null,
  reelId = null,
}, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const normalizedSenderId = toDatabaseUserId(senderId);

  if (!normalizedUserId || !normalizedSenderId || normalizedUserId === normalizedSenderId) {
    return null;
  }

  const { rows } = await client.query(
    `
      INSERT INTO notifications (user_id, sender_id, type, post_id, reel_id, created_at, is_read)
      VALUES ($1, $2, $3, $4, $5, NOW(), FALSE)
      RETURNING id, user_id, sender_id, type, post_id, reel_id, created_at, is_read
    `,
    [normalizedUserId, normalizedSenderId, type, postId, reelId]
  );

  return rowToNotification(rows[0], await fetchPublicUserById(normalizedSenderId, client));
}

async function getNotifications(userId, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const { rows } = await client.query(
    `
      SELECT id, user_id, sender_id, type, post_id, reel_id, created_at, is_read
      FROM notifications
      WHERE user_id = $1
      ORDER BY created_at DESC, id DESC
    `,
    [normalizedUserId]
  );

  const senders = await fetchUsersByIds(rows.map((row) => row.sender_id), client);
  return rows.map((row, index) => rowToNotification(row, senders[index]));
}

async function markNotificationRead(notificationId, userId, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const { rows } = await client.query(
    `
      UPDATE notifications
      SET is_read = TRUE
      WHERE id = $1
        AND user_id = $2
      RETURNING id, user_id, sender_id, type, post_id, reel_id, created_at, is_read
    `,
    [notificationId, normalizedUserId]
  );

  if (rows.length === 0) {
    return null;
  }

  return rowToNotification(rows[0], await fetchPublicUserById(rows[0].sender_id, client));
}

async function getFeedPosts(userId, offset, limit, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const totalResult = await client.query(
    `
      SELECT COUNT(*)::int AS total
      FROM posts p
      WHERE NOT EXISTS (
        SELECT 1
        FROM post_media pm
        WHERE pm.post_id = p.id AND pm.type = 'video'
      )
        AND ${buildViewerVisibilityClause("p.author_id", 1)}
    `,
    [normalizedUserId]
  );

  const items = await fetchPosts(
    `
      SELECT
        p.id,
        p.author_id,
        p.caption,
        p.sound_id,
        p.created_at,
        COALESCE((SELECT json_agg(json_build_object('url', pm.url, 'type', pm.type) ORDER BY pm.position ASC, pm.id ASC) FROM post_media pm WHERE pm.post_id = p.id), '[]'::json) AS media,
        COALESCE((SELECT array_agg(l.user_id ORDER BY l.user_id) FROM likes l WHERE l.post_id = p.id), '{}') AS likes
      FROM posts p
      WHERE NOT EXISTS (
        SELECT 1
        FROM post_media pm
        WHERE pm.post_id = p.id AND pm.type = 'video'
      )
        AND ${buildViewerVisibilityClause("p.author_id", 3)}
      ORDER BY p.created_at DESC
      LIMIT $1 OFFSET $2
    `,
    [limit, offset, normalizedUserId],
    client,
    userId
  );

  const total = totalResult.rows[0].total;
  const nextOffset = offset + items.length;
  return { items, offset, nextOffset, hasMore: nextOffset < total, total };
}

async function getExplorePosts(offset, limit, viewerId = null, client = pool) {
  const normalizedViewerId = viewerId ? toDatabaseUserId(viewerId) : null;
  const totalResult = await client.query(
    `
      SELECT COUNT(*)::int AS total
      FROM posts p
      WHERE ${buildViewerVisibilityClause("p.author_id", 1)}
    `,
    [normalizedViewerId]
  );

  const items = await fetchPosts(
    `
      SELECT
        p.id,
        p.author_id,
        p.caption,
        p.sound_id,
        p.created_at,
        COALESCE((SELECT json_agg(json_build_object('url', pm.url, 'type', pm.type) ORDER BY pm.position ASC, pm.id ASC) FROM post_media pm WHERE pm.post_id = p.id), '[]'::json) AS media,
        COALESCE((SELECT array_agg(l.user_id ORDER BY l.user_id) FROM likes l WHERE l.post_id = p.id), '{}') AS likes
      FROM posts p
      WHERE ${buildViewerVisibilityClause("p.author_id", 3)}
      ORDER BY ((SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) + (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id)) DESC, p.created_at DESC
      LIMIT $1 OFFSET $2
    `,
    [limit, offset, normalizedViewerId],
    client,
    viewerId
  );

  const total = totalResult.rows[0].total;
  const nextOffset = offset + items.length;
  return { items, offset, nextOffset, hasMore: nextOffset < total, total };
}

async function getReelsPosts(offset, limit, viewerId = null, client = pool) {
  const normalizedViewerId = viewerId ? toDatabaseUserId(viewerId) : null;
  const totalResult = await client.query(
    `
      SELECT COUNT(*)::int AS total
      FROM posts p
      WHERE EXISTS (
        SELECT 1
        FROM post_media pm
        WHERE pm.post_id = p.id AND pm.type = 'video'
      )
        AND ${buildViewerVisibilityClause("p.author_id", 1)}
    `,
    [normalizedViewerId]
  );

  const items = await fetchPosts(
    `
      SELECT
        p.id,
        p.author_id,
        p.caption,
        p.sound_id,
        p.created_at,
        COALESCE((SELECT json_agg(json_build_object('url', pm.url, 'type', pm.type) ORDER BY pm.position ASC, pm.id ASC) FROM post_media pm WHERE pm.post_id = p.id), '[]'::json) AS media,
        COALESCE((SELECT array_agg(l.user_id ORDER BY l.user_id) FROM likes l WHERE l.post_id = p.id), '{}') AS likes
      FROM posts p
      WHERE EXISTS (
        SELECT 1
        FROM post_media pm
        WHERE pm.post_id = p.id AND pm.type = 'video'
      )
        AND ${buildViewerVisibilityClause("p.author_id", 3)}
      ORDER BY p.created_at DESC
      LIMIT $1 OFFSET $2
    `,
    [limit, offset, normalizedViewerId],
    client,
    viewerId
  );

  const total = totalResult.rows[0].total;
  const nextOffset = offset + items.length;
  return { items, offset, nextOffset, hasMore: nextOffset < total, total };
}

async function searchPosts(queryText, viewerId = null, client = pool) {
  const normalizedViewerId = viewerId ? toDatabaseUserId(viewerId) : null;
  return fetchPosts(
    `
      SELECT
        p.id,
        p.author_id,
        p.caption,
        p.sound_id,
        p.created_at,
        COALESCE((SELECT json_agg(json_build_object('url', pm.url, 'type', pm.type) ORDER BY pm.position ASC, pm.id ASC) FROM post_media pm WHERE pm.post_id = p.id), '[]'::json) AS media,
        COALESCE((SELECT array_agg(l.user_id ORDER BY l.user_id) FROM likes l WHERE l.post_id = p.id), '{}') AS likes
      FROM posts p
      JOIN users u ON u.id = p.author_id
      WHERE (LOWER(p.caption) LIKE $1 OR LOWER(u.username) LIKE $1 OR LOWER(u.display_name) LIKE $1)
        AND ${buildViewerVisibilityClause("p.author_id", 2)}
      ORDER BY p.created_at DESC
    `,
    [`%${queryText.toLowerCase()}%`, normalizedViewerId],
    client,
    viewerId
  );
}

async function getUserPosts(userId, viewerId = null, client = pool) {
  return fetchPosts(
    `
      SELECT
        p.id,
        p.author_id,
        p.caption,
        p.sound_id,
        p.created_at,
        COALESCE((SELECT json_agg(json_build_object('url', pm.url, 'type', pm.type) ORDER BY pm.position ASC, pm.id ASC) FROM post_media pm WHERE pm.post_id = p.id), '[]'::json) AS media,
        COALESCE((SELECT array_agg(l.user_id ORDER BY l.user_id) FROM likes l WHERE l.post_id = p.id), '{}') AS likes
      FROM posts p
      WHERE p.author_id = $1
      ORDER BY p.created_at DESC
    `,
    [userId],
    client,
    viewerId
  );
}

async function getUserReels(userId, viewerId = null, client = pool) {
  return fetchPosts(
    `
      SELECT
        p.id,
        p.author_id,
        p.caption,
        p.sound_id,
        p.created_at,
        COALESCE((SELECT json_agg(json_build_object('url', pm.url, 'type', pm.type) ORDER BY pm.position ASC, pm.id ASC) FROM post_media pm WHERE pm.post_id = p.id), '[]'::json) AS media,
        COALESCE((SELECT array_agg(l.user_id ORDER BY l.user_id) FROM likes l WHERE l.post_id = p.id), '{}') AS likes
      FROM posts p
      WHERE p.author_id = $1
        AND EXISTS (
          SELECT 1
          FROM post_media pm
          WHERE pm.post_id = p.id AND pm.type = 'video'
        )
      ORDER BY p.created_at DESC
    `,
    [userId],
    client,
    viewerId
  );
}

async function getUserComments(userId, viewerId = null, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const { rows } = await client.query(
    `
      SELECT
        c.id,
        c.text,
        c.created_at,
        p.id AS post_id,
        p.author_id
      FROM comments c
      JOIN posts p ON p.id = c.post_id
      WHERE c.author_id = $1
      ORDER BY c.created_at DESC
    `,
    [normalizedUserId]
  );

  const author = await fetchPublicUserById(normalizedUserId, client);
  return Promise.all(
    rows.map(async (row) => ({
      _id: row.id,
      text: row.text,
      createdAt: row.created_at,
      author,
      post: await getSinglePost(row.post_id, viewerId, client),
    }))
  );
}

async function getLikedPosts(userId, viewerId = null, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  return fetchPosts(
    `
      SELECT
        p.id,
        p.author_id,
        p.caption,
        p.sound_id,
        p.created_at,
        COALESCE((SELECT json_agg(json_build_object('url', pm.url, 'type', pm.type) ORDER BY pm.position ASC, pm.id ASC) FROM post_media pm WHERE pm.post_id = p.id), '[]'::json) AS media,
        COALESCE((SELECT array_agg(l.user_id ORDER BY l.user_id) FROM likes l WHERE l.post_id = p.id), '{}') AS likes
      FROM posts p
      JOIN likes liked ON liked.post_id = p.id
      WHERE liked.user_id = $1
      ORDER BY liked.created_at DESC
    `,
    [normalizedUserId],
    client,
    viewerId
  );
}

async function getFollowersList(userId, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const { rows } = await client.query(
    `
      SELECT follower_id AS id
      FROM follows
      WHERE following_id = $1
      ORDER BY follower_id ASC
    `,
    [normalizedUserId]
  );

  return fetchUsersByIds(rows.map((row) => row.id), client);
}

async function getFollowingList(userId, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const { rows } = await client.query(
    `
      SELECT following_id AS id
      FROM follows
      WHERE follower_id = $1
      ORDER BY following_id ASC
    `,
    [normalizedUserId]
  );

  return fetchUsersByIds(rows.map((row) => row.id), client);
}

async function listSounds(client = pool) {
  const { rows } = await client.query(
    `
      SELECT id, title, audio_url, duration, created_at
      FROM sounds
      ORDER BY created_at DESC
      LIMIT 50
    `
  );

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    audioUrl: row.audio_url,
    duration: Number(row.duration || 0),
    createdAt: row.created_at,
  }));
}

async function createSound({ title, audioUrl, duration }, client = pool) {
  const { rows } = await client.query(
    `
      INSERT INTO sounds (title, audio_url, duration, created_at)
      VALUES ($1, $2, $3, NOW())
      RETURNING id, title, audio_url, duration, created_at
    `,
    [title, audioUrl, duration]
  );

  const row = rows[0];
  return {
    id: row.id,
    title: row.title,
    audioUrl: row.audio_url,
    duration: Number(row.duration || 0),
    createdAt: row.created_at,
  };
}

async function setUserVerified(userId, isVerified, client = pool) {
  await client.query(`UPDATE users SET is_verified = $2 WHERE id = $1`, [userId, Boolean(isVerified)]);
  return fetchPublicUserById(userId, client);
}

async function addOrUpdateReaction({ userId, postId = null, reelId = null, type, kind = null }, client = pool) {
  if (!REACTION_TYPES.includes(type)) {
    const error = new Error("Reaction type is invalid");
    error.statusCode = 400;
    throw error;
  }

  const target = await resolveReactionTarget({ postId, reelId, kind }, client);
  const normalizedUserId = toDatabaseUserId(userId);

  const existing = await client.query(
    `
      SELECT id, type
      FROM reactions
      WHERE user_id = $1 AND ${target.column} = $2
      LIMIT 1
    `,
    [normalizedUserId, target.contentId]
  );

  if (existing.rowCount > 0) {
    await client.query(`UPDATE reactions SET type = $1, created_at = NOW() WHERE id = $2`, [
      type,
      existing.rows[0].id,
    ]);
  } else {
    await client.query(
      `
        INSERT INTO reactions (user_id, ${target.column}, type, created_at)
        VALUES ($1, $2, $3, NOW())
      `,
      [normalizedUserId, target.contentId, type]
    );
  }

  await syncLegacyLikeRow(target, normalizedUserId, type, client);
  return getReactionDetails(target.contentId, target.kind, normalizedUserId, client);
}

async function removeReaction({ userId, postId = null, reelId = null, kind = null }, client = pool) {
  const target = await resolveReactionTarget({ postId, reelId, kind }, client);
  const normalizedUserId = toDatabaseUserId(userId);

  await client.query(`DELETE FROM reactions WHERE user_id = $1 AND ${target.column} = $2`, [
    normalizedUserId,
    target.contentId,
  ]);
  await syncLegacyLikeRow(target, normalizedUserId, null, client);

  return getReactionDetails(target.contentId, target.kind, normalizedUserId, client);
}

async function getReactionDetails(contentId, kind = null, viewerId = null, client = pool) {
  const target = await resolveReactionTarget({ postId: contentId, kind }, client);
  const summaryMap = await getReactionSummaryMap([target.contentId], viewerId, client);
  return summaryMap.get(target.contentId) || buildReactionSummary();
}

async function createPost({ authorId, caption, media, soundId = null }, client = pool) {
  const postId = uuidv4();
  await client.query(
    `INSERT INTO posts (id, author_id, caption, sound_id, created_at) VALUES ($1, $2, $3, $4, NOW())`,
    [postId, authorId, caption, soundId]
  );
  for (let index = 0; index < media.length; index += 1) {
    await client.query(`INSERT INTO post_media (post_id, url, type, position) VALUES ($1, $2, $3, $4)`, [postId, media[index].url, media[index].type, index]);
  }
  return getSinglePost(postId, authorId, client);
}

async function deletePost(postId, userId, client = pool) {
  const { rows } = await client.query(`SELECT author_id FROM posts WHERE id = $1`, [postId]);
  if (rows.length === 0) {
    return { ok: false, reason: "not_found" };
  }

  if (rows[0].author_id !== userId) {
    return { ok: false, reason: "forbidden" };
  }

  await client.query(`DELETE FROM posts WHERE id = $1`, [postId]);
  return { ok: true };
}

async function getPostDeletionDetails(postId, client = pool) {
  const { rows } = await client.query(
    `
      SELECT
        p.id,
        p.author_id,
        COALESCE(
          json_agg(
            json_build_object('url', pm.url, 'type', pm.type)
            ORDER BY pm.position ASC, pm.id ASC
          ) FILTER (WHERE pm.id IS NOT NULL),
          '[]'::json
        ) AS media
      FROM posts p
      LEFT JOIN post_media pm ON pm.post_id = p.id
      WHERE p.id = $1
      GROUP BY p.id, p.author_id
    `,
    [postId]
  );

  if (rows.length === 0) {
    return null;
  }

  return {
    id: rows[0].id,
    authorId: rows[0].author_id,
    media: rows[0].media || [],
  };
}

async function toggleLike(postId, userId, client = pool) {
  const target = await resolveReactionTarget({ postId }, client);
  const normalizedUserId = toDatabaseUserId(userId);
  const existing = await client.query(
    `
      SELECT id, type
      FROM reactions
      WHERE user_id = $1 AND ${target.column} = $2
      LIMIT 1
    `,
    [normalizedUserId, target.contentId]
  );
  let shouldCreateNotification = false;

  if (existing.rowCount > 0 && existing.rows[0].type === "like") {
    await client.query(`DELETE FROM reactions WHERE id = $1`, [existing.rows[0].id]);
    await syncLegacyLikeRow(target, normalizedUserId, null, client);
  } else if (existing.rowCount > 0) {
    await client.query(`UPDATE reactions SET type = 'like', created_at = NOW() WHERE id = $1`, [existing.rows[0].id]);
    await syncLegacyLikeRow(target, normalizedUserId, "like", client);
    shouldCreateNotification = true;
  } else {
    await client.query(
      `
        INSERT INTO reactions (user_id, ${target.column}, type, created_at)
        VALUES ($1, $2, 'like', NOW())
      `,
      [normalizedUserId, target.contentId]
    );
    await syncLegacyLikeRow(target, normalizedUserId, "like", client);
    shouldCreateNotification = true;
  }

  if (shouldCreateNotification) {
    const ownerResult = await client.query(`SELECT author_id FROM posts WHERE id = $1`, [target.contentId]);
    const ownerId = ownerResult.rows[0]?.author_id;
    if (ownerId) {
      await createNotification({
        userId: ownerId,
        senderId: normalizedUserId,
        type: "like",
        postId: target.kind === "post" ? target.contentId : null,
        reelId: target.kind === "reel" ? target.contentId : null,
      }, client);
    }
  }

  return getSinglePost(postId, normalizedUserId, client);
}

async function addComment(postId, userId, text, client = pool) {
  const existing = await client.query(`SELECT author_id FROM posts WHERE id = $1`, [postId]);
  if (existing.rowCount === 0) return null;
  const ownerId = existing.rows[0].author_id;
  if (await isBlockedBetween(userId, ownerId, client)) {
    const error = new Error("Profile unavailable");
    error.statusCode = 403;
    throw error;
  }
  if (!(await canViewPrivateProfile(ownerId, userId, client))) {
    const error = new Error("This account is private");
    error.statusCode = 403;
    throw error;
  }
  const target = await resolveReactionTarget({ postId }, client);
  const isRestrictedComment = await isRestrictedBy(ownerId, userId, client);
  await client.query(`INSERT INTO comments (id, post_id, author_id, text, created_at) VALUES ($1, $2, $3, $4, NOW())`, [uuidv4(), postId, userId, text]);
  if (ownerId && !isRestrictedComment) {
    await createNotification({
      userId: ownerId,
      senderId: userId,
      type: "comment",
      postId: target.kind === "post" ? postId : null,
      reelId: target.kind === "reel" ? postId : null,
    }, client);
  }
  return getSinglePost(postId, userId, client);
}

function serializeMessage(row, sharedContentMap = new Map()) {
  const sharedPost = row.post_id ? sharedContentMap.get(row.post_id) || null : null;
  const sharedReel = row.reel_id ? sharedContentMap.get(row.reel_id) || null : null;

  return {
    _id: row.id,
    sender: rowToUser({ id: row.sender_id, username: row.sender_username, display_name: row.sender_display_name, email: row.sender_email, avatar: row.sender_avatar, bio: row.sender_bio, followers: row.sender_followers, following: row.sender_following, is_online: row.sender_is_online, last_seen: row.sender_last_seen, created_at: row.sender_created_at }),
    receiver: rowToUser({ id: row.receiver_id, username: row.receiver_username, display_name: row.receiver_display_name, email: row.receiver_email, avatar: row.receiver_avatar, bio: row.receiver_bio, followers: row.receiver_followers, following: row.receiver_following, is_online: row.receiver_is_online, last_seen: row.receiver_last_seen, created_at: row.receiver_created_at }),
    text: row.text || "",
    postId: row.post_id || null,
    reelId: row.reel_id || null,
    sharedPost,
    sharedReel,
    createdAt: row.created_at,
    read: row.read,
    isRequest: Boolean(row.is_request),
  };
}

const MESSAGE_SELECT = `
  SELECT
    m.id, m.sender_id, m.receiver_id, m.text, m.post_id, m.reel_id, m.created_at, m.read, m.is_request,
    su.username AS sender_username, su.display_name AS sender_display_name, su.email AS sender_email, su.avatar AS sender_avatar, su.bio AS sender_bio, su.is_online AS sender_is_online, su.last_seen AS sender_last_seen, su.created_at AS sender_created_at,
    COALESCE((SELECT array_agg(f.follower_id ORDER BY f.follower_id) FROM follows f WHERE f.following_id = su.id), '{}') AS sender_followers,
    COALESCE((SELECT array_agg(f.following_id ORDER BY f.following_id) FROM follows f WHERE f.follower_id = su.id), '{}') AS sender_following,
    ru.username AS receiver_username, ru.display_name AS receiver_display_name, ru.email AS receiver_email, ru.avatar AS receiver_avatar, ru.bio AS receiver_bio, ru.is_online AS receiver_is_online, ru.last_seen AS receiver_last_seen, ru.created_at AS receiver_created_at,
    COALESCE((SELECT array_agg(f.follower_id ORDER BY f.follower_id) FROM follows f WHERE f.following_id = ru.id), '{}') AS receiver_followers,
    COALESCE((SELECT array_agg(f.following_id ORDER BY f.following_id) FROM follows f WHERE f.follower_id = ru.id), '{}') AS receiver_following
  FROM messages m
  JOIN users su ON su.id = m.sender_id
  JOIN users ru ON ru.id = m.receiver_id
`;

async function getThread(userId, otherUserId, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const normalizedOtherUserId = toDatabaseUserId(otherUserId);
  if (await isBlockedBetween(normalizedUserId, normalizedOtherUserId, client)) {
    return [];
  }
  await client.query(`UPDATE messages SET read = TRUE WHERE sender_id = $1 AND receiver_id = $2 AND read = FALSE`, [normalizedOtherUserId, normalizedUserId]);
  const { rows } = await client.query(`${MESSAGE_SELECT} WHERE (m.sender_id = $1 AND m.receiver_id = $2) OR (m.sender_id = $2 AND m.receiver_id = $1) ORDER BY m.created_at ASC`, [normalizedUserId, normalizedOtherUserId]);
  const sharedContentMap = await fetchSharedContentPreviewMap(rows, client);
  return rows.map((row) => serializeMessage(row, sharedContentMap));
}

async function markThreadRead(userId, otherUserId, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const normalizedOtherUserId = toDatabaseUserId(otherUserId);
  const result = await client.query(
    `UPDATE messages SET read = TRUE WHERE sender_id = $1 AND receiver_id = $2 AND read = FALSE`,
    [normalizedOtherUserId, normalizedUserId]
  );

  return result.rowCount;
}

async function createMessage(senderId, receiverId, payload, client = pool) {
  const normalizedSenderId = toDatabaseUserId(senderId);
  const normalizedReceiverId = toDatabaseUserId(receiverId);
  const messageInput = typeof payload === "string" ? { text: payload } : (payload || {});
  const text = typeof messageInput.text === "string" ? messageInput.text.trim() : "";
  const postId = String(messageInput.postId || "").trim() || null;
  const reelId = String(messageInput.reelId || "").trim() || null;
  const isRequest = Boolean(messageInput.isRequest);

  if (!text && !postId && !reelId) {
    const error = new Error("Message content is required");
    error.statusCode = 400;
    throw error;
  }

  if (postId && reelId) {
    const error = new Error("Only one shared item can be attached to a message");
    error.statusCode = 400;
    throw error;
  }

  if (await isBlockedBetween(normalizedSenderId, normalizedReceiverId, client)) {
    const error = new Error("Messaging unavailable");
    error.statusCode = 403;
    throw error;
  }

  const id = uuidv4();
  await client.query(
    `
      INSERT INTO messages (id, sender_id, receiver_id, text, post_id, reel_id, created_at, read, is_request)
      VALUES ($1, $2, $3, $4, $5, $6, NOW(), FALSE, $7)
    `,
    [id, normalizedSenderId, normalizedReceiverId, text || null, postId, reelId, isRequest]
  );
  const { rows } = await client.query(`${MESSAGE_SELECT} WHERE m.id = $1`, [id]);
  const sharedContentMap = await fetchSharedContentPreviewMap(rows, client);
  return serializeMessage(rows[0], sharedContentMap);
}

async function createSharedMessage(senderId, receiverId, postId = null, reelId = null, client = pool) {
  const normalizedSenderId = toDatabaseUserId(senderId);
  const normalizedReceiverId = toDatabaseUserId(receiverId);
  const normalizedPostId = String(postId || "").trim() || null;
  const normalizedReelId = String(reelId || "").trim() || null;

  if (!normalizedSenderId || !normalizedReceiverId) {
    const error = new Error("Sender and receiver are required");
    error.statusCode = 400;
    throw error;
  }

  if ((normalizedPostId && normalizedReelId) || (!normalizedPostId && !normalizedReelId)) {
    const error = new Error("Provide exactly one shared item");
    error.statusCode = 400;
    throw error;
  }

  const inserted = await client.query(
    `
      INSERT INTO messages (sender_id, receiver_id, post_id, reel_id)
      VALUES ($1, $2, $3, $4)
      RETURNING id
    `,
    [normalizedSenderId, normalizedReceiverId, normalizedPostId, normalizedReelId]
  );

  const { rows } = await client.query(`${MESSAGE_SELECT} WHERE m.id = $1`, [inserted.rows[0].id]);
  const sharedContentMap = await fetchSharedContentPreviewMap(rows, client);
  return serializeMessage(rows[0], sharedContentMap);
}

async function getConversations(userId, client = pool) {
  const normalizedUserId = toDatabaseUserId(userId);
  const { rows } = await client.query(
    `
      WITH related AS (
        SELECT m.*, CASE WHEN m.sender_id = $1 THEN m.receiver_id ELSE m.sender_id END AS participant_id
        FROM messages m
        WHERE m.sender_id = $1 OR m.receiver_id = $1
      ), latest AS (
        SELECT DISTINCT ON (participant_id) participant_id, id, created_at
        FROM related
        ORDER BY participant_id, created_at DESC
      ), unread AS (
        SELECT participant_id, COUNT(*)::int AS unread_count
        FROM related
        WHERE receiver_id = $1 AND read = FALSE
        GROUP BY participant_id
      )
      SELECT latest.participant_id, latest.id AS message_id, COALESCE(unread.unread_count, 0) AS unread_count
      FROM latest
      LEFT JOIN unread ON unread.participant_id = latest.participant_id
      ORDER BY latest.created_at DESC
    `,
    [normalizedUserId]
  );

  const conversations = await Promise.all(rows.map(async (row) => {
    if (await isBlockedBetween(normalizedUserId, row.participant_id, client)) {
      return null;
    }
    const messageRows = (await client.query(`${MESSAGE_SELECT} WHERE m.id = $1`, [row.message_id])).rows;
    const sharedContentMap = await fetchSharedContentPreviewMap(messageRows, client);

    return {
      _id: row.participant_id,
      participant: await fetchPublicUserById(row.participant_id, client),
      lastMessage: messageRows[0] ? serializeMessage(messageRows[0], sharedContentMap) : null,
      unreadCount: row.unread_count,
    };
  }));

  const visibleConversations = conversations.filter(Boolean);

  if (!visibleConversations.some((conversation) => conversation.participant?._id === AI_BOT_ALIAS_ID)) {
    visibleConversations.unshift({
      _id: AI_BOT_ALIAS_ID,
      participant: createAiBotUser(),
      lastMessage: null,
      unreadCount: 0,
    });
  }

  return visibleConversations;
}
module.exports = {
  pool,
  ensureDatabaseConnection,
  createPlaceholderImage,
  fetchUserById,
  fetchPublicUserById,
  findUserByEmail,
  userExists,
  markUserOnline,
  markUserOffline,
  createUserRecord,
  ensureAiBotUser,
  updateUserProfile,
  updateUserPassword,
  deleteUserAccount,
  getUserProfileSummary,
  getStories,
  cleanupExpiredStories,
  getActiveStories,
  getUserStories,
  createStory,
  deleteStory,
  addStoryView,
  getStoryViewers,
  rowToStory,
  getOnlineUsers,
  searchUsers,
  isBlocked,
  isBlockedBetween,
  blockUser,
  unblockUser,
  getBlockedUsers,
  restrictUser,
  unrestrictUser,
  isRestrictedBy,
  canViewPrivateProfile,
  toggleFollow,
  getFeedPosts,
  getExplorePosts,
  getReelsPosts,
  searchPosts,
  getUserPosts,
  getUserReels,
  getUserComments,
  getLikedPosts,
  getFollowersList,
  getFollowingList,
  listSounds,
  createSound,
  setUserVerified,
  createPost,
  createNotification,
  getNotifications,
  markNotificationRead,
  deletePost,
  getPostDeletionDetails,
  toggleLike,
  addOrUpdateReaction,
  removeReaction,
  getReactionDetails,
  addComment,
  getThread,
  markThreadRead,
  createMessage,
  createSharedMessage,
  getConversations,
  getSinglePost,
  AI_BOT_ALIAS_ID,
  AI_BOT_DB_ID,
  AI_BOT_NAME,
};
