require("dotenv").config();

const { v2: cloudinary } = require("cloudinary");
const {
  pool,
  ensureDatabaseConnection,
  ensureAiBotUser,
  AI_BOT_ALIAS_ID,
  AI_BOT_DB_ID,
  fetchPublicUserById,
} = require("./db");

const RESOURCE_TYPES = ["image", "video"];
const RESOURCE_BATCH_SIZE = 100;

function createLogger(log = console.log, error = console.error) {
  return {
    step(message, details) {
      if (details !== undefined) {
        log(`[reset-user-data] ${message}`, details);
        return;
      }

      log(`[reset-user-data] ${message}`);
    },
    error(message, issue) {
      error(`[reset-user-data] ${message}`, {
        message: issue?.message,
        http_code: issue?.http_code,
        name: issue?.name,
        error: issue?.error || null,
      });
    },
  };
}

function configureCloudinary(logger) {
  const cloudinaryApiKey = String(process.env.CLOUDINARY_KEY || process.env.CLOUDINARY_API_KEY || "").trim();
  const isConfigured = Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
    cloudinaryApiKey &&
    process.env.CLOUDINARY_API_SECRET
  );

  if (!isConfigured) {
    logger.step("Cloudinary credentials are missing. Media deletion will be skipped.");
    return false;
  }

  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: cloudinaryApiKey,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });

  return true;
}

async function fetchCloudinaryPublicIds(resourceType) {
  const publicIds = [];
  let nextCursor;

  do {
    const response = await cloudinary.api.resources({
      resource_type: resourceType,
      type: "upload",
      max_results: RESOURCE_BATCH_SIZE,
      next_cursor: nextCursor,
    });

    const ids = Array.isArray(response?.resources)
      ? response.resources.map((resource) => resource.public_id).filter(Boolean)
      : [];
    publicIds.push(...ids);
    nextCursor = response?.next_cursor;
  } while (nextCursor);

  return publicIds;
}

function inferCloudinaryResourceTypeFromUrl(url) {
  return /\.(mp4|mov|webm|avi|mkv|m4v)(\?|$)/i.test(String(url || "")) ? "video" : "image";
}

function extractCloudinaryPublicId(url) {
  const value = String(url || "").trim();
  if (!value || value.startsWith("data:")) {
    return null;
  }

  try {
    const parsed = new URL(value);
    const uploadIndex = parsed.pathname.indexOf("/upload/");
    if (uploadIndex === -1) {
      return null;
    }

    let assetPath = parsed.pathname.slice(uploadIndex + "/upload/".length);
    assetPath = assetPath.replace(/^v\d+\//, "");
    assetPath = assetPath.replace(/\.[^/.]+$/, "");
    return assetPath || null;
  } catch {
    return null;
  }
}

async function deleteCloudinaryResources(resourceType, logger) {
  try {
    const publicIds = await fetchCloudinaryPublicIds(resourceType);
    if (publicIds.length === 0) {
      logger.step(`No Cloudinary ${resourceType} resources found.`);
      return;
    }

    logger.step(`Deleting ${publicIds.length} Cloudinary ${resourceType} resources.`);

    for (let index = 0; index < publicIds.length; index += RESOURCE_BATCH_SIZE) {
      const batch = publicIds.slice(index, index + RESOURCE_BATCH_SIZE);
      const result = await cloudinary.api.delete_resources(batch, {
        resource_type: resourceType,
        type: "upload",
        invalidate: true,
      });

      logger.step(`Deleted Cloudinary ${resourceType} batch ${Math.floor(index / RESOURCE_BATCH_SIZE) + 1}.`, {
        deleted: Object.keys(result?.deleted || {}).length,
        partial: result?.partial || false,
      });
    }
  } catch (issue) {
    logger.error(`Failed deleting Cloudinary ${resourceType} resources. Continuing.`, issue);
  }
}

async function clearCloudinaryMedia(logger) {
  const cloudinaryEnabled = configureCloudinary(logger);
  if (!cloudinaryEnabled) {
    return;
  }

  for (const resourceType of RESOURCE_TYPES) {
    await deleteCloudinaryResources(resourceType, logger);
  }
}

async function clearDatabaseData(logger) {
  await ensureDatabaseConnection();
  await ensureAiBotUser();

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    logger.step("Deleting follows.");
    await client.query("DELETE FROM follows");

    logger.step("Deleting likes.");
    await client.query("DELETE FROM likes");

    logger.step("Deleting reactions.");
    await client.query("DELETE FROM reactions");

    logger.step("Deleting comments.");
    await client.query("DELETE FROM comments");

    logger.step("Deleting message history.");
    await client.query("DELETE FROM messages");

    logger.step("Deleting post media.");
    await client.query("DELETE FROM post_media");

    logger.step("Deleting posts and reels.");
    await client.query("DELETE FROM posts");

    logger.step("Deleting users except AI assistant.");
    await client.query("DELETE FROM users WHERE id <> $1", [AI_BOT_DB_ID]);

    logger.step("Resetting AI assistant state.");
    await client.query(
      `
        UPDATE users
        SET
          is_online = TRUE,
          last_seen = NOW()
        WHERE id = $1
      `,
      [AI_BOT_DB_ID]
    );

    await client.query("COMMIT");
    logger.step("Database cleanup complete.");
  } catch (issue) {
    await client.query("ROLLBACK");
    logger.error("Database cleanup failed. Rolled back transaction.", issue);
    throw issue;
  } finally {
    client.release();
  }
}

async function listAdminUsers(client = pool) {
  const { rows } = await client.query(
    `
      SELECT id, username, email, created_at
           , is_verified
      FROM users
      WHERE id <> $1
      ORDER BY created_at DESC
    `,
    [AI_BOT_DB_ID]
  );

  return rows.map((row) => ({
    id: row.id,
    username: row.username,
    email: row.email,
    isVerified: Boolean(row.is_verified),
    createdAt: row.created_at,
  }));
}

async function deleteCloudinaryAsset(url, logger) {
  const publicId = extractCloudinaryPublicId(url);
  if (!publicId) {
    return;
  }

  try {
    const resourceType = inferCloudinaryResourceTypeFromUrl(url);
    await cloudinary.uploader.destroy(publicId, {
      resource_type: resourceType,
      invalidate: true,
    });
  } catch (issue) {
    logger.error(`Failed deleting Cloudinary asset ${publicId}. Continuing.`, issue);
  }
}

async function deleteUserData(userId, logger = createLogger()) {
  if (!userId) {
    const issue = new Error("User ID is required");
    issue.statusCode = 400;
    throw issue;
  }

  if (userId === AI_BOT_ALIAS_ID || userId === AI_BOT_DB_ID) {
    const issue = new Error("AI assistant cannot be deleted");
    issue.statusCode = 400;
    throw issue;
  }

  const user = await fetchPublicUserById(userId);
  if (!user) {
    const issue = new Error("User not found");
    issue.statusCode = 404;
    throw issue;
  }

  const cloudinaryEnabled = configureCloudinary(logger);
  const client = await pool.connect();

  try {
    const mediaRows = await client.query(
      `
        SELECT pm.url
        FROM post_media pm
        JOIN posts p ON p.id = pm.post_id
        WHERE p.author_id = $1
      `,
      [userId]
    );

    await client.query("BEGIN");

    logger.step(`Deleting likes for user ${userId}.`);
    await client.query(
      `
        DELETE FROM likes
        WHERE user_id = $1
           OR post_id IN (SELECT id FROM posts WHERE author_id = $1)
      `,
      [userId]
    );

    logger.step(`Deleting reactions for user ${userId}.`);
    await client.query(
      `
        DELETE FROM reactions
        WHERE user_id = $1
           OR post_id IN (SELECT id FROM posts WHERE author_id = $1)
           OR reel_id IN (SELECT id FROM posts WHERE author_id = $1)
      `,
      [userId]
    );

    logger.step(`Deleting comments for user ${userId}.`);
    await client.query(
      `
        DELETE FROM comments
        WHERE author_id = $1
           OR post_id IN (SELECT id FROM posts WHERE author_id = $1)
      `,
      [userId]
    );

    logger.step(`Deleting messages for user ${userId}.`);
    await client.query(
      `
        DELETE FROM messages
        WHERE sender_id = $1 OR receiver_id = $1
      `,
      [userId]
    );

    logger.step(`Deleting post media for user ${userId}.`);
    await client.query(
      `
        DELETE FROM post_media
        WHERE post_id IN (SELECT id FROM posts WHERE author_id = $1)
      `,
      [userId]
    );

    logger.step(`Deleting posts and reels for user ${userId}.`);
    await client.query(`DELETE FROM posts WHERE author_id = $1`, [userId]);

    logger.step(`Deleting follows for user ${userId}.`);
    await client.query(
      `
        DELETE FROM follows
        WHERE follower_id = $1 OR following_id = $1
      `,
      [userId]
    );

    logger.step(`Deleting user record ${userId}.`);
    await client.query(`DELETE FROM users WHERE id = $1`, [userId]);

    await client.query("COMMIT");

    if (cloudinaryEnabled) {
      for (const row of mediaRows.rows) {
        await deleteCloudinaryAsset(row.url, logger);
      }
    }

    logger.step(`Deleted user ${userId} and all related data.`);
  } catch (issue) {
    await client.query("ROLLBACK");
    logger.error(`Failed deleting user ${userId}. Rolled back transaction.`, issue);
    throw issue;
  } finally {
    client.release();
  }
}

async function resetAllUserData(logger = createLogger()) {
  await clearCloudinaryMedia(logger);
  await clearDatabaseData(logger);
  logger.step(`All user-generated data has been cleared. ${AI_BOT_ALIAS_ID} was preserved.`);
}

module.exports = {
  createLogger,
  deleteUserData,
  listAdminUsers,
  resetAllUserData,
};
