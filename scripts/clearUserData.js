require("dotenv").config();

const readline = require("readline/promises");
const { stdin, stdout } = require("process");
const { pool, AI_BOT_ALIAS_ID } = require("../db");
const { createLogger, resetAllUserData } = require("../resetUserData");

const REQUIRED_CONFIRMATION = "DELETE_ALL_DATA";
const logger = createLogger(
  (...args) => console.log(...args),
  (...args) => console.error(...args)
);

async function confirmDestructiveAction() {
  const rl = readline.createInterface({ input: stdin, output: stdout });

  try {
    const answer = await rl.question(
      `This will delete all user-generated data and Cloudinary media while preserving ${AI_BOT_ALIAS_ID}.\nType ${REQUIRED_CONFIRMATION} to continue: `
    );

    if (answer.trim() !== REQUIRED_CONFIRMATION) {
      throw new Error("Confirmation phrase did not match. Aborting.");
    }
  } finally {
    rl.close();
  }
}

async function main() {
  try {
    await confirmDestructiveAction();
    await resetAllUserData(logger);
  } catch (error) {
    logger.error("Cleanup script aborted.", error);
    process.exitCode = 1;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

main();
