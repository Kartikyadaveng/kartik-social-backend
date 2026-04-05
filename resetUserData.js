require("dotenv").config();

const { v2: cloudinary } = require("cloudinary");
const {
  pool,
  ensureDatabaseConnection,
  ensureAiBotUser,
  AI_BOT_ALIAS_ID,
  AI_BOT_DB_ID,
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
  const isConfigured = Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET
  );

  if (!isConfigured) {
    logger.step("Cloudinary credentials are missing. Media deletion will be skipped.");
    return false;
  }

  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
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

async function resetAllUserData(logger = createLogger()) {
  await clearCloudinaryMedia(logger);
  await clearDatabaseData(logger);
  logger.step(`All user-generated data has been cleared. ${AI_BOT_ALIAS_ID} was preserved.`);
}

module.exports = {
  createLogger,
  resetAllUserData,
};
