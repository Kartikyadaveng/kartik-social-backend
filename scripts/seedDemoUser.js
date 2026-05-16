require("dotenv").config();

const bcrypt = require("bcryptjs");
const {
  pool,
  findUserByEmail,
  createUserRecord,
  createPlaceholderImage,
} = require("../db");

async function seedDemoUser() {
  const email = "demo@spark-platform.local";
  const existingUser = await findUserByEmail(email);

  if (existingUser) {
    console.log("Demo user already exists:", email);
    return;
  }

  await createUserRecord({
    username: "demo",
    email,
    password: await bcrypt.hash("demo1234", 12),
    displayName: "Demo User",
    bio: "Sample account for product demos and buyer testing.",
    avatar: createPlaceholderImage("DU", 30, 220),
    isOnline: false,
  });

  console.log("Demo user created:", email);
}

seedDemoUser()
  .catch((error) => {
    console.error("Failed to seed demo user:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
