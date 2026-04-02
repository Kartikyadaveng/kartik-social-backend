require("dotenv").config();
const express = require("express");
const bcrypt = require("bcryptjs");
const cors = require("cors");
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const {
  ensureDatabaseConnection,
  createPlaceholderImage,
  fetchUserById,
  fetchPublicUserById,
  findUserByEmail,
  userExists,
  markUserOnline,
  createUserRecord,
  updateUserProfile,
  getStories,
  getOnlineUsers,
  searchUsers,
  toggleFollow,
  getFeedPosts,
  getExplorePosts,
  searchPosts,
  getUserPosts,
  createPost,
  toggleLike,
  addComment,
  getThread,
  createMessage,
  getConversations,
} = require("./db");

const app = express();
const PORT = Number.parseInt(process.env.PORT || "5000", 10);
const API_BASE_URL = process.env.BACKEND_PUBLIC_URL || `http://localhost:${PORT}`;
const corsOrigins = (process.env.CORS_ORIGIN || process.env.FRONTEND_URL || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    if (!origin || corsOrigins.length === 0 || corsOrigins.includes(origin)) {
      callback(null, true);
      return;
    }

    callback(new Error("Blocked by CORS"));
  },
  credentials: false,
}));
app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

const uploadDir = path.join(__dirname, "uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => cb(null, `${Date.now()}-${file.originalname}`),
});

const upload = multer({ storage });
app.use("/uploads", express.static(uploadDir));

const messageStreams = new Map();

async function getUserFromToken(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader) return null;
  const token = authHeader.split(" ")[1];
  return fetchUserById(token);
}

async function getUserFromStreamToken(req) {
  const token = String(req.query.token || "").trim();
  if (!token) return null;
  return fetchPublicUserById(token);
}

async function requireAuth(req, res, next) {
  try {
    const user = await getUserFromToken(req);
    if (!user) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    req.user = user;
    return next();
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Authentication failed" });
  }
}

function addMessageStream(userId, stream) {
  if (!messageStreams.has(userId)) {
    messageStreams.set(userId, new Set());
  }
  messageStreams.get(userId).add(stream);
}

function removeMessageStream(userId, stream) {
  const streams = messageStreams.get(userId);
  if (!streams) return;
  streams.delete(stream);
  if (streams.size === 0) {
    messageStreams.delete(userId);
  }
}

function sendSseEvent(stream, event, payload) {
  stream.write(`event: ${event}\n`);
  stream.write(`data: ${JSON.stringify(payload)}\n\n`);
}

async function broadcastConversationUpdate(userId) {
  const streams = messageStreams.get(userId);
  if (!streams) return;
  const payload = await getConversations(userId);
  streams.forEach((stream) => sendSseEvent(stream, "conversations", payload));
}

async function broadcastMessageEvent(message) {
  const recipients = [message.sender._id, message.receiver._id];
  await Promise.all(
    recipients.map(async (userId) => {
      const streams = messageStreams.get(userId);
      if (streams) {
        streams.forEach((stream) => sendSseEvent(stream, "message", message));
      }
      await broadcastConversationUpdate(userId);
    })
  );
}

app.post("/api/auth/signup", async (req, res) => {
  try {
    const { username, email, password } = req.body;
    if (!username || !email || !password) {
      return res.status(400).json({ message: "Username, email and password are required" });
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const normalizedUsername = String(username).trim().toLowerCase();
    if (await userExists(normalizedUsername, normalizedEmail)) {
      return res.status(400).json({ message: "User already exists" });
    }

    const user = await createUserRecord({
      username: normalizedUsername,
      email: normalizedEmail,
      password: await bcrypt.hash(password, 12),
      displayName: String(username).trim(),
      bio: "New here. Setting up the profile.",
      avatar: createPlaceholderImage(String(username).trim(), 28, 345),
      isOnline: true,
    });

    return res.json({ token: user._id, user });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Signup failed" });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await findUserByEmail(String(email).toLowerCase().trim());
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(400).json({ message: "Invalid email or password" });
    }

    await markUserOnline(user._id);
    return res.json({ token: user._id, user: await fetchPublicUserById(user._id) });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Login failed" });
  }
});

app.get("/api/auth/me", requireAuth, async (req, res) => {
  res.json(await fetchPublicUserById(req.user._id));
});

app.put("/api/auth/profile", requireAuth, async (req, res) => {
  try {
    res.json(await updateUserProfile(req.user._id, req.body));
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Profile update failed" });
  }
});

app.get("/api/users/stories", requireAuth, async (req, res) => res.json(await getStories(req.user._id)));
app.get("/api/users/online", requireAuth, async (req, res) => res.json(await getOnlineUsers(req.user._id)));
app.get("/api/users/search", requireAuth, async (req, res) => {
  const queryText = String(req.query.q || "").trim();
  res.json(queryText ? await searchUsers(queryText) : []);
});
app.get("/api/users/:id", requireAuth, async (req, res) => {
  const profile = await fetchPublicUserById(req.params.id);
  if (!profile) return res.status(404).json({ message: "User not found" });
  res.json(profile);
});
app.post("/api/users/:id/follow", requireAuth, async (req, res) => {
  if (req.params.id === req.user._id) return res.status(400).json({ message: "You cannot follow yourself" });
  const target = await fetchPublicUserById(req.params.id);
  if (!target) return res.status(404).json({ message: "User not found" });
  res.json(await toggleFollow(req.user._id, req.params.id));
});

app.get("/api/posts/feed", requireAuth, async (req, res) => {
  const offset = Math.max(0, Number.parseInt(String(req.query.offset || "0"), 10) || 0);
  const limit = Math.max(1, Number.parseInt(String(req.query.limit || "2"), 10) || 2);
  res.json(await getFeedPosts(req.user._id, offset, limit));
});
app.get("/api/posts/explore", requireAuth, async (req, res) => {
  const offset = Math.max(0, Number.parseInt(String(req.query.offset || "0"), 10) || 0);
  const limit = Math.max(1, Number.parseInt(String(req.query.limit || "9"), 10) || 9);
  res.json(await getExplorePosts(offset, limit));
});
app.get("/api/posts/search", requireAuth, async (req, res) => res.json(await searchPosts(String(req.query.q || "").trim())));
app.get("/api/posts/mine", requireAuth, async (req, res) => res.json(await getUserPosts(req.user._id)));
app.get("/api/posts/user/:id", requireAuth, async (req, res) => res.json(await getUserPosts(req.params.id)));
app.post("/api/posts", requireAuth, upload.any(), async (req, res) => {
  try {
    const caption = String(req.body.caption || "").trim();
    const uploadedFiles = Array.isArray(req.files) ? req.files : [];
    const media = uploadedFiles.slice(0, 1).map((file) => ({
      url: `${API_BASE_URL}/uploads/${file.filename}`,
      type: file.mimetype.startsWith("video") ? "video" : "image",
    }));

    if (!caption && media.length === 0) {
      return res.status(400).json({ message: "Add a caption or media before posting" });
    }

    res.json(await createPost({ authorId: req.user._id, caption, media }));
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Post creation failed" });
  }
});
app.post("/api/posts/:id/like", requireAuth, async (req, res) => {
  const post = await toggleLike(req.params.id, req.user._id);
  if (!post) return res.status(404).json({ message: "Post not found" });
  res.json(post);
});
app.post("/api/posts/:id/comment", requireAuth, async (req, res) => {
  const text = String(req.body.text || "").trim();
  if (!text) return res.status(400).json({ message: "Comment text is required" });
  const post = await addComment(req.params.id, req.user._id, text);
  if (!post) return res.status(404).json({ message: "Post not found" });
  res.json(post);
});

app.get("/api/messages/conversations", requireAuth, async (req, res) => res.json(await getConversations(req.user._id)));
app.get("/api/messages/stream", async (req, res) => {
  const user = await getUserFromStreamToken(req);
  if (!user) return res.status(401).json({ message: "Unauthorized" });

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  addMessageStream(user._id, res);
  sendSseEvent(res, "connected", { ok: true });
  sendSseEvent(res, "conversations", await getConversations(user._id));

  const heartbeat = setInterval(() => {
    sendSseEvent(res, "heartbeat", { t: Date.now() });
  }, 20000);

  req.on("close", () => {
    clearInterval(heartbeat);
    removeMessageStream(user._id, res);
    res.end();
  });
});
app.get("/api/messages/:userId", requireAuth, async (req, res) => {
  const otherUser = await fetchPublicUserById(req.params.userId);
  if (!otherUser) return res.status(404).json({ message: "User not found" });
  const thread = await getThread(req.user._id, req.params.userId);
  await broadcastConversationUpdate(req.user._id);
  res.json(thread);
});
app.post("/api/messages/:userId", requireAuth, async (req, res) => {
  const otherUser = await fetchPublicUserById(req.params.userId);
  if (!otherUser) return res.status(404).json({ message: "User not found" });
  const text = String(req.body.text || "").trim();
  if (!text) return res.status(400).json({ message: "Message text is required" });
  const message = await createMessage(req.user._id, req.params.userId, text);
  await broadcastMessageEvent(message);
  res.json(message);
});

async function start() {
  try {
    await ensureDatabaseConnection();
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Backend running on ${API_BASE_URL}`);
    });
  } catch (error) {
    console.error("Failed to start backend:", error);
    process.exit(1);
  }
}

start();

