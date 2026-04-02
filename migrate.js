require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { pool } = require("./db");

async function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function ensureMigrationsTable(client = pool) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

async function getAppliedVersions(client = pool) {
  const { rows } = await client.query(`SELECT version FROM schema_migrations ORDER BY version ASC`);
  return new Set(rows.map((row) => row.version));
}

async function runMigrations(client = pool) {
  const migrationsDir = path.join(__dirname, "migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));

  await ensureMigrationsTable(client);
  const applied = await getAppliedVersions(client);

  for (const file of files) {
    if (applied.has(file)) {
      continue;
    }

    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query(`INSERT INTO schema_migrations (version) VALUES ($1)`, [file]);
      await client.query("COMMIT");
      console.log(`[migrate] Applied migration: ${file}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
}

async function runMigrationsWithRetry({
  retries = 10,
  delayMs = 5000,
  client = pool,
} = {}) {
  let lastError;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      console.log(`[migrate] Attempt ${attempt}/${retries}`);
      await runMigrations(client);
      console.log("[migrate] Migrations complete");
      return;
    } catch (error) {
      lastError = error;
      console.error(`[migrate] Attempt ${attempt} failed:`, error.message);

      if (attempt < retries) {
        await sleep(delayMs);
      }
    }
  }

  throw lastError;
}

if (require.main === module) {
  runMigrationsWithRetry()
    .catch((error) => {
      console.error("[migrate] Migration failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await pool.end();
    });
}

module.exports = {
  ensureMigrationsTable,
  getAppliedVersions,
  runMigrations,
  runMigrationsWithRetry,
};
