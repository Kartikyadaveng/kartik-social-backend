require("dotenv").config();
const express = require("express");
const http = require("http");
const bcrypt = require("bcryptjs");
const { v2: cloudinary } = require("cloudinary");
const cors = require("cors");
const multer = require("multer");
const { Server } = require("socket.io");
const {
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
  createNotification,
  getNotifications,
  markNotificationRead,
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
} = require("./db");
const {
  generateOpenRouterReply,
  getOpenRouterApiKey,
  getOpenRouterModel,
} = require("./openrouter");
const {
  createLogger,
  deleteUserData,
  listAdminUsers,
  resetAllUserData,
} = require("./resetUserData");
const { runMigrationsWithRetry } = require("./migrate");

const app = express();
const server = http.createServer(app);
const PORT = Number.parseInt(process.env.PORT || "3000", 10);
const HOST = "0.0.0.0";
const DB_BOOT_RETRIES = Math.max(1, Number.parseInt(process.env.DB_BOOT_RETRIES || "20", 10));
const DB_BOOT_DELAY_MS = Math.max(1000, Number.parseInt(process.env.DB_BOOT_DELAY_MS || "5000", 10));
const cloudinaryApiKey = String(process.env.CLOUDINARY_KEY || process.env.CLOUDINARY_API_KEY || "").trim();
const cloudinaryConfigured = Boolean(
  process.env.CLOUDINARY_CLOUD_NAME &&
  cloudinaryApiKey &&
  process.env.CLOUDINARY_API_SECRET
);
const openRouterApiKey = getOpenRouterApiKey();
const configuredOpenRouterModel = getOpenRouterModel();
const adminSecret = String(process.env.ADMIN_SECRET || "").trim();
const missingCloudinaryEnvVars = [
  "CLOUDINARY_CLOUD_NAME",
  cloudinaryApiKey ? null : "CLOUDINARY_KEY",
  "CLOUDINARY_API_SECRET",
].filter(Boolean);

function normalizeOrigin(origin) {
  return String(origin || "").trim().replace(/\/+$/, "");
}

function expandPublicUrl(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) {
    return "";
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return normalizeOrigin(trimmed);
  }

  return normalizeOrigin(`https://${trimmed}`);
}

function parseAllowedOrigins(...values) {
  return Array.from(
    new Set(
      values
        .flatMap((value) => String(value || "").split(","))
        .map((origin) => expandPublicUrl(origin))
        .filter(Boolean)
    )
  );
}

const API_BASE_URL =
  expandPublicUrl(process.env.BACKEND_PUBLIC_URL) ||
  expandPublicUrl(process.env.RAILWAY_PUBLIC_DOMAIN) ||
  `http://localhost:${PORT}`;
const corsOrigins = parseAllowedOrigins(
  process.env.CORS_ORIGIN,
  process.env.FRONTEND_URL
);

function isAllowedOrigin(origin) {
  if (!origin || corsOrigins.length === 0) {
    return true;
  }

  return corsOrigins.includes(normalizeOrigin(origin));
}

if (cloudinaryConfigured) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: cloudinaryApiKey,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

const state = {
  ready: false,
  booting: false,
  lastError: null,
};

const io = new Server(server, {
  cors: {
    origin(origin, callback) {
      if (isAllowedOrigin(origin)) {
        callback(null, true);
        return;
      }

      callback(new Error("Blocked by CORS"));
    },
    credentials: false,
  },
});

app.set("trust proxy", 1);
app.use(cors({
  origin(origin, callback) {
    if (isAllowedOrigin(origin)) {
      callback(null, true);
      return;
    }

    callback(new Error("Blocked by CORS"));
  },
  credentials: false,
}));
app.use(express.json());

app.get("/health", (_req, res) => {
  res.status(200).json({
    ok: true,
    ready: state.ready,
    booting: state.booting,
    uptime: process.uptime(),
    database: state.ready ? "ready" : "starting",
    error: state.lastError ? state.lastError.message : null,
  });
});

app.get("/ready", (_req, res) => {
  const status = state.ready ? 200 : 503;
  res.status(status).json({
    ok: state.ready,
    booting: state.booting,
    error: state.lastError ? state.lastError.message : null,
  });
});

function requireReady(req, res, next) {
  if (state.ready) {
    return next();
  }

  return res.status(503).json({
    message: "Service is starting up. Please retry shortly.",
  });
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 100 * 1024 * 1024,
  },
});
const MAX_SOUND_SIZE_BYTES = 25 * 1024 * 1024;
const ALLOWED_SOUND_MIME_TYPES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/vnd.wave",
  "audio/aac",
  "audio/x-aac",
]);
app.use("/api", requireReady);

const messageStreams = new Map();
const userSockets = new Map();
const socketUsers = new Map();
const STORY_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
let storyCleanupTimer = null;

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function getOnlineUserIds() {
  return Array.from(userSockets.entries())
    .filter(([, socketIds]) => socketIds.size > 0)
    .map(([userId]) => userId);
}

function emitOnlineUsers() {
  io.emit("online-users", getOnlineUserIds());
}

async function registerSocketPresence(userId, socketId) {
  if (!userSockets.has(userId)) {
    userSockets.set(userId, new Set());
  }

  const sockets = userSockets.get(userId);
  const wasOffline = sockets.size === 0;
  sockets.add(socketId);
  socketUsers.set(socketId, userId);

  if (wasOffline) {
    await markUserOnline(userId);
  }

  emitOnlineUsers();
}

async function unregisterSocketPresence(socketId) {
  const userId = socketUsers.get(socketId);
  if (!userId) {
    return;
  }

  socketUsers.delete(socketId);
  const sockets = userSockets.get(userId);
  if (!sockets) {
    emitOnlineUsers();
    return;
  }

  sockets.delete(socketId);
  if (sockets.size === 0) {
    userSockets.delete(userId);
    await markUserOffline(userId);
  }

  emitOnlineUsers();
}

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

    req.user = {
      ...user,
      id: user._id || user.id,
    };
    return next();
  } catch (error) {
    console.error("[auth] Failed to authenticate request:", error);
    return res.status(500).json({ message: "Authentication failed" });
  }
}

async function checkBlocked(user1, user2) {
  return isBlockedBetween(user1, user2);
}

async function checkPrivateProfile(userId, viewerId) {
  return canViewPrivateProfile(userId, viewerId);
}

function requireNotBlocked(resolveTargetUserId) {
  return async (req, res, next) => {
    const targetUserId = String(resolveTargetUserId(req) || "").trim();
    if (!targetUserId) {
      return res.status(400).json({ message: "User id is required" });
    }
    if (await checkBlocked(req.user._id, targetUserId)) {
      return res.status(403).json({ message: "Profile unavailable" });
    }
    return next();
  };
}

function requirePrivateProfileAccess(resolveTargetUserId) {
  return async (req, res, next) => {
    const targetUserId = String(resolveTargetUserId(req) || "").trim();
    if (!targetUserId) {
      return res.status(400).json({ message: "User id is required" });
    }
    if (!(await checkPrivateProfile(targetUserId, req.user._id))) {
      return res.status(403).json({ message: "This account is private" });
    }
    return next();
  };
}

function isMultipartRequest(req) {
  return String(req.headers["content-type"] || "").toLowerCase().includes("multipart/form-data");
}

function inferCloudinaryResourceTypeFromUrl(url) {
  const normalized = String(url || "").toLowerCase();
  return normalized.includes("/video/") || normalized.match(/\.(mp4|mov|webm|m4v)(\?|$)/)
    ? "video"
    : "image";
}

function extractCloudinaryPublicId(url) {
  if (!url || !String(url).includes("res.cloudinary.com")) {
    return null;
  }

  const cleanUrl = String(url).split("?")[0];
  const uploadMarker = "/upload/";
  const uploadIndex = cleanUrl.indexOf(uploadMarker);
  if (uploadIndex === -1) {
    return null;
  }

  let path = cleanUrl.slice(uploadIndex + uploadMarker.length);
  path = path.replace(/^v\d+\//, "");
  const lastDotIndex = path.lastIndexOf(".");
  if (lastDotIndex !== -1) {
    path = path.slice(0, lastDotIndex);
  }

  return path || null;
}

function isAdminRequest(req) {
  const requestSecret = String(
    req.body?.adminSecret ||
    req.headers["x-admin-secret"] ||
    ""
  ).trim();

  return req.user?.role === "admin" || Boolean(adminSecret && requestSecret === adminSecret);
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

async function uploadFileToCloudinary(file, options = {}) {
  if (!cloudinaryConfigured) {
    throw new Error("Cloudinary is not configured");
  }

  const base64 = file.buffer.toString("base64");
  const dataUri = `data:${file.mimetype};base64,${base64}`;

  try {
    const result = await cloudinary.uploader.upload(dataUri, {
      folder: "spark-app/posts",
      resource_type: "auto",
      ...options,
    });

    return result;
  } catch (error) {
    console.error("[cloudinary] Upload failed:", {
      message: error?.message,
      http_code: error?.http_code,
      name: error?.name,
      error: error?.error || null,
      fullError: error,
    });
    throw error;
  }
}

function runSingleFileUpload(fieldName) {
  return (req, res) => new Promise((resolve, reject) => {
    upload.single(fieldName)(req, res, (error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}

async function broadcastConversationUpdate(userId) {
  const streams = messageStreams.get(userId);
  const payload = await getConversations(userId);
  if (streams) {
    streams.forEach((stream) => sendSseEvent(stream, "conversations", payload));
  }

  const sockets = userSockets.get(userId);
  if (sockets) {
    sockets.forEach((socketId) => {
      io.to(socketId).emit("chat:conversations", payload);
    });
  }
}

async function broadcastMessageEvent(message) {
  const recipients = [message.sender._id, message.receiver._id];
  await Promise.all(
    recipients.map(async (userId) => {
      const streams = messageStreams.get(userId);
      if (streams) {
        streams.forEach((stream) => sendSseEvent(stream, "message", message));
      }
      const sockets = userSockets.get(userId);
      if (sockets) {
        sockets.forEach((socketId) => {
          io.to(socketId).emit("chat:message", message);
          io.to(socketId).emit("new_message", message);
        });
      }
      await broadcastConversationUpdate(userId);
    })
  );
}

async function runStoryCleanup() {
  try {
    const removed = await cleanupExpiredStories();
    if (removed > 0) {
      console.log(`[stories] Cleaned up ${removed} expired stories`);
    }
  } catch (error) {
    console.error("[stories] Cleanup failed:", error);
  }
}

function emitChatTyping(toUserId, fromUserId, isTyping) {
  const sockets = userSockets.get(toUserId);
  if (!sockets) {
    return;
  }

  sockets.forEach((socketId) => {
    io.to(socketId).emit("chat:typing", {
      from: fromUserId,
      to: toUserId,
      isTyping,
    });
    io.to(socketId).emit("typing", {
      from: fromUserId,
      to: toUserId,
      isTyping,
    });
  });
}

async function createAiReplyMessage(userId, text) {
  const replyPrompt = [
    "You are a friendly AI assistant inside a social media app. Keep replies short and natural.",
    "",
    `User message: ${text}`,
  ].join("\n");

  try {
    const result = await generateOpenRouterReply(replyPrompt);
    return result.reply;
  } catch (error) {
    console.error("[ai-chat] AI reply failed:", {
      message: error?.message,
      statusCode: error?.statusCode,
      code: error?.code,
      model: configuredOpenRouterModel || null,
    });
    return "I hit a temporary issue. Try asking again in a moment.";
  }
}

async function handleAiChatReply(userId, messageText) {
  emitChatTyping(userId, AI_BOT_ALIAS_ID, true);

  try {
    await sleep(1400);
    const replyText = await createAiReplyMessage(userId, messageText);
    const replyMessage = await createMessage(AI_BOT_ALIAS_ID, userId, replyText);
    await broadcastMessageEvent(replyMessage);
    return replyMessage;
  } finally {
    emitChatTyping(userId, AI_BOT_ALIAS_ID, false);
  }
}

io.on("connection", (socket) => {
  socket.emit("online-users", getOnlineUserIds());

  socket.on("presence:join", async (userId) => {
    const normalizedUserId = String(userId || "").trim();
    if (!normalizedUserId) {
      return;
    }

    try {
      const user = await fetchPublicUserById(normalizedUserId);
      if (!user) {
        return;
      }

      await registerSocketPresence(normalizedUserId, socket.id);
    } catch (error) {
      console.error("[socket] Failed to register presence:", error);
    }
  });

  socket.on("chat:typing", ({ from, to, isTyping }) => {
    const fromUserId = String(from || "").trim();
    const toUserId = String(to || "").trim();
    if (!fromUserId || !toUserId) {
      return;
    }

    const sockets = userSockets.get(toUserId);
    if (!sockets) {
      return;
    }

    sockets.forEach((socketId) => {
      io.to(socketId).emit("chat:typing", {
        from: fromUserId,
        to: toUserId,
        isTyping: Boolean(isTyping),
      });
    });
  });

  socket.on("chat:send", async ({ from, to, text }) => {
    const fromUserId = String(from || "").trim();
    const toUserId = String(to || "").trim();
    const messageText = String(text || "").trim();

    if (!fromUserId || !toUserId || !messageText) {
      return;
    }

    try {
      const sender = await fetchPublicUserById(fromUserId);
      const receiver = await fetchPublicUserById(toUserId);
      if (!sender || !receiver) {
        return;
      }
      if (await checkBlocked(fromUserId, toUserId)) {
        return;
      }

      const message = await createMessage(fromUserId, toUserId, {
        text: messageText,
        isRequest: await isRestrictedBy(toUserId, fromUserId),
      });
      await broadcastMessageEvent(message);
      if (toUserId === AI_BOT_ALIAS_ID) {
        await handleAiChatReply(fromUserId, messageText);
      }
    } catch (error) {
      console.error("[socket] Failed to send chat message:", error);
    }
  });

  socket.on("chat:read", async ({ userId, otherUserId }) => {
    const readerId = String(userId || "").trim();
    const partnerId = String(otherUserId || "").trim();
    if (!readerId || !partnerId) {
      return;
    }

    try {
      const updatedCount = await markThreadRead(readerId, partnerId);
      if (updatedCount > 0) {
        const partnerSockets = userSockets.get(partnerId);
        if (partnerSockets) {
          partnerSockets.forEach((socketId) => {
            io.to(socketId).emit("chat:read", {
              userId: readerId,
              otherUserId: partnerId,
            });
          });
        }
      }

      await broadcastConversationUpdate(readerId);
      await broadcastConversationUpdate(partnerId);
    } catch (error) {
      console.error("[socket] Failed to mark chat thread as read:", error);
    }
  });

  socket.on("disconnect", () => {
    unregisterSocketPresence(socket.id).catch((error) => {
      console.error("[socket] Failed to unregister presence:", error);
    });
  });
});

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
    console.error("[auth] Signup failed:", error);
    return res.status(500).json({ message: error?.message || "Signup failed" });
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
    console.error("[auth] Login failed:", error);
    return res.status(500).json({ message: "Login failed" });
  }
});

app.get("/api/auth/me", requireAuth, async (req, res) => {
  res.json(await fetchPublicUserById(req.user._id));
});

async function handleProfileUpdate(req, res) {
  try {
    if (isMultipartRequest(req)) {
      await runSingleFileUpload("avatar")(req, res);
    }

    let avatarUrl =
      typeof req.body?.avatar === "string" && req.body.avatar.trim()
        ? req.body.avatar.trim()
        : null;

    if (req.file) {
      if (!req.file.mimetype.startsWith("image/")) {
        return res.status(400).json({ message: "Only image files can be used as profile pictures" });
      }

      const uploadedAvatar = await uploadFileToCloudinary(req.file, {
        folder: "spark-app/avatars",
        resource_type: "image",
      });
      avatarUrl = uploadedAvatar?.secure_url || avatarUrl;
    }

    return res.json(await updateUserProfile(req.user._id, {
      username: req.body?.username,
      displayName: req.body?.displayName,
      bio: req.body?.bio,
      avatar: avatarUrl,
      isPrivate: typeof req.body?.isPrivate === "boolean"
        ? req.body.isPrivate
        : String(req.body?.isPrivate || "").trim() === "true"
          ? true
          : String(req.body?.isPrivate || "").trim() === "false"
            ? false
            : undefined,
    }));
  } catch (error) {
    console.error("[profile] Update failed:", error);
    return res.status(error?.statusCode || 500).json({ message: error?.message || "Profile update failed" });
  }
}

app.put("/api/auth/profile", requireAuth, handleProfileUpdate);
app.get("/api/users/me", requireAuth, async (req, res) => {
  const profile = await getUserProfileSummary(req.user._id, req.user._id);
  if (!profile) {
    return res.status(404).json({ message: "User not found" });
  }

  return res.json(profile);
});
app.put("/api/users/me", requireAuth, handleProfileUpdate);
app.put("/api/users/change-password", requireAuth, async (req, res) => {
  try {
    const oldPassword = String(req.body?.oldPassword || "");
    const newPassword = String(req.body?.newPassword || "");

    if (!oldPassword || !newPassword) {
      return res.status(400).json({ message: "Old password and new password are required" });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ message: "New password must be at least 6 characters" });
    }

    if (!(await bcrypt.compare(oldPassword, req.user.password))) {
      return res.status(400).json({ message: "Current password is incorrect" });
    }

    await updateUserPassword(req.user._id, await bcrypt.hash(newPassword, 12));
    return res.json({ success: true, message: "Password updated successfully" });
  } catch (error) {
    console.error("[profile] Change password failed:", error);
    return res.status(500).json({ message: "Password update failed" });
  }
});

app.delete("/api/auth/me", requireAuth, async (req, res) => {
  try {
    const deleted = await deleteUserAccount(req.user._id);
    if (!deleted) {
      return res.status(404).json({ message: "User not found" });
    }

    const sockets = userSockets.get(req.user._id);
    if (sockets) {
      sockets.forEach((socketId) => {
        socketUsers.delete(socketId);
      });
      userSockets.delete(req.user._id);
      emitOnlineUsers();
    }

    return res.json({ ok: true });
  } catch (error) {
    console.error("[auth] Account deletion failed:", error);
    return res.status(500).json({ message: "Account deletion failed" });
  }
});

app.get("/api/users/stories", requireAuth, async (req, res) => res.json(await getStories(req.user._id)));
app.get("/api/users/online", requireAuth, async (req, res) => res.json(await getOnlineUsers(req.user._id)));
app.get("/api/users/search", requireAuth, async (req, res) => {
  const queryText = String(req.query.q || "").trim();
  res.json(queryText ? await searchUsers(queryText, req.user._id) : []);
});
app.get("/api/users/me/posts", requireAuth, async (req, res) => res.json(await getUserPosts(req.user._id, req.user._id)));
app.get("/api/users/me/comments", requireAuth, async (req, res) => res.json(await getUserComments(req.user._id, req.user._id)));
app.get("/api/users/me/likes", requireAuth, async (req, res) => res.json(await getLikedPosts(req.user._id, req.user._id)));
app.get("/api/users/me/followers", requireAuth, async (req, res) => res.json(await getFollowersList(req.user._id)));
app.get("/api/users/me/following", requireAuth, async (req, res) => res.json(await getFollowingList(req.user._id)));
app.get(
  "/api/users/:id/posts",
  requireAuth,
  requireNotBlocked((req) => req.params.id),
  requirePrivateProfileAccess((req) => req.params.id),
  async (req, res) => {
  res.json(await getUserPosts(req.params.id, req.user._id));
  }
);
app.get(
  "/api/users/:id/reels",
  requireAuth,
  requireNotBlocked((req) => req.params.id),
  requirePrivateProfileAccess((req) => req.params.id),
  async (req, res) => {
    res.json(await getUserReels(req.params.id, req.user._id));
  }
);
app.get(
  "/api/users/:id/followers",
  requireAuth,
  requireNotBlocked((req) => req.params.id),
  requirePrivateProfileAccess((req) => req.params.id),
  async (req, res) => {
  res.json(await getFollowersList(req.params.id));
  }
);
app.get(
  "/api/users/:id/following",
  requireAuth,
  requireNotBlocked((req) => req.params.id),
  requirePrivateProfileAccess((req) => req.params.id),
  async (req, res) => {
    res.json(await getFollowingList(req.params.id));
  }
);
app.get("/api/users/blocked", requireAuth, async (req, res) => {
  res.json(await getBlockedUsers(req.user._id));
});
app.get("/api/users/:id", requireAuth, async (req, res) => {
  if (await isBlocked(req.params.id, req.user._id)) {
    return res.status(403).json({ message: "Profile unavailable" });
  }
  const profile = await getUserProfileSummary(req.params.id, req.user._id);
  if (!profile) return res.status(404).json({ message: "User not found" });
  res.json(profile);
});
app.post("/api/users/:id/follow", requireAuth, async (req, res) => {
  if (req.params.id === req.user._id) return res.status(400).json({ message: "You cannot follow yourself" });
  if (await checkBlocked(req.user._id, req.params.id)) {
    return res.status(403).json({ message: "You cannot follow this user" });
  }
  const target = await fetchPublicUserById(req.params.id);
  if (!target) return res.status(404).json({ message: "User not found" });
  const result = await toggleFollow(req.user._id, req.params.id);
  res.json(result.profile);
});
app.post("/api/users/block/:id", requireAuth, async (req, res) => {
  if (req.params.id === req.user._id) return res.status(400).json({ message: "You cannot block yourself" });
  const target = await fetchPublicUserById(req.params.id);
  if (!target) return res.status(404).json({ message: "User not found" });
  await blockUser(req.user._id, req.params.id);
  res.json({ success: true });
});
app.delete("/api/users/block/:id", requireAuth, async (req, res) => {
  await unblockUser(req.user._id, req.params.id);
  res.json({ success: true });
});
app.post("/api/users/restrict/:id", requireAuth, async (req, res) => {
  if (req.params.id === req.user._id) return res.status(400).json({ message: "You cannot restrict yourself" });
  const target = await fetchPublicUserById(req.params.id);
  if (!target) return res.status(404).json({ message: "User not found" });
  await restrictUser(req.user._id, req.params.id);
  res.json({ success: true });
});
app.delete("/api/users/restrict/:id", requireAuth, async (req, res) => {
  await unrestrictUser(req.user._id, req.params.id);
  res.json({ success: true });
});

app.get("/api/posts/feed", requireAuth, async (req, res) => {
  const offset = Math.max(0, Number.parseInt(String(req.query.offset || "0"), 10) || 0);
  const limit = Math.max(1, Number.parseInt(String(req.query.limit || "2"), 10) || 2);
  res.json(await getFeedPosts(req.user._id, offset, limit));
});
app.get("/api/posts/explore", requireAuth, async (req, res) => {
  const offset = Math.max(0, Number.parseInt(String(req.query.offset || "0"), 10) || 0);
  const limit = Math.max(1, Number.parseInt(String(req.query.limit || "9"), 10) || 9);
  res.json(await getExplorePosts(offset, limit, req.user._id));
});
app.get("/api/reels", requireAuth, async (req, res) => {
  const offset = Math.max(0, Number.parseInt(String(req.query.offset || "0"), 10) || 0);
  const limit = Math.max(1, Number.parseInt(String(req.query.limit || "4"), 10) || 4);
  res.json(await getReelsPosts(offset, limit, req.user._id));
});
app.get("/api/posts/reels", requireAuth, async (req, res) => {
  const offset = Math.max(0, Number.parseInt(String(req.query.offset || "0"), 10) || 0);
  const limit = Math.max(1, Number.parseInt(String(req.query.limit || "4"), 10) || 4);
  res.json(await getReelsPosts(offset, limit, req.user._id));
});
app.get("/api/posts/search", requireAuth, async (req, res) => res.json(await searchPosts(String(req.query.q || "").trim(), req.user._id)));
app.get("/api/sounds", requireAuth, async (_req, res) => {
  res.json(await listSounds());
});
async function handleAdminSoundUpload(req, res) {
  if (!isAdminRequest(req)) {
    return res.status(403).json({ message: "Admin access required" });
  }

  try {
    await runSingleFileUpload("audio")(req, res);

    if (!req.file) {
      return res.status(400).json({ message: "Sound file is required" });
    }

    if (!ALLOWED_SOUND_MIME_TYPES.has(String(req.file.mimetype || "").toLowerCase())) {
      return res.status(400).json({ message: "Only MP3, WAV, and AAC files are supported" });
    }

    if (req.file.size > MAX_SOUND_SIZE_BYTES) {
      return res.status(400).json({ message: "Sound files must be 25MB or smaller" });
    }

    const title = String(req.body?.title || "").trim();
    if (!title) {
      return res.status(400).json({ message: "Sound title is required" });
    }

    const uploadedAudio = await uploadFileToCloudinary(req.file, {
      folder: "spark-app/sounds",
      resource_type: "video",
    });

    const sound = await createSound({
      title,
      audioUrl: uploadedAudio?.secure_url,
      duration: uploadedAudio?.duration || 0,
    });

    return res.status(201).json({ success: true, sound });
  } catch (error) {
    console.error("[sounds] Create failed:", error);
    if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({ message: "Sound files must be 25MB or smaller" });
    }

    return res.status(error?.statusCode || 500).json({ message: error?.message || "Sound upload failed" });
  }
}
app.post("/api/sounds", requireAuth, handleAdminSoundUpload);
app.post("/api/admin/sounds", requireAuth, handleAdminSoundUpload);
app.post("/api/admin/reset", requireAuth, async (req, res) => {
  if (!isAdminRequest(req)) {
    return res.status(403).json({ message: "Admin access required" });
  }

  if (String(req.body?.confirm || "").trim() !== "DELETE_ALL_DATA") {
    return res.status(400).json({ message: "Confirmation phrase is invalid" });
  }

  try {
    const logger = createLogger(
      (message, details) => console.log(message, details),
      (message, details) => console.error(message, details)
    );
    await resetAllUserData(logger);
    return res.json({ success: true, message: "All user data deleted" });
  } catch (error) {
    console.error("[admin] Reset failed:", error);
    return res.status(500).json({ message: "Reset failed. Check server logs for details." });
  }
});
app.get("/api/admin/users", requireAuth, async (req, res) => {
  if (!isAdminRequest(req)) {
    return res.status(403).json({ message: "Admin access required" });
  }

  try {
    return res.json(await listAdminUsers());
  } catch (error) {
    console.error("[admin] Failed to list users:", error);
    return res.status(500).json({ message: "Failed to load users" });
  }
});
app.delete("/api/admin/users/:id", requireAuth, async (req, res) => {
  if (!isAdminRequest(req)) {
    return res.status(403).json({ message: "Admin access required" });
  }

  if (req.params.id === AI_BOT_ALIAS_ID) {
    return res.status(400).json({ message: "AI assistant cannot be deleted" });
  }

  try {
    const logger = createLogger(
      (message, details) => console.log(message, details),
      (message, details) => console.error(message, details)
    );
    await deleteUserData(req.params.id, logger);
    return res.json({ success: true, message: "User and all data deleted" });
  } catch (error) {
    console.error("[admin] Failed to delete user:", error);
    return res.status(error?.statusCode || 500).json({
      message: error?.message || "Failed to delete user",
    });
  }
});
app.put("/api/admin/users/:id/verify", requireAuth, async (req, res) => {
  if (!isAdminRequest(req)) {
    return res.status(403).json({ message: "Admin access required" });
  }

  try {
    const requestedValue = req.body?.isVerified;
    const currentUser = await fetchPublicUserById(req.params.id);
    if (!currentUser) {
      return res.status(404).json({ message: "User not found" });
    }

    const nextValue =
      typeof requestedValue === "boolean"
        ? requestedValue
        : !Boolean(currentUser.isVerified);

    const updatedUser = await setUserVerified(req.params.id, nextValue);
    return res.json(updatedUser);
  } catch (error) {
    console.error("[admin] Failed to toggle verification:", error);
    return res.status(error?.statusCode || 500).json({
      message: error?.message || "Verification update failed",
    });
  }
});
app.post("/api/ai/chat", requireAuth, async (req, res) => {
  const configuredModel = getOpenRouterModel();

  try {
    const mode = String(req.body?.mode || "chat").trim();
    const input = String(req.body?.message || req.body?.input || "").trim();

    if (!input) {
      return res.status(400).json({ message: "AI message is required" });
    }

    let prompt = input;
    if (mode === "caption") {
      prompt = `Write 3 concise Instagram caption options for this idea:\n\n${input}\n\nReturn plain text as 3 numbered options.`;
    } else if (mode === "hashtags") {
      prompt = `Generate 20 relevant social media hashtags for this idea:\n\n${input}\n\nReturn plain text hashtags in one line.`;
    } else {
      prompt = `You are an assistant inside a social app. Respond clearly and concisely.\n\nUser: ${input}`;
    }

    const result = await generateOpenRouterReply(prompt);
    return res.json({
      reply: result.reply,
      text: result.reply,
      model: result.model,
    });
  } catch (error) {
    console.error("[ai] Chat failed:", {
      message: error?.message,
      statusCode: error?.statusCode,
      code: error?.code,
      configured: Boolean(getOpenRouterApiKey()),
      model: configuredModel || null,
      cause: error?.cause || null,
    });
    return res.status(error?.statusCode || 500).json({
      message: error?.message || "AI request failed",
      configured: Boolean(getOpenRouterApiKey()),
      model: configuredModel || null,
      provider: "openrouter",
    });
  }
});
app.post("/api/ai/generate-image", requireAuth, async (req, res) => {
  try {
    const prompt = String(req.body?.prompt || "").trim();

    if (!prompt) {
      return res.status(400).json({ message: "Image prompt is required" });
    }

    const encodedPrompt = encodeURIComponent(prompt);
    const imageUrl = `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1024&height=1024&nologo=true&enhance=true`;

    return res.json({ imageUrl });
  } catch (error) {
    console.error("[ai-image] Generation failed:", error);
    return res.status(500).json({ message: error?.message || "Image generation failed" });
  }
});
app.post("/api/ai/generate-bio", requireAuth, async (req, res) => {
  try {
    const name = String(req.body?.name || "").trim();
    const interests = String(req.body?.interests || "").trim();
    const tone = String(req.body?.tone || "").trim();

    if (!interests) {
      return res.status(400).json({ message: "Interests are required" });
    }

    if (!tone) {
      return res.status(400).json({ message: "Tone is required" });
    }

    const prompt = `Generate a short Instagram bio.
Name: ${name || "Not provided"}
Interests: ${interests}
Tone: ${tone}

Rules:
- Max 2 lines
- Use emojis
- Make it catchy and modern
- Return only the bio text`;

    const result = await generateOpenRouterReply(prompt);
    return res.json({ bio: result.reply });
  } catch (error) {
    console.error("[ai-bio] Generation failed:", error);
    return res.status(error?.statusCode || 500).json({
      message: error?.message || "Bio generation failed",
    });
  }
});
app.get("/api/posts/mine", requireAuth, async (req, res) => res.json(await getUserPosts(req.user._id, req.user._id)));
app.get("/api/posts/user/:id", requireAuth, async (req, res) => {
  if (await checkBlocked(req.user._id, req.params.id)) {
    return res.status(403).json({ message: "Profile unavailable" });
  }
  if (!(await checkPrivateProfile(req.params.id, req.user._id))) {
    return res.status(403).json({ message: "This account is private" });
  }
  return res.json(await getUserPosts(req.params.id, req.user._id));
});
app.post("/api/posts", requireAuth, upload.any(), async (req, res) => {
  try {
    const caption = String(req.body.caption || "").trim();
    const uploadedFiles = Array.isArray(req.files) ? req.files : [];
    const media = [];

    if (uploadedFiles.length > 0) {
      const uploadedAsset = await uploadFileToCloudinary(uploadedFiles[0]);
      media.push({
        url: uploadedAsset.secure_url,
        type: uploadedFiles[0].mimetype.startsWith("video") ? "video" : "image",
      });
    }

    if (!caption && media.length === 0) {
      return res.status(400).json({ message: "Add a caption or media before posting" });
    }

    const createdPost = await createPost({ authorId: req.user._id, caption, media });
    res.json(createdPost);
  } catch (error) {
    console.error("[posts] Create failed:", error);
    res.status(500).json({ message: error?.message || "Post creation failed" });
  }
});
app.post("/api/reels", requireAuth, async (req, res) => {
  try {
    await runSingleFileUpload("video")(req, res);

    if (!cloudinaryConfigured) {
      console.error("[reels] Missing Cloudinary env vars:", missingCloudinaryEnvVars);
      return res.status(500).json({
        message: "Cloudinary configuration is missing on the server",
        details: missingCloudinaryEnvVars.length > 0
          ? `Missing env vars: ${missingCloudinaryEnvVars.join(", ")}`
          : null,
      });
    }

    if (!req.file) {
      return res.status(400).json({
        message: "Reel video is required",
        details: "Expected multipart/form-data with the file field named \"video\".",
      });
    }

    if (!req.file.mimetype.startsWith("video/")) {
      return res.status(400).json({ message: "Only video files can be uploaded as reels" });
    }

    const caption = String(req.body.caption || "").trim();
    const soundId = String(req.body?.soundId || "").trim() || null;
    const uploadedAsset = await uploadFileToCloudinary(req.file, {
      folder: "spark-app/reels",
      resource_type: "video",
    });

    if (!uploadedAsset?.secure_url) {
      return res.status(502).json({
        message: "Cloudinary upload did not return a usable video URL",
      });
    }

    const createdReel = await createPost({
      authorId: req.user._id,
      caption,
      soundId,
      media: [
        {
          url: uploadedAsset.secure_url,
          type: "video",
        },
      ],
    });

    return res.json(createdReel);
  } catch (error) {
    if (error instanceof multer.MulterError) {
      console.error("[reels] Multer error:", {
        code: error.code,
        message: error.message,
        field: error.field,
      });

      return res.status(400).json({
        message: error.code === "LIMIT_FILE_SIZE"
          ? "Video file is too large. Max upload size is 100MB."
          : "Reel upload validation failed",
        details: error.message,
      });
    }

    console.error("[reels] Create failed:", {
      message: error?.message,
      stack: error?.stack,
      cloudinary: error?.error || null,
      fullError: error,
    });

    return res.status(error?.http_code || 500).json({
      message: error?.message || "Reel upload failed",
      details: error?.error?.message || error?.error?.error?.message || null,
    });
  }
});
app.post("/api/reactions", requireAuth, async (req, res) => {
  try {
    const type = String(req.body?.type || "").trim();
    const summary = await addOrUpdateReaction({
      userId: req.user._id,
      postId: req.body?.postId,
      reelId: req.body?.reelId,
      kind: req.body?.kind,
      type,
    });

    return res.json(summary);
  } catch (error) {
    console.error("[reactions] Upsert failed:", error);
    return res.status(error?.statusCode || 500).json({
      message: error?.message || "Reaction update failed",
    });
  }
});
app.delete("/api/reactions", requireAuth, async (req, res) => {
  try {
    const summary = await removeReaction({
      userId: req.user._id,
      postId: req.body?.postId,
      reelId: req.body?.reelId,
      kind: req.body?.kind,
    });

    return res.json(summary);
  } catch (error) {
    console.error("[reactions] Delete failed:", error);
    return res.status(error?.statusCode || 500).json({
      message: error?.message || "Reaction removal failed",
    });
  }
});
app.get("/api/reactions/:contentId", requireAuth, async (req, res) => {
  try {
    const summary = await getReactionDetails(
      req.params.contentId,
      String(req.query.kind || "").trim() || null,
      req.user._id
    );

    return res.json(summary);
  } catch (error) {
    console.error("[reactions] Read failed:", error);
    return res.status(error?.statusCode || 500).json({
      message: error?.message || "Reaction lookup failed",
    });
  }
});
app.delete("/api/posts/:id", requireAuth, async (req, res) => {
  try {
    const result = await deletePost(req.params.id, req.user._id);

    if (!result.ok) {
      if (result.reason === "not_found") {
        return res.status(404).json({ message: "Post not found" });
      }

      if (result.reason === "forbidden") {
        return res.status(403).json({ message: "You can only delete your own posts" });
      }
    }

    return res.json({ ok: true });
  } catch (error) {
    console.error("[posts] Delete failed:", error);
    return res.status(500).json({ message: "Post deletion failed" });
  }
});
app.delete("/api/reels/:id", requireAuth, async (req, res) => {
  try {
    const reel = await getPostDeletionDetails(req.params.id);

    if (!reel || !Array.isArray(reel.media) || !reel.media.some((item) => item?.type === "video")) {
      return res.status(404).json({ message: "Reel not found" });
    }

    if (reel.authorId !== req.user._id) {
      return res.status(403).json({ message: "You can only delete your own reels" });
    }

    const result = await deletePost(req.params.id, req.user._id);
    if (!result.ok) {
      if (result.reason === "not_found") {
        return res.status(404).json({ message: "Reel not found" });
      }

      if (result.reason === "forbidden") {
        return res.status(403).json({ message: "You can only delete your own reels" });
      }
    }

    const videoUrls = reel.media
      .filter((item) => item?.type === "video" && item?.url)
      .map((item) => item.url);

    await Promise.all(
      videoUrls.map(async (url) => {
        const publicId = extractCloudinaryPublicId(url);
        if (!publicId || !cloudinaryConfigured) {
          return;
        }

        try {
          await cloudinary.uploader.destroy(publicId, {
            resource_type: inferCloudinaryResourceTypeFromUrl(url),
            invalidate: true,
          });
        } catch (issue) {
          console.error("[reels] Cloudinary delete failed:", { publicId, issue });
        }
      })
    );

    return res.json({ success: true, message: "Reel deleted successfully" });
  } catch (error) {
    console.error("[reels] Delete failed:", error);
    return res.status(500).json({ message: "Reel deletion failed" });
  }
});
app.post("/api/posts/:id/like", requireAuth, async (req, res) => {
  const post = await toggleLike(req.params.id, req.user._id);
  if (!post) return res.status(404).json({ message: "Post not found" });
  res.json(post);
});
app.post("/api/posts/:id/comment", requireAuth, async (req, res) => {
  try {
    const text = String(req.body.text || "").trim();
    if (!text) return res.status(400).json({ message: "Comment text is required" });
    const post = await addComment(req.params.id, req.user._id, text);
    if (!post) return res.status(404).json({ message: "Post not found" });
    res.json(post);
  } catch (error) {
    return res.status(error?.statusCode || 500).json({ message: error?.message || "Comment failed" });
  }
});

app.get("/api/notifications", requireAuth, async (req, res) => {
  try {
    res.json({ success: true, data: await getNotifications(req.user._id) });
  } catch (error) {
    console.error("[notifications] Read failed:", error);
    res.status(500).json({ message: "Couldn't load notifications" });
  }
});

app.post("/api/notifications", requireAuth, async (req, res) => {
  try {
    const userId = String(req.body?.userId || "").trim();
    const senderId = String(req.body?.senderId || req.user._id).trim();
    const type = String(req.body?.type || "").trim();
    const postId = String(req.body?.postId || "").trim() || null;
    const reelId = String(req.body?.reelId || "").trim() || null;

    if (!userId || !type) {
      return res.status(400).json({ message: "userId and type are required" });
    }

    res.json({ success: true, data: await createNotification({
      userId,
      senderId,
      type,
      postId,
      reelId,
    }) });
  } catch (error) {
    console.error("[notifications] Create failed:", error);
    res.status(error?.statusCode || 500).json({
      message: error?.message || "Couldn't create notification",
    });
  }
});

app.get("/api/posts/:id", requireAuth, async (req, res) => {
  const post = await getSinglePost(req.params.id, req.user._id);
  if (!post) return res.status(404).json({ message: "Post not found" });
  res.json({ success: true, data: post });
});

app.patch("/api/notifications/:id/read", requireAuth, async (req, res) => {
  try {
    const notification = await markNotificationRead(req.params.id, req.user._id);
    if (!notification) {
      return res.status(404).json({ message: "Notification not found" });
    }

    res.json({ success: true, data: notification });
  } catch (error) {
    console.error("[notifications] Read update failed:", error);
    res.status(500).json({ message: "Couldn't update notification" });
  }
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
  if (await checkBlocked(req.user._id, req.params.userId)) {
    return res.status(403).json({ message: "Messaging unavailable" });
  }
  const otherUser = await fetchPublicUserById(req.params.userId);
  if (!otherUser) return res.status(404).json({ message: "User not found" });
  const thread = await getThread(req.user._id, req.params.userId);
  await broadcastConversationUpdate(req.user._id);
  res.json(thread);
});
app.post("/api/messages/:userId", requireAuth, async (req, res) => {
  if (await checkBlocked(req.user._id, req.params.userId)) {
    return res.status(403).json({ message: "Messaging unavailable" });
  }
  const otherUser = await fetchPublicUserById(req.params.userId);
  if (!otherUser) return res.status(404).json({ message: "User not found" });
  const text = String(req.body.text || "").trim();
  if (!text) return res.status(400).json({ message: "Message text is required" });
  const message = await createMessage(req.user._id, req.params.userId, {
    text,
    isRequest: await isRestrictedBy(req.params.userId, req.user._id),
  });
  await broadcastMessageEvent(message);
  if (req.params.userId === AI_BOT_ALIAS_ID) {
    await handleAiChatReply(req.user._id, text);
  }
  res.json(message);
});
app.post("/api/messages/share", requireAuth, async (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const { receiverId, postId, reelId } = req.body || {};
    const normalizedReceiverId = String(receiverId || "").trim();
    const normalizedPostId = String(postId || "").trim() || null;
    const normalizedReelId = String(reelId || "").trim() || null;

    if (!normalizedReceiverId) {
      return res.status(400).json({ error: "receiverId is required" });
    }

    if ((normalizedPostId && normalizedReelId) || (!normalizedPostId && !normalizedReelId)) {
      return res.status(400).json({ error: "Provide either postId or reelId" });
    }

    const otherUser = await fetchPublicUserById(normalizedReceiverId);
    if (!otherUser) {
      return res.status(404).json({ error: "User not found" });
    }
    if (await checkBlocked(req.user._id, normalizedReceiverId)) {
      return res.status(403).json({ error: "Messaging unavailable" });
    }

    const content = await getSinglePost(normalizedPostId || normalizedReelId, req.user.id);
    if (!content) {
      return res.status(404).json({ error: normalizedPostId ? "Post not found" : "Reel not found" });
    }

    const isVideoContent = content.media.some((item) => item?.type === "video");
    if (normalizedPostId && isVideoContent) {
      return res.status(400).json({ error: "That item must be shared as a reel" });
    }

    if (normalizedReelId && !isVideoContent) {
      return res.status(400).json({ error: "That item must be shared as a post" });
    }

    const message = await createMessage(req.user.id, normalizedReceiverId, {
      postId: normalizedPostId,
      reelId: normalizedReelId,
      isRequest: await isRestrictedBy(normalizedReceiverId, req.user._id),
    });
    await broadcastMessageEvent(message);

    return res.json({ success: true, data: message });
  } catch (err) {
    console.error(" SHARE ERROR:", err);
    return res.status(500).json({ error: err.message });
  }
});


// Stories routes
app.get('/api/stories', requireAuth, async (req, res) => {
  try {
    const stories = await getActiveStories(req.user._id);
    res.json(stories);
  } catch (err) {
    console.error('[stories] Error fetching active stories:', err);
    res.status(500).json({ error: 'Failed to fetch stories' });
  }
});

app.get('/api/stories/:userId', requireAuth, async (req, res) => {
  try {
    const userStories = await getUserStories(req.params.userId, req.user._id);
    res.json(userStories || { user: null, stories: [], hasUnseen: false });
  } catch (err) {
    console.error('[stories] Error fetching user stories:', err);
    res.status(500).json({ error: 'Failed to fetch user stories' });
  }
});

app.post('/api/stories', requireAuth, upload.single('media'), async (req, res) => {
  try {
    const mediaUrlFromBody = String(req.body?.media_url || "").trim();

    if (!req.user || !req.user.id) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    if (mediaUrlFromBody) {
      const inferredMediaType = inferCloudinaryResourceTypeFromUrl(mediaUrlFromBody);
      const story = await createStory(req.user.id, mediaUrlFromBody, inferredMediaType);
      return res.json({ success: true, story });
    }

    if (!req.file) {
      return res.status(400).json({ error: 'media_url required' });
    }

    if (!cloudinaryConfigured) {
      return res.status(500).json({
        error: "Cloudinary configuration is missing on the server",
      });
    }

    const isVideo = req.file.mimetype.startsWith('video/');
    const mediaType = isVideo ? 'video' : 'image';

    const uploadedAsset = await uploadFileToCloudinary(req.file, {
      folder: "spark-app/stories",
      resource_type: isVideo ? "video" : "image",
    });

    const story = await createStory(req.user.id, uploadedAsset.secure_url, mediaType);
    res.json({ success: true, story });
  } catch (err) {
    console.error(" STORY ERROR:", err);
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/stories/:id', requireAuth, async (req, res) => {
  try {
    const deleted = await deleteStory(req.params.id, req.user._id);
    if (!deleted) {
      return res.status(404).json({ error: 'Story not found or not owned by you' });
    }
    res.json({ success: true });
  } catch (err) {
    console.error('[stories] Error deleting story:', err);
    res.status(500).json({ error: 'Failed to delete story' });
  }
});

app.post('/api/stories/:id/view', requireAuth, async (req, res) => {
  try {
    await addStoryView(req.params.id, req.user._id);
    res.json({ success: true });
  } catch (err) {
    console.error('[stories] Error marking story as viewed:', err);
    res.status(500).json({ error: 'Failed to mark story as viewed' });
  }
});

app.get('/api/stories/:id/viewers', requireAuth, async (req, res) => {
  try {
    const viewers = await getStoryViewers(req.params.id, req.user._id);
    res.json(viewers);
  } catch (err) {
    console.error('[stories] Error fetching story viewers:', err);
    res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to fetch viewers' });
  }
});

async function bootstrapDatabase() {
  state.booting = true;
  state.ready = false;
  state.lastError = null;

  for (let attempt = 1; attempt <= DB_BOOT_RETRIES; attempt += 1) {
    try {
      console.log(`[startup] Database bootstrap attempt ${attempt}/${DB_BOOT_RETRIES}`);
      await ensureDatabaseConnection();
      await runMigrationsWithRetry({ retries: 1 });
      await ensureAiBotUser();
      state.ready = true;
      state.booting = false;
      state.lastError = null;
      await runStoryCleanup();
      if (storyCleanupTimer) {
        clearInterval(storyCleanupTimer);
      }
      storyCleanupTimer = setInterval(() => {
        runStoryCleanup().catch(() => undefined);
      }, STORY_CLEANUP_INTERVAL_MS);
      console.log("[startup] Database connection established and migrations completed");
      return;
    } catch (error) {
      state.lastError = error;
      console.error(`[startup] Bootstrap attempt ${attempt} failed:`, error);

      if (attempt < DB_BOOT_RETRIES) {
        await new Promise((resolve) => {
          setTimeout(resolve, DB_BOOT_DELAY_MS);
        });
      }
    }
  }

  state.booting = false;
  console.error("[startup] Exhausted database bootstrap retries. Service will stay up and report unhealthy until the next restart.");
}

async function start() {
  console.log("[startup] Starting backend", {
    port: PORT,
    host: HOST,
    apiBaseUrl: API_BASE_URL,
    hasDatabaseUrl: Boolean(process.env.DATABASE_URL),
    cloudinaryConfigured,
    openRouterConfigured: Boolean(openRouterApiKey),
    openRouterModel: configuredOpenRouterModel || null,
    missingCloudinaryEnvVars,
    corsOrigins: corsOrigins.length > 0 ? corsOrigins : ["*"],
  });

  server.listen(PORT, HOST, () => {
    console.log(`[startup] HTTP server listening on ${HOST}:${PORT}`);
  });

  bootstrapDatabase().catch((error) => {
    state.ready = false;
    state.booting = false;
    state.lastError = error;
    console.error("[startup] Unhandled bootstrap failure:", error);
  });
}

process.on("unhandledRejection", (error) => {
  console.error("[process] Unhandled promise rejection:", error);
});

process.on("uncaughtException", (error) => {
  console.error("[process] Uncaught exception:", error);
});

start();
