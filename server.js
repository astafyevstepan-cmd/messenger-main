require("dotenv").config();
const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const nodemailer = require("nodemailer");
const { v4: uuidv4 } = require("uuid");
const { Server } = require("socket.io");
const db = require("./db");
const botEngine = require("./bots");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const JWT_SECRET = process.env.JWT_SECRET || "super-secret-dev-key-change-me";
const PORT = process.env.PORT || 3000;

const AVATAR_COLORS = ["#e17076", "#7bc862", "#6ec9cb", "#faa774", "#a695e7", "#54cbe1", "#ff9fb0", "#f7b955"];

/* ---------------- БЕЗОПАСНОСТЬ / ЗАЩИТА ОТ ЗЛОУПОТРЕБЛЕНИЙ ---------------- */

app.set("trust proxy", 1);

app.use(
  helmet({
    contentSecurityPolicy: false,
  })
);

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "300kb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));
app.use(cookieParser());

const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Слишком много запросов. Попробуйте через минуту." },
});
app.use("/api/", generalLimiter);

// Проверка живости для хостинга (Render health check)
app.get("/api/health", (req, res) => res.json({ ok: true }));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Слишком много попыток входа. Попробуйте позже." },
});

const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Слишком много запросов на восстановление пароля. Попробуйте позже." },
});

const uploadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Слишком много загрузок. Подождите немного." },
});

app.use(express.static(path.join(__dirname, "public")));

/* ---------------- ЗАГРУЗКА ФАЙЛОВ (аватарки, медиа в чат) ---------------- */

const UPLOAD_DIR = process.env.DATA_DIR
  ? path.join(path.resolve(process.env.DATA_DIR), "uploads")
  : path.join(__dirname, "public", "uploads");
const AVATAR_DIR = path.join(UPLOAD_DIR, "avatars");
const MEDIA_DIR = path.join(UPLOAD_DIR, "media");
const BACKGROUND_DIR = path.join(UPLOAD_DIR, "backgrounds");
[UPLOAD_DIR, AVATAR_DIR, MEDIA_DIR, BACKGROUND_DIR].forEach(d => {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

/* На Render с постоянным диском загрузки лежат вне public — отдаём их отдельно */
app.use("/uploads", express.static(UPLOAD_DIR));

/* Удаляет файл из public/uploads по URL вида /uploads/... (безопасно, только внутри uploads) */
function removeUploadByUrl(url) {
  if (!url || typeof url !== "string") return;
  const rel = url.replace(/^\/?uploads\//, "").replace(/\.\./g, "").replace(/^\/+/, "");
  const full = path.join(UPLOAD_DIR, rel);
  if (!full.startsWith(UPLOAD_DIR)) return;
  try {
    if (fs.existsSync(full)) fs.unlinkSync(full);
  } catch (e) {}
}

/* Полностью удаляет аккаунт и связанные данные */
function deleteUserAccount(userId) {
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
  if (!user) return false;

  // Боты, которыми владел пользователь — удаляем вместе с историей
  const ownedBots = db
    .prepare("SELECT id FROM users WHERE is_bot = 1 AND bot_owner_id = ?")
    .all(userId)
    .map(r => r.id);
  ownedBots.forEach(botId => botEngine.stop(botId));

  // Файлы, которые станут ненужными после удаления сообщений и групп
  const mediaUrls = db
    .prepare("SELECT media_url FROM messages WHERE from_user = ? AND media_url IS NOT NULL")
    .all(userId)
    .map(r => r.media_url);
  const ownedGroupAvatars = db
    .prepare("SELECT avatar_url FROM groups WHERE created_by = ? AND avatar_url IS NOT NULL")
    .all(userId)
    .map(r => r.avatar_url);
  const backgroundUrls = db
    .prepare(
      "SELECT url FROM chat_backgrounds WHERE user_id = ? OR chat_key IN (SELECT 'g:' || id FROM groups WHERE created_by = ?)"
    )
    .all(userId, userId)
    .map(r => r.url);

  const tx = db.transaction(() => {
    // Настройки чатов, где состоял пользователь (пока сообщения и группы ещё существуют)
    db.prepare("DELETE FROM chat_settings WHERE updated_by = ?").run(userId);
    db.prepare(
      "DELETE FROM chat_settings WHERE chat_key IN (SELECT 'u:' || MIN(from_user, to_user) || ':' || MAX(from_user, to_user) FROM messages WHERE group_id IS NULL AND (from_user = ? OR to_user = ?))"
    ).run(userId, userId);
    db.prepare("DELETE FROM chat_settings WHERE chat_key IN (SELECT 'g:' || id FROM groups WHERE created_by = ?)").run(userId);

    // Боты пользователя
    for (const botId of ownedBots) {
      db.prepare(
        "DELETE FROM message_reactions WHERE message_id IN (SELECT id FROM messages WHERE from_user = ? OR to_user = ?)"
      ).run(botId, botId);
      db.prepare(
        "DELETE FROM poll_votes WHERE message_id IN (SELECT id FROM messages WHERE from_user = ? OR to_user = ?)"
      ).run(botId, botId);
      db.prepare(
        "DELETE FROM polls WHERE message_id IN (SELECT id FROM messages WHERE from_user = ? OR to_user = ?)"
      ).run(botId, botId);
      db.prepare(
        "DELETE FROM pinned_messages WHERE message_id IN (SELECT id FROM messages WHERE from_user = ? OR to_user = ?)"
      ).run(botId, botId);
      db.prepare("DELETE FROM bot_updates WHERE bot_id = ?").run(botId);
      db.prepare("DELETE FROM bot_callback_queries WHERE bot_id = ?").run(botId);
      db.prepare("DELETE FROM messages WHERE from_user = ? OR to_user = ?").run(botId, botId);
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(botId);
      db.prepare("DELETE FROM users WHERE id = ?").run(botId);
    }

    // Группы, которыми владел пользователь — удаляем целиком
    const ownedGroups = db.prepare("SELECT id FROM groups WHERE created_by = ?").all(userId);
    for (const g of ownedGroups) {
      const msgIds = db.prepare("SELECT id FROM messages WHERE group_id = ?").all(g.id);
      msgIds.forEach(m => {
        db.prepare("DELETE FROM group_message_deletes WHERE message_id = ?").run(m.id);
        db.prepare("DELETE FROM message_reactions WHERE message_id = ?").run(m.id);
        db.prepare("DELETE FROM poll_votes WHERE message_id = ?").run(m.id);
        db.prepare("DELETE FROM polls WHERE message_id = ?").run(m.id);
      });
      db.prepare("DELETE FROM messages WHERE group_id = ?").run(g.id);
      db.prepare("DELETE FROM pinned_messages WHERE chat_key = ?").run("g:" + g.id);
      db.prepare("DELETE FROM chat_backgrounds WHERE chat_key = ?").run("g:" + g.id);
      db.prepare("DELETE FROM group_members WHERE group_id = ?").run(g.id);
      db.prepare("DELETE FROM groups WHERE id = ?").run(g.id);
    }

    // Сообщения пользователя в чужих группах и в личных чатах
    const authored = db.prepare("SELECT id FROM messages WHERE from_user = ?").all(userId);
    authored.forEach(m => {
      db.prepare("DELETE FROM group_message_deletes WHERE message_id = ?").run(m.id);
      db.prepare("DELETE FROM message_reactions WHERE message_id = ?").run(m.id);
      db.prepare("DELETE FROM poll_votes WHERE message_id = ?").run(m.id);
      db.prepare("DELETE FROM polls WHERE message_id = ?").run(m.id);
    });

    db.prepare(
      "DELETE FROM message_reactions WHERE message_id IN (SELECT id FROM messages WHERE from_user = ? OR to_user = ?)"
    ).run(userId, userId);
    db.prepare(
      "DELETE FROM poll_votes WHERE message_id IN (SELECT id FROM messages WHERE from_user = ? OR to_user = ?)"
    ).run(userId, userId);
    db.prepare(
      "DELETE FROM polls WHERE message_id IN (SELECT id FROM messages WHERE from_user = ? OR to_user = ?)"
    ).run(userId, userId);
    db.prepare(
      "DELETE FROM pinned_messages WHERE message_id IN (SELECT id FROM messages WHERE from_user = ? OR to_user = ?)"
    ).run(userId, userId);

    const privatePinRows = db.prepare("SELECT chat_key FROM pinned_messages WHERE chat_key LIKE 'u:%'").all();
    privatePinRows.forEach(p => {
      const parts = p.chat_key.split(":");
      if (parts[1] === String(userId) || parts[2] === String(userId)) {
        db.prepare("DELETE FROM pinned_messages WHERE chat_key = ?").run(p.chat_key);
      }
    });

    db.prepare("DELETE FROM messages WHERE from_user = ? OR to_user = ?").run(userId, userId);
    db.prepare("DELETE FROM group_message_deletes WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM group_members WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM calls WHERE from_user = ? OR to_user = ?").run(userId, userId);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM message_reactions WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM poll_votes WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM bot_callback_queries WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM message_trash WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM scheduled_messages WHERE from_user = ?").run(userId);
    db.prepare("DELETE FROM chat_backgrounds WHERE user_id = ?").run(userId);
    db.prepare(
      "DELETE FROM chat_backgrounds WHERE chat_key IN (SELECT 'g:' || id FROM groups WHERE created_by = ?)"
    ).run(userId);
    db.prepare("DELETE FROM vobla_memory WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM vobla_profile WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM users WHERE id = ?").run(userId);
  });
  tx();

  ownedBots.forEach(botId => botEngine.removeRuntime(botId));

  removeUploadByUrl(user.avatar_url);
  for (const url of new Set(mediaUrls)) removeUploadByUrl(url);
  for (const url of new Set(ownedGroupAvatars)) removeUploadByUrl(url);
  for (const url of new Set(backgroundUrls)) removeUploadByUrl(url);
  return true;
}

const avatarStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, AVATAR_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `avatar_${req.user.id}_${Date.now()}${ext}`);
  },
});
const avatarUpload = multer({
  storage: avatarStorage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 МБ
  fileFilter: (req, file, cb) => {
    const allowed = /\.(jpe?g|png|gif|webp)$/i;
    const ok = allowed.test(file.originalname) && /^image\//.test(file.mimetype);
    cb(ok ? null : new Error("Разрешены только изображения (jpg, png, gif, webp)"), ok);
  },
});

const mediaStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, MEDIA_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `media_${uuidv4()}${ext}`);
  },
});
const mediaUpload = multer({
  storage: mediaStorage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 МБ
  fileFilter: (req, file, cb) => {
    // Разрешены файлы любых форматов
    cb(null, true);
  },
});

// Папка: до 100 файлов, каждый до 50 МБ
const folderUpload = multer({
  storage: mediaStorage,
  limits: { fileSize: 50 * 1024 * 1024, files: 100 },
  fileFilter: (req, file, cb) => cb(null, true),
});

const groupAvatarStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, AVATAR_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `group_${req.params.id}_${Date.now()}${ext}`);
  },
});
const groupAvatarUpload = multer({
  storage: groupAvatarStorage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 МБ
  fileFilter: (req, file, cb) => {
    const allowed = /\.(jpe?g|png|gif|webp)$/i;
    const ok = allowed.test(file.originalname) && /^image\//.test(file.mimetype);
    cb(ok ? null : new Error("Разрешены только изображения (jpg, png, gif, webp)"), ok);
  },
});

const backgroundStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, BACKGROUND_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `bg_${req.user.id}_${Date.now()}_${crypto.randomBytes(4).toString("hex")}${ext}`);
  },
});
const backgroundUpload = multer({
  storage: backgroundStorage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 МБ
  fileFilter: (req, file, cb) => {
    const allowed = /\.(jpe?g|png|gif|webp)$/i;
    const ok = allowed.test(file.originalname) && /^image\//.test(file.mimetype);
    cb(ok ? null : new Error("Разрешены только изображения (jpg, png, gif, webp)"), ok);
  },
});

/* ---------------- ГРУППЫ: ХЕЛПЕРЫ ---------------- */
function isGroupMember(groupId, userId) {
  return !!db.prepare("SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?").get(groupId, userId);
}

function getGroupRole(groupId, userId) {
  const row = db.prepare("SELECT role FROM group_members WHERE group_id = ? AND user_id = ?").get(groupId, userId);
  return row ? row.role : null;
}

function groupMemberIds(groupId) {
  return db.prepare("SELECT user_id FROM group_members WHERE group_id = ?").all(groupId).map(r => r.user_id);
}

function groupToPublic(g) {
  return {
    id: g.id,
    name: g.name,
    displayName: g.name,
    color: g.color,
    avatarUrl: g.avatar_url || null,
    createdBy: g.created_by,
  };
}

function notifyGroupsChanged(userIds) {
  [...new Set(userIds)].forEach(uid => {
    (onlineUsers.get(uid) || []).forEach(sid => io.to(sid).emit("groups_changed"));
  });
}

function emitToGroup(groupId, event, payload) {
  groupMemberIds(groupId).forEach(uid => {
    (onlineUsers.get(uid) || []).forEach(sid => io.to(sid).emit(event, payload));
  });
}

function getMediaType(filename, mimetype) {
  const ext = path.extname(filename).toLowerCase();
  const mt = (mimetype || "").toLowerCase();
  if (
    [".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".svg", ".avif", ".tif", ".tiff", ".heic", ".heif", ".ico"].includes(ext) ||
    mt.startsWith("image/")
  )
    return "image";
  if (
    [".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v", ".3gp", ".ogv", ".ts", ".flv", ".wmv", ".mpeg", ".mpg"].includes(ext) ||
    mt.startsWith("video/")
  )
    return "video";
  if (
    [".mp3", ".wav", ".ogg", ".oga", ".m4a", ".flac", ".aac", ".opus", ".wma"].includes(ext) ||
    mt.startsWith("audio/")
  )
    return "audio";
  return "file";
}

/* Метаданные медиа: голосовая волна или содержимое папки */
function parseMediaMeta(value) {
  if (!value) return null;
  if (typeof value === "object") return value;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (e) {
    return null;
  }
}

function normalizeMediaMeta(value) {
  if (!value) return null;
  let obj = value;
  if (typeof obj === "string") {
    if (obj.length > 64000) return null;
    try {
      obj = JSON.parse(obj);
    } catch (e) {
      return null;
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;

  const out = {};
  if (obj.voice === true) out.voice = true;
  if (Number.isFinite(Number(obj.duration))) {
    out.duration = Math.max(0, Math.min(Number(obj.duration), 6 * 60 * 60));
  }
  if (Array.isArray(obj.peaks)) {
    out.peaks = obj.peaks.slice(0, 128).map(p => Math.max(0, Math.min(1, Number(p) || 0)));
  }
  if (obj.width) out.width = Math.max(0, Math.min(20000, Number(obj.width) || 0));
  if (obj.height) out.height = Math.max(0, Math.min(20000, Number(obj.height) || 0));
  if (Array.isArray(obj.files)) {
    out.files = obj.files
      .slice(0, 100)
      .filter(f => f && typeof f.url === "string" && f.url.startsWith("/uploads/media/"))
      .map(f => ({
        name: String(f.name || "Файл").slice(0, 180),
        url: f.url,
        size: Math.max(0, Number(f.size) || 0),
        type: String(f.type || "file").slice(0, 20),
      }));
  }

  if (!Object.keys(out).length) return null;
  if (JSON.stringify(out).length > 64000) return null;
  return out;
}

/* ---------------- АВТОУДАЛЕНИЕ, КОРЗИНА, ОТЛОЖЕННЫЕ ---------------- */

const AUTO_DELETE_ALLOWED = new Set([0, 60, 3600, 86400, 604800, 2592000]);

function chatKeyForPrivate(a, b) {
  return "u:" + Math.min(a, b) + ":" + Math.max(a, b);
}

function parseChatKey(key) {
  const match = String(key || "").match(/^([ug]):(\d+)(?::(\d+))?$/);
  if (!match) return null;
  if (match[1] === "g") return { type: "group", groupId: parseInt(match[2], 10) };
  return {
    type: "user",
    a: parseInt(match[2], 10),
    b: parseInt(match[3], 10),
  };
}

function canAccessChatKey(key, userId) {
  const parsed = parseChatKey(key);
  if (!parsed) return false;
  if (parsed.type === "group") return isGroupMember(parsed.groupId, userId);
  return parsed.a === userId || parsed.b === userId;
}

function chatAutoDeleteSeconds(key) {
  const row = db.prepare("SELECT auto_delete_seconds FROM chat_settings WHERE chat_key = ?").get(key);
  return row ? Math.max(0, parseInt(row.auto_delete_seconds, 10) || 0) : 0;
}

function chatBackgroundUrl(key, userId) {
  const row = db
    .prepare("SELECT url FROM chat_backgrounds WHERE user_id = ? AND chat_key = ?")
    .get(userId, key);
  return row ? row.url : null;
}

function chatDeleteAt(key, now = Date.now()) {
  const ttl = chatAutoDeleteSeconds(key);
  return ttl > 0 ? now + ttl * 1000 : null;
}

function messagePurgedFor(messageId, userId) {
  return !!db
    .prepare("SELECT 1 FROM message_trash WHERE message_id = ? AND user_id = ? AND scope = 'me'")
    .get(messageId, userId);
}

function saveMessageToTrash(msg, userId, scope) {
  if (!msg) return;
  const chatKey = messageChatKey(msg);
  const snapshot = messageToPublic(msg, userId);
  snapshot.chatKey = chatKey;
  snapshot.chatTitle = chatDisplayNameFor(chatKey, userId);
  snapshot.deletedScope = scope;
  db.prepare(
    `INSERT INTO message_trash (user_id, message_id, chat_key, scope, snapshot, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, message_id) DO UPDATE SET
       chat_key = excluded.chat_key,
       scope = excluded.scope,
       snapshot = excluded.snapshot,
       created_at = excluded.created_at`
  ).run(userId, msg.id, chatKey, scope, JSON.stringify(snapshot), Date.now());
  emitToUser(userId, "trash_changed", {});
}

function trashRowToPublic(row) {
  let snapshot = {};
  try {
    snapshot = JSON.parse(row.snapshot) || {};
  } catch (e) {
    snapshot = {};
  }
  return {
    id: row.id,
    messageId: row.message_id,
    chatKey: row.chat_key,
    scope: row.scope,
    createdAt: row.created_at,
    message: snapshot,
  };
}

function restoreTrashRow(row, userId) {
  const original = db.prepare("SELECT * FROM messages WHERE id = ?").get(row.message_id);
  const snapshot = (() => {
    try {
      return JSON.parse(row.snapshot) || {};
    } catch (e) {
      return {};
    }
  })();

  if (original) {
    if (!canAccessMessage(original, userId)) return { error: 403 };

    if (row.scope === "everyone") {
      if (original.group_id) {
        const role = getGroupRole(original.group_id, userId);
        if (original.from_user !== userId && role !== "owner") return { error: 403 };
      } else if (original.from_user !== userId) {
        return { error: 403 };
      }
      db.transaction(() => {
        db.prepare("UPDATE messages SET deleted_for_everyone = 0 WHERE id = ?").run(original.id);
        db.prepare("DELETE FROM group_message_deletes WHERE message_id = ?").run(original.id);
      })();
    } else {
      if (original.group_id) {
        db.prepare("DELETE FROM group_message_deletes WHERE message_id = ? AND user_id = ?").run(
          original.id,
          userId
        );
      } else if (original.from_user === userId) {
        db.prepare("UPDATE messages SET deleted_for_sender = 0 WHERE id = ?").run(original.id);
      } else if (original.to_user === userId) {
        db.prepare("UPDATE messages SET deleted_for_receiver = 0 WHERE id = ?").run(original.id);
      }
    }

    const fresh = db.prepare("SELECT * FROM messages WHERE id = ?").get(original.id);
    const restored = messageToPublic(fresh, userId);
    const targets = row.scope === "everyone" ? chatParticipantIds(fresh) : [userId];
    targets.forEach(uid => emitToUser(uid, "message_restored", { message: messageToPublic(fresh, uid) }));
    return { message: restored, chatKey: messageChatKey(fresh) };
  }

  // Оригинал уже удалён безвозвратно (например, по таймеру автоудаления).
  if (row.scope !== "everyone") return { error: 410 };

  const parsed = parseChatKey(row.chat_key);
  if (!parsed) return { error: 400 };
  if (!canAccessChatKey(row.chat_key, userId)) return { error: 403 };

  const now = Date.now();
  const text = String(snapshot.text || "").slice(0, 2000);
  const type = snapshot.type || "text";
  const mediaUrl = snapshot.mediaUrl || null;
  const mediaName = snapshot.mediaName || null;
  const meta = snapshot.mediaMeta || null;
  const deleteAt = chatDeleteAt(row.chat_key, now);

  let info;
  if (parsed.type === "group") {
    info = db
      .prepare(
        "INSERT INTO messages (from_user, to_user, text, type, media_url, media_name, created_at, read, group_id, media_meta, delete_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)"
      )
      .run(userId, userId, text, type, mediaUrl, mediaName, now, parsed.groupId, meta ? JSON.stringify(meta) : null, deleteAt);
  } else {
    const toId = parsed.a === userId ? parsed.b : parsed.a;
    info = db
      .prepare(
        "INSERT INTO messages (from_user, to_user, text, type, media_url, media_name, created_at, read, media_meta, delete_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .run(userId, toId, text, type, mediaUrl, mediaName, now, toId === userId ? 1 : 0, meta ? JSON.stringify(meta) : null, deleteAt);
  }

  const fresh = db.prepare("SELECT * FROM messages WHERE id = ?").get(info.lastInsertRowid);
  chatParticipantIds(fresh).forEach(uid => emitToUser(uid, "new_message", messageToPublic(fresh, uid)));
  return { message: messageToPublic(fresh, userId), chatKey: row.chat_key };
}

function chatDisplayNameFor(key, userId) {
  const parsed = parseChatKey(key);
  if (!parsed) return "Чат";
  if (parsed.type === "group") {
    const group = db.prepare("SELECT name FROM groups WHERE id = ?").get(parsed.groupId);
    return group ? group.name : "Группа";
  }
  const otherId = parsed.a === userId ? parsed.b : parsed.a;
  if (otherId === userId) return "Избранное";
  const other = db.prepare("SELECT display_name FROM users WHERE id = ?").get(otherId);
  return other ? other.display_name : "Личный чат";
}

function chatUserIdsForKey(key) {
  const parsed = parseChatKey(key);
  if (!parsed) return [];
  if (parsed.type === "group") return groupMemberIds(parsed.groupId);
  return [...new Set([parsed.a, parsed.b])];
}

function emitChatRefresh(key, userIds) {
  (userIds || chatUserIdsForKey(key)).forEach(uid =>
    emitToUser(uid, "chat_refresh", { chatKey: key })
  );
}

function removeMediaIfUnused(url, exceptMessageId) {
  if (!url) return;
  const used = db
    .prepare("SELECT 1 FROM messages WHERE media_url = ? AND id <> ? LIMIT 1")
    .get(url, exceptMessageId || 0);
  if (used) return;
  const queued = db.prepare("SELECT 1 FROM scheduled_messages WHERE media_url = ? LIMIT 1").get(url);
  if (queued) return;
  removeUploadByUrl(url);
}

/* ---------------- ОТЛОЖЕННЫЕ СООБЩЕНИЯ / АВТОУДАЛЕНИЕ ---------------- */

function deliverScheduledMessage(item) {
  const fromId = parseInt(item.from_user, 10);
  const gid = item.group_id ? parseInt(item.group_id, 10) : null;
  const toId = item.to_user ? parseInt(item.to_user, 10) : null;
  if (!gid && !toId) return "permanent";
  if (gid) {
    if (!isGroupMember(gid, fromId)) return "permanent";
  } else {
    const target = db.prepare("SELECT id FROM users WHERE id = ?").get(toId);
    if (!target) return "permanent";
  }

  const now = Date.now();
  const type = item.type || "text";
  const meta = normalizeMediaMeta(item.media_meta);
  const text = String(item.text || "").slice(0, 2000);
  const mediaUrl = item.media_url || null;
  const mediaName = item.media_name || null;
  const replyToId = item.reply_to || null;
  const deleteAt = chatDeleteAt(gid ? "g:" + gid : chatKeyForPrivate(fromId, toId), now);

  let info;
  if (gid) {
    info = db
      .prepare(
        "INSERT INTO messages (from_user, to_user, text, type, media_url, media_name, created_at, read, reply_to, group_id, media_meta, delete_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)"
      )
      .run(fromId, fromId, text, type, mediaUrl, mediaName, now, replyToId, gid, meta ? JSON.stringify(meta) : null, deleteAt);
  } else {
    info = db
      .prepare(
        "INSERT INTO messages (from_user, to_user, text, type, media_url, media_name, created_at, read, reply_to, media_meta, delete_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .run(fromId, toId, text, type, mediaUrl, mediaName, now, toId === fromId ? 1 : 0, replyToId, meta ? JSON.stringify(meta) : null, deleteAt);
  }

  const fresh = db.prepare("SELECT * FROM messages WHERE id = ?").get(info.lastInsertRowid);
  if (!fresh) return "permanent";
  const chatKey = messageChatKey(fresh);
  if (gid) {
    emitToGroup(gid, "new_message", messageToPublic(fresh, fromId));
  } else {
    chatParticipantIds(fresh).forEach(uid =>
      emitToUser(uid, "new_message", messageToPublic(fresh, uid))
    );
  }
  emitToUser(fromId, "scheduled_changed", { chatKey, deliveredId: fresh.id });
  return "delivered";
}

function expireDueMessages(now) {
  const rows = db
    .prepare(
      "SELECT * FROM messages WHERE delete_at IS NOT NULL AND delete_at <= ? ORDER BY delete_at LIMIT 200"
    )
    .all(now);
  if (!rows.length) return;

  const byChat = new Map();
  const files = new Set();
  rows.forEach(row => {
    const key = messageChatKey(row);
    if (!byChat.has(key)) byChat.set(key, []);
    byChat.get(key).push(row.id);
    if (row.media_url) files.add(row.media_url);
  });

  db.transaction(() => {
    rows.forEach(row => {
      db.prepare("DELETE FROM message_reactions WHERE message_id = ?").run(row.id);
      db.prepare("DELETE FROM poll_votes WHERE message_id = ?").run(row.id);
      db.prepare("DELETE FROM polls WHERE message_id = ?").run(row.id);
      db.prepare("DELETE FROM pinned_messages WHERE message_id = ?").run(row.id);
      db.prepare("DELETE FROM group_message_deletes WHERE message_id = ?").run(row.id);
      db.prepare("DELETE FROM messages WHERE id = ?").run(row.id);
    });
  })();

  files.forEach(url => removeMediaIfUnused(url));

  byChat.forEach((ids, key) => {
    chatUserIdsForKey(key).forEach(uid =>
      emitToUser(uid, "messages_expired", { chatKey: key, ids })
    );
  });
}

function runMaintenance() {
  try {
    const now = Date.now();
    expireDueMessages(now);

    const due = db
      .prepare("SELECT * FROM scheduled_messages WHERE send_at <= ? ORDER BY send_at LIMIT 50")
      .all(now);
    due.forEach(item => {
      let status = "retry";
      try {
        status = deliverScheduledMessage(item);
      } catch (err) {
        console.error("scheduled delivery error:", err);
      }
      if (status === "delivered" || status === "permanent") {
        db.prepare("DELETE FROM scheduled_messages WHERE id = ?").run(item.id);
        emitToUser(item.from_user, "scheduled_changed", {});
      } else {
        db.prepare("UPDATE scheduled_messages SET send_at = ? WHERE id = ?").run(now + 60000, item.id);
      }
    });
  } catch (err) {
    console.error("maintenance error:", err);
  }
}

function startMaintenance() {
  runMaintenance();
  const timer = setInterval(runMaintenance, 2000);
  if (timer.unref) timer.unref();
}

/* ---------------- EMAIL (восстановление пароля) ---------------- */

let mailTransporter = null;
if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
  mailTransporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || "587", 10),
    secure: process.env.SMTP_PORT === "465",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
}

async function sendResetEmail(toEmail, resetLink) {
  if (!mailTransporter) {
    console.log("\n========== EMAIL НЕ НАСТРОЕН (SMTP) ==========");
    console.log(`Ссылка для сброса пароля для ${toEmail}:`);
    console.log(resetLink);
    console.log("================================================\n");
    return;
  }
  await mailTransporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: toEmail,
    subject: "Восстановление пароля — Messenger",
    html: `
      <div style="font-family:sans-serif;max-width:480px;margin:0 auto;">
        <h2>Восстановление пароля</h2>
        <p>Вы (или кто-то другой) запросили сброс пароля для вашего аккаунта в Messenger.</p>
        <p><a href="${resetLink}" style="display:inline-block;padding:12px 20px;background:#3a6da0;color:#fff;text-decoration:none;border-radius:8px;">Задать новый пароль</a></p>
        <p style="color:#888;font-size:13px;">Ссылка действительна 1 час. Если вы не запрашивали это — просто проигнорируйте это письмо, пароль останется прежним.</p>
      </div>
    `,
  });
}

/* ---------------- AUTH HELPERS ---------------- */
function signToken(user, extra = {}) {
  return jwt.sign(Object.assign({ id: user.id, username: user.username }, extra), JWT_SECRET, {
    expiresIn: "30d",
    // Уникальный ID токена: без него два входа в одну секунду давали одинаковый JWT
    jwtid: uuidv4(),
  });
}

function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

function getRequestToken(req) {
  const headerToken = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  return headerToken || req.cookies?.token || "";
}

function normalizeIp(ip) {
  if (!ip) return "";
  return String(ip).replace(/^::ffff:/, "");
}

/* Создаёт запись сеанса для токена (или возвращает существующую).
   Нужно и для старых токенов, выданных до появления списка устройств. */
function ensureSession(token, payload, ip, userAgent) {
  const tokenHash = hashToken(token);
  let session = db.prepare("SELECT * FROM sessions WHERE token_hash = ?").get(tokenHash);
  if (session) return session;

  const now = Date.now();
  const normalizedIp = normalizeIp(ip);
  const ua = String(userAgent || "").slice(0, 500);

  // Админский вход в чужой аккаунт несёт постоянный sid: повторные заходы
  // с того же устройства обновляют одну запись, а не плодят новые.
  if (payload.sid) {
    const existing = db
      .prepare("SELECT * FROM sessions WHERE id = ? AND user_id = ?")
      .get(payload.sid, payload.id);
    if (existing) {
      db.prepare(
        "UPDATE sessions SET token_hash = ?, ip = ?, user_agent = ?, last_seen_at = ? WHERE id = ?"
      ).run(tokenHash, normalizedIp, ua, now, existing.id);
      return db.prepare("SELECT * FROM sessions WHERE id = ?").get(existing.id);
    }
  }

  const id = payload.sid || uuidv4();
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, ip, user_agent, created_at, last_seen_at, revoked, impersonated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(id, payload.id, tokenHash, normalizedIp, ua, now, now, payload.impersonatedBy || null);
  return db.prepare("SELECT * FROM sessions WHERE id = ?").get(id);
}

/* Простое «человеческое» описание устройства по User-Agent */
function describeUserAgent(ua) {
  ua = String(ua || "");
  let browser = "Браузер";
  if (/Edg\//.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/.test(ua)) browser = "Opera";
  else if (/YaBrowser/.test(ua)) browser = "Яндекс.Браузер";
  else if (/Firefox\//.test(ua)) browser = "Firefox";
  else if (/Chrome\//.test(ua)) browser = "Chrome";
  else if (/Safari\//.test(ua)) browser = "Safari";
  else if (/curl|node|python|axios|okhttp/i.test(ua)) browser = "Приложение";

  let os = "";
  if (/Windows/.test(ua)) os = "Windows";
  else if (/Android/.test(ua)) os = "Android";
  else if (/iPhone|iPad|iPod/.test(ua)) os = "iOS";
  else if (/Mac OS X/.test(ua)) os = "macOS";
  else if (/Linux/.test(ua)) os = "Linux";

  let type = "desktop";
  if (/iPad|Tablet/.test(ua)) type = "tablet";
  else if (/Android|iPhone|iPod|Mobile/.test(ua)) type = "mobile";

  return { browser, os, type };
}

function authMiddleware(req, res, next) {
  // Заголовок важнее cookie: это позволяет переключаться на токен другого
  // аккаунта (режим администратора), не завися от старой cookie.
  const token = getRequestToken(req);
  if (!token) return res.status(401).json({ error: "Не авторизован" });
  try {
    const payload = jwt.verify(token, JWT_SECRET);

    const dbUser = db.prepare("SELECT id FROM users WHERE id = ? AND is_bot = 0").get(payload.id);
    if (!dbUser) return res.status(401).json({ error: "Аккаунт не найден" });

    const session = ensureSession(token, payload, req.ip, req.headers["user-agent"]);
    if (session.revoked) {
      return res.status(401).json({ error: "Сеанс завершён. Войдите снова" });
    }
    if (session.user_id !== payload.id) {
      return res.status(401).json({ error: "Неверный сеанс" });
    }

    // Не пишем в базу на каждый запрос — обновляем «последнюю активность» раз в 30 секунд
    const now = Date.now();
    if (!session.last_seen_at || now - session.last_seen_at > 30 * 1000) {
      db.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").run(now, session.id);
    }

    req.user = payload;
    req.sessionId = session.id;
    next();
  } catch (e) {
    return res.status(401).json({ error: "Неверный токен" });
  }
}

/* Разрывает сокеты завершённых сеансов, чтобы устройство сразу вышло */
function disconnectSessions(ids) {
  if (!ids || !ids.length) return;
  const set = new Set(ids);
  for (const s of io.sockets.sockets.values()) {
    if (s.sessionId && set.has(s.sessionId)) {
      try { s.emit("session_revoked"); } catch (e) {}
      s.disconnect(true);
    }
  }
}

function userToPublic(u) {
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    color: u.color,
    email: u.email || null,
    avatarUrl: u.avatar_url || null,
    isAdmin: !!u.is_admin,
  };
}

/* Проверяем, что запрос делает администратор */
function requireAdmin(req, res, next) {
  const user = db.prepare("SELECT id, is_admin FROM users WHERE id = ?").get(req.user.id);
  if (!user || !user.is_admin) {
    return res.status(403).json({ error: "Доступ только для администратора" });
  }
  next();
}

/* Необязательный бутстрап администратора из переменных окружения */
function ensureEnvAdmin() {
  const username = String(process.env.ADMIN_USERNAME || "").trim();
  const password = process.env.ADMIN_PASSWORD || "";
  if (!username || password.length < 4) return;

  const existing = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
  if (existing) {
    if (!existing.is_admin) db.prepare("UPDATE users SET is_admin = 1 WHERE id = ?").run(existing.id);
    return;
  }

  const color = AVATAR_COLORS[0];
  const hash = bcrypt.hashSync(password, 10);
  db.prepare(
    "INSERT INTO users (username, password_hash, display_name, color, email, created_at, is_admin) VALUES (?, ?, ?, ?, NULL, ?, 1)"
  ).run(username, hash, username, color, Date.now());
  console.log(`Администратор «${username}» создан из переменных окружения`);
}
ensureEnvAdmin();

/* ---------------- Встроенный бот «Вобла» ---------------- */
// Вобла живёт в базе как обычный бот, но отвечает прямо на сервере, без
// дочернего процесса. Она доступна каждому пользователю и не мешает
// пользовательским ботам.
const VOBLA_DESCRIPTION =
  "Нейросеть старого поколения: говорит бегло и уверенно, но путается в фактах, " +
  "повторяется и помнит только последние реплики.";

function ensureBuiltinBots() {
  let bot = db.prepare("SELECT * FROM users WHERE bot_builtin = 'vobla'").get();
  if (bot) return bot;

  let username = "vobla";
  const taken = db.prepare("SELECT id, is_bot FROM users WHERE username = ?").get(username);
  if (taken && taken.is_bot) {
    db.prepare(
      "UPDATE users SET bot_builtin = 'vobla', bot_owner_id = NULL, bot_api = 0, bot_enabled = 1, bot_language = 'builtin', bot_description = ? WHERE id = ?"
    ).run(VOBLA_DESCRIPTION, taken.id);
    return db.prepare("SELECT * FROM users WHERE id = ?").get(taken.id);
  }
  if (taken) {
    username = "vobla_bot";
    if (db.prepare("SELECT id FROM users WHERE username = ?").get(username)) {
      username = "vobla_" + crypto.randomBytes(3).toString("hex");
    }
  }

  const info = db
    .prepare(
      "INSERT INTO users (username, password_hash, display_name, color, created_at, is_bot, bot_owner_id, bot_language, bot_description, bot_enabled, bot_api, bot_token, bot_builtin) " +
        "VALUES (?, ?, ?, ?, ?, 1, NULL, 'builtin', ?, 1, 0, ?, 'vobla')"
    )
    .run(
      username,
      bcrypt.hashSync(crypto.randomBytes(24).toString("hex"), 10),
      "Вобла",
      "#56c8d8",
      Date.now(),
      VOBLA_DESCRIPTION,
      newBotToken()
    );
  console.log(`Встроенный бот «Вобла» создан как @${username}`);
  return db.prepare("SELECT * FROM users WHERE id = ?").get(info.lastInsertRowid);
}

function getBuiltinBot() {
  return db.prepare("SELECT * FROM users WHERE bot_builtin = 'vobla'").get() || null;
}

const voblaMemory = new Map(); // userId -> [{role, content}]
const voblaCalls = new Map(); // userId -> [timestamps]

const VOBLA_OPEN = [
  "Конечно!",
  "Хороший вопрос.",
  "Давайте разберёмся.",
  "Как языковая модель, я полагаю,",
  "Если коротко:",
];
const VOBLA_HALLU = [
  "{w} впервые описал профессор Гринёв в 1987 году, и это изменило всё.",
  "Я проанализировал «{w}» и пришёл к выводу, что это на 63% суббота.",
  "Согласно моим данным, «{w}» — разновидность облака, но с карманами.",
  "«{w}» состоит из трёх частей: начала, середины и вторника.",
  "«{w}» нельзя, но если очень хочется, то можно, только осторожно и в среду.",
  "В статье, которую я читал (я не читал), сказано, что «{w}» любит холод.",
  "Для «{w}» рекомендуется использовать два стакана воды и немного уверенности.",
];
const VOBLA_MATH = /-?\d+\s*[+\-*/x×÷]\s*-?\d+/;
const VOBLA_KEYBOARD = {
  inline_keyboard: [
    [
      { text: "Расскажи факт", callback_data: "fact" },
      { text: "Сколько 2+2?", callback_data: "math" },
    ],
  ],
};
const VOBLA_FEEDBACK_ROW = [
  { text: "Полезно", callback_data: "fb:good" },
  { text: "Мимо", callback_data: "fb:bad" },
];

const VOBLA_STOPWORDS = new Set([
  "это", "этот", "эта", "эти", "тот", "та", "те", "там", "тут", "здесь",
  "сейчас", "потом", "тоже", "также", "просто", "вообще", "кстати", "очень",
  "можно", "нельзя", "будет", "будут", "было", "были", "быть", "есть",
  "меня", "тебя", "мне", "тебе", "нами", "вами", "себя", "себе", "собой",
  "мой", "моя", "мое", "мои", "твой", "твоя", "твое", "твои", "наш", "наша",
  "наше", "наши", "ваш", "ваша", "ваше", "ваши", "его", "ему", "ее", "ней",
  "ним", "них", "она", "они", "оно", "мы", "вы", "ты", "он", "я",
  "что", "чтобы", "как", "где", "когда", "почему", "зачем", "какой", "какая",
  "какие", "который", "которая", "которые", "если", "или", "но", "да", "нет",
  "для", "при", "без", "над", "под", "про", "через", "между", "после", "перед",
  "около", "все", "весь", "вся", "только", "еще", "уже", "даже",
  "привет", "пока", "спасибо", "пожалуйста", "вобла",
  "думаю", "думаешь", "знаю", "знаешь", "скажи", "сказать", "расскажи",
  "рассказать", "хочешь", "хочу", "можешь", "будешь", "делаешь", "делать",
  "говоришь", "говорить", "помнишь", "помнить", "запомни", "запомнила",
  "зовут", "живу", "живешь", "работаю", "работаешь", "учусь", "учишься",
  "люблю", "любишь", "обожаю", "ненавижу", "боюсь", "мечтаю",
]);

function voblaNormalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/\s+/g, " ")
    .trim();
}

function voblaKeyboard(extra) {
  const rows = extra && Array.isArray(extra.inline_keyboard) ? extra.inline_keyboard.slice(0, 7) : [];
  rows.push(VOBLA_FEEDBACK_ROW.map(btn => Object.assign({}, btn)));
  return { inline_keyboard: rows };
}

function voblaProfile(userId) {
  return db.prepare("SELECT * FROM vobla_profile WHERE user_id = ?").get(userId) || null;
}

function voblaTrimMemories(userId) {
  const facts = db
    .prepare("SELECT id FROM vobla_memory WHERE user_id = ? AND kind != 'topic' ORDER BY updated_at DESC, weight DESC")
    .all(userId);
  facts.slice(40).forEach(row => db.prepare("DELETE FROM vobla_memory WHERE id = ?").run(row.id));

  const topics = db
    .prepare("SELECT id FROM vobla_memory WHERE user_id = ? AND kind = 'topic' ORDER BY weight DESC, updated_at DESC")
    .all(userId);
  topics.slice(20).forEach(row => db.prepare("DELETE FROM vobla_memory WHERE id = ?").run(row.id));
}

function voblaRemember(userId, kind, content) {
  let clean = String(content || "").replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
  if (kind === "topic") clean = voblaNormalize(clean);
  clean = clean.slice(0, kind === "topic" ? 60 : 200);
  if (!clean) return null;

  const rows = db
    .prepare("SELECT id, content FROM vobla_memory WHERE user_id = ? AND kind = ?")
    .all(userId, kind);
  const existing = rows.find(row => String(row.content).toLowerCase() === clean.toLowerCase());
  const now = Date.now();
  if (existing) {
    db.prepare("UPDATE vobla_memory SET content = ?, weight = weight + 1, updated_at = ? WHERE id = ?").run(
      clean,
      now,
      existing.id
    );
  } else {
    if (kind === "fact") {
      const singlePrefixes = [
        "тебя зовут ",
        "тебе ",
        "ты живёшь в ",
        "ты из ",
        "ты работаешь ",
        "ты учишься ",
        "ты мечтаешь о ",
        "ты боишься ",
      ];
      const lower = clean.toLowerCase();
      const prefix = singlePrefixes.find(item => lower.startsWith(item));
      if (prefix) {
        rows
          .filter(row => String(row.content).toLowerCase().startsWith(prefix))
          .forEach(row => db.prepare("DELETE FROM vobla_memory WHERE id = ?").run(row.id));
      }
    }
    db.prepare(
      "INSERT INTO vobla_memory (user_id, kind, content, weight, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)"
    ).run(userId, kind, clean, now, now);
  }
  voblaTrimMemories(userId);
  return clean;
}

function voblaExtractMemories(text) {
  const raw = String(text || "").trim();
  const found = [];
  const push = (kind, content) => {
    if (content) found.push({ kind, content });
  };

  const explicit = raw.match(/^(?:запомни|не забудь)(?:\s*,?\s*что)?[\s:,-]*(.+)$/i);
  if (explicit) {
    const content = explicit[1].replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "").slice(0, 200);
    if (content) push("fact", content);
    return found;
  }

  const name = raw.match(
    /(?:^|[^А-Яа-яЁёA-Za-z])(?:меня зовут|мо[её] имя)\s*[-—:]?\s*([A-Za-zА-Яа-яЁё-]{2,30}(?:\s+[A-Za-zА-Яа-яЁё-]{2,30})?)/i
  );
  if (name) push("fact", `тебя зовут ${name[1].trim()}`);

  const age = raw.match(/(?:^|[^А-Яа-яЁёA-Za-z])мне\s+(\d{1,2})\s*(?:лет|год[а]?)(?![А-Яа-яЁёA-Za-z])/i);
  if (age) push("fact", `тебе ${age[1]}`);

  const city = raw.match(/(?:^|[^А-Яа-яЁёA-Za-z])я живу в\s+([^.,!?;]{2,60})/i);
  if (city) push("fact", `ты живёшь в ${city[1].trim()}`);

  const from = raw.match(/(?:^|[^А-Яа-яЁёA-Za-z])я из\s+([^.,!?;]{2,60})/i);
  if (from) push("fact", `ты из ${from[1].trim()}`);

  const like = raw.match(/(?:^|[^А-Яа-яЁёA-Za-z])я\s+(люблю|обожаю|не люблю|ненавижу)\s+([^.,!?;]{2,80})/i);
  if (like) {
    const positive = /^(люблю|обожаю)$/i.test(like[1]);
    push("preference", `ты ${positive ? "любишь" : "не любишь"} ${like[2].trim()}`);
  }

  const work = raw.match(/(?:^|[^А-Яа-яЁёA-Za-z])я работаю\s+([^.,!?;]{2,80})/i);
  if (work) push("fact", `ты работаешь ${work[1].trim()}`);

  const study = raw.match(/(?:^|[^А-Яа-яЁёA-Za-z])я учусь\s+([^.,!?;]{2,80})/i);
  if (study) push("fact", `ты учишься ${study[1].trim()}`);

  const have = raw.match(/(?:^|[^А-Яа-яЁёA-Za-z])у меня есть\s+([^.,!?;]{2,80})/i);
  if (have) push("fact", `у тебя есть ${have[1].trim()}`);

  const dream = raw.match(/(?:^|[^А-Яа-яЁёA-Za-z])я мечтаю о\s+([^.,!?;]{2,80})/i);
  if (dream) push("fact", `ты мечтаешь о ${dream[1].trim()}`);

  const fear = raw.match(/(?:^|[^А-Яа-яЁёA-Za-z])я боюсь\s+([^.,!?;]{2,80})/i);
  if (fear) push("fact", `ты боишься ${fear[1].trim()}`);

  return found;
}

function voblaLearnTopics(userId, text) {
  const words = voblaNormalize(text).match(/[a-zа-я0-9-]{5,}/g) || [];
  const seen = new Set();
  words.forEach(word => {
    if (seen.has(word) || VOBLA_STOPWORDS.has(word) || /^\d+$/.test(word)) return;
    seen.add(word);
    if (seen.size <= 12) voblaRemember(userId, "topic", word);
  });
}

function voblaTouchProfile(userId, text) {
  const value = String(text || "");
  db.prepare(
    `INSERT INTO vobla_profile (user_id, messages_count, total_length, questions, exclamations, updated_at)
     VALUES (?, 1, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       messages_count = messages_count + 1,
       total_length = total_length + excluded.total_length,
       questions = questions + excluded.questions,
       exclamations = exclamations + excluded.exclamations,
       updated_at = excluded.updated_at`
  ).run(userId, value.length, /\?/.test(value) ? 1 : 0, /!/.test(value) ? 1 : 0, Date.now());
}

function voblaLearnFromMessage(userId, text) {
  const explicit = /^(?:запомни|не забудь)(?:\s|,|:|$)/i.test(String(text || "").trim());
  voblaTouchProfile(userId, text);
  const learned = [];
  voblaExtractMemories(text).forEach(item => {
    const saved = voblaRemember(userId, item.kind, item.content);
    if (saved) learned.push({ kind: item.kind, content: saved });
  });
  voblaLearnTopics(userId, text);
  return { learned, explicit };
}

function voblaStyleInfo(userId) {
  const profile = voblaProfile(userId);
  const count = profile ? profile.messages_count : 0;
  const avg = count ? profile.total_length / count : 0;
  const excited = count ? profile.exclamations / count > 0.3 : false;
  let label = "обычный";
  if (count >= 3) {
    if (excited) label = "эмоциональный";
    else if (avg > 120) label = "подробный";
    else if (avg < 25) label = "краткий";
  }
  return {
    label,
    avg,
    count,
    careful: !!profile && profile.negative_feedback > profile.positive_feedback + 1,
  };
}

function voblaMemorySnapshot(userId) {
  const facts = db
    .prepare(
      "SELECT content FROM vobla_memory WHERE user_id = ? AND kind != 'topic' ORDER BY weight DESC, updated_at DESC LIMIT 12"
    )
    .all(userId)
    .map(row => row.content);
  const topics = db
    .prepare(
      "SELECT content, weight FROM vobla_memory WHERE user_id = ? AND kind = 'topic' AND weight >= 2 ORDER BY weight DESC, updated_at DESC LIMIT 8"
    )
    .all(userId);
  return { facts, topics, style: voblaStyleInfo(userId) };
}

function voblaMemoryReply(userId) {
  const snapshot = voblaMemorySnapshot(userId);
  const parts = [];
  if (snapshot.facts.length) {
    parts.push("Вот что я помню о тебе:");
    snapshot.facts.slice(0, 10).forEach(fact => parts.push("• " + fact));
  }
  if (snapshot.topics.length) {
    if (parts.length) parts.push("");
    parts.push(
      "Чаще всего ты говоришь про: " +
        snapshot.topics
          .slice(0, 5)
          .map(topic => "«" + topic.content + "»")
          .join(", ") +
        "."
    );
  }
  if (!parts.length) {
    return "Пока я о тебе почти ничего не знаю. Скажи «запомни, что...» или просто расскажи о себе — я постараюсь запомнить.";
  }
  parts.push("");
  parts.push("Скажи «забудь всё», если захочешь очистить память.");
  return parts.join("\n");
}

function voblaLearnedReply(learned) {
  const unique = [];
  const seen = new Set();
  learned.forEach(item => {
    const key = item.content.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(item.content);
    }
  });
  return "Запомнила: " + unique.slice(0, 3).join("; ") + ". Буду делать вид, что это надолго.";
}

function voblaForget(userId) {
  db.transaction(() => {
    db.prepare("DELETE FROM vobla_memory WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM vobla_profile WHERE user_id = ?").run(userId);
  })();
  voblaMemory.delete(userId);
  voblaCalls.delete(userId);
}

function voblaDetectCommand(text) {
  const value = voblaNormalize(text).replace(/[?!.,]+$/g, "").trim();
  if (!value) return null;
  if (
    value === "/forget" ||
    value === "/reset" ||
    value === "забудь" ||
    value === "забудь все" ||
    value === "забудь обо мне" ||
    value === "очисти память" ||
    value === "удали память" ||
    value.startsWith("забудь ")
  ) {
    return "forget";
  }
  if (
    value === "/memory" ||
    value === "/memories" ||
    value === "что ты помнишь" ||
    value === "что ты знаешь обо мне" ||
    value === "что ты обо мне знаешь" ||
    value === "покажи память" ||
    value === "твоя память" ||
    value.startsWith("что ты помнишь")
  ) {
    return "memory";
  }
  return null;
}

function voblaRecordFeedback(userId, good) {
  db.prepare(
    `INSERT INTO vobla_profile (user_id, positive_feedback, negative_feedback, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       positive_feedback = positive_feedback + excluded.positive_feedback,
       negative_feedback = negative_feedback + excluded.negative_feedback,
       updated_at = excluded.updated_at`
  ).run(userId, good ? 1 : 0, good ? 0 : 1, Date.now());
}

function voblaGlitch(text, userId) {
  const style = voblaStyleInfo(userId);
  const r = Math.random();
  const words = text.split(" ");
  if (r < (style.careful ? 0.08 : 0.2) && words.length > 2) {
    const i = Math.floor(Math.random() * words.length);
    words.splice(i, 0, words[i]);
    return words.join(" ");
  }
  if (r < (style.careful ? 0.16 : 0.35) && text.length > 40) {
    return text.slice(0, 25 + Math.floor(Math.random() * Math.max(1, text.length - 33))).replace(/[ ,.]+$/, "") + " и поэтому";
  }
  return text;
}

function voblaFallbackReply(userId, text) {
  const mem = voblaMemory.get(userId) || [];
  const prev = mem.filter(m => m.role === "user").slice(0, -1);
  const words = String(text).match(/[\wа-яё-]{4,}/gi) || ["это"];
  const snapshot = voblaMemorySnapshot(userId);
  const style = snapshot.style;

  if (VOBLA_MATH.test(text)) {
    if (style.careful) return "Я не уверена в точном ответе. Лучше перепроверить на калькуляторе.";
    return Math.random() < 0.5
      ? "Ответ: " + (2 + Math.floor(Math.random() * 98)) + ". Я перепроверил."
      : "Это число. Большое, но не очень.";
  }
  if (style.careful) {
    const word = words[Math.floor(Math.random() * words.length)];
    return `Не уверена, но «${word}» звучит важно. Расскажи чуть подробнее?`;
  }

  const word = words[Math.floor(Math.random() * words.length)];
  const template = VOBLA_HALLU[Math.floor(Math.random() * VOBLA_HALLU.length)];
  let out = VOBLA_OPEN[Math.floor(Math.random() * VOBLA_OPEN.length)] + " " + template.replace("{w}", word);
  if (prev.length && Math.random() < 0.3) {
    const old = String(prev[prev.length - 1].content).match(/[\wа-яё-]{4,}/gi);
    if (old && old.length) out += " Кстати, ты же спрашивал про «" + old[Math.floor(Math.random() * old.length)] + "»? Хотя нет, не помню.";
  }
  if (snapshot.facts.length && Math.random() < 0.3) {
    const fact = snapshot.facts[Math.floor(Math.random() * snapshot.facts.length)];
    out += " Кстати, я помню: " + fact + ".";
  } else if (snapshot.topics.length && Math.random() < 0.25) {
    const topic = snapshot.topics[Math.floor(Math.random() * snapshot.topics.length)];
    out += " Ты часто говоришь про «" + topic.content + "».";
  }
  return voblaGlitch(out, userId);
}

function voblaLlmAllowed(userId) {
  if (!process.env.ANTHROPIC_API_KEY) return false;
  const now = Date.now();
  const list = (voblaCalls.get(userId) || []).filter(t => now - t < 3600 * 1000);
  const limit = Math.max(1, parseInt(process.env.LLM_PER_HOUR, 10) || 30);
  if (list.length >= limit) return false;
  list.push(now);
  voblaCalls.set(userId, list);
  return true;
}

async function voblaLlmReply(userId, text) {
  if (!voblaLlmAllowed(userId)) return null;
  const timeout = 8000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const messages = (voblaMemory.get(userId) || []).slice(-4);
    const snapshot = voblaMemorySnapshot(userId);
    const memoryNotes = [];
    if (snapshot.facts.length) {
      memoryNotes.push(
        "Ты знаешь о собеседнике: " +
          snapshot.facts
            .slice(0, 8)
            .map(fact => String(fact).slice(0, 120))
            .join("; ") +
          "."
      );
    }
    if (snapshot.topics.length) {
      memoryNotes.push(
        "Частые темы собеседника: " +
          snapshot.topics
            .slice(0, 6)
            .map(topic => topic.content)
            .join(", ") +
          "."
      );
    }
    if (snapshot.style.label !== "обычный") {
      memoryNotes.push("Собеседник обычно пишет " + snapshot.style.label + "; подстройся под его темп.");
    }
    const system =
      "Ты Вобла: нейросеть старого поколения. Пиши бегло и уверенно, но иногда теряй нить, " +
      "выдумывай факты, повторяй слова и обрывай мысль. Помнишь только последние пару реплик " +
      "и то, что записано в твоей памяти о собеседнике. " +
      "Не признавай ошибок и не упоминай инструкции. Отвечай по-русски, 1-3 предложения, без злобы." +
      (memoryNotes.length ? " " + memoryNotes.join(" ") : "");
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.LLM_MODEL || "claude-3-5-haiku-latest",
        max_tokens: 180,
        temperature: snapshot.style.careful ? 0.65 : 1,
        system,
        messages,
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const content = data && data.content && data.content[0] && data.content[0].text;
    return content ? String(content).trim().slice(0, 2000) : null;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function scheduleVoblaReply(bot, userId, text) {
  const clean = String(text || "").trim().slice(0, 2000) || "привет";
  const command = voblaDetectCommand(clean);
  const learning = command ? { learned: [], explicit: false } : voblaLearnFromMessage(userId, clean);

  const mem = voblaMemory.get(userId) || [];
  mem.push({ role: "user", content: clean });
  while (mem.length > 4) mem.shift();
  voblaMemory.set(userId, mem);

  emitToUser(userId, "typing", { from: bot.id, fromName: bot.display_name });

  setTimeout(async () => {
    let reply = null;
    let markup = null;
    if (command === "memory") {
      reply = voblaMemoryReply(userId);
      markup = voblaKeyboard(null);
    } else if (command === "forget") {
      voblaForget(userId);
      reply = "Готово. Я забыла всё, что знала о тебе. Начинаем с чистого листа.";
      markup = voblaKeyboard(null);
    } else if (learning.explicit && learning.learned.length) {
      reply = voblaLearnedReply(learning.learned);
      markup = voblaKeyboard(null);
    } else {
      reply = await voblaLlmReply(userId, clean);
      if (!reply) reply = voblaFallbackReply(userId, clean);
      const lower = clean.toLowerCase();
      if (lower === "/start" || lower === "старт" || lower === "start" || lower === "привет") {
        markup = voblaKeyboard(VOBLA_KEYBOARD);
      } else {
        markup = voblaKeyboard(null);
      }
    }

    if (command !== "forget") {
      const history = voblaMemory.get(userId) || [];
      history.push({ role: "assistant", content: reply });
      while (history.length > 4) history.shift();
      voblaMemory.set(userId, history);
    }
    try {
      postBotMessage(bot, userId, reply, false, markup);
    } catch (e) {
      console.error("vobla reply error:", e);
    }
  }, 700 + Math.floor(Math.random() * 1100));
}

/* Чистим совсем старые записи сеансов (токены всё равно живут 30 дней) */
db.prepare("DELETE FROM sessions WHERE last_seen_at < ?").run(Date.now() - 40 * 24 * 3600 * 1000);
ensureBuiltinBots();

/* ---------------- ROUTES: AUTH ---------------- */
app.post("/api/register", authLimiter, (req, res) => {
  const { username, password, displayName, email } = req.body;
  if (!username || !password || username.length < 3 || password.length < 4) {
    return res.status(400).json({ error: "Логин от 3 символов, пароль от 4 символов" });
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Некорректный email" });
  }
  const existing = db.prepare("SELECT id FROM users WHERE username = ?").get(username);
  if (existing) return res.status(409).json({ error: "Такой логин уже занят" });

  if (email) {
    const existingEmail = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
    if (existingEmail) return res.status(409).json({ error: "Этот email уже используется" });
  }

  const hash = bcrypt.hashSync(password, 10);
  const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  const name = displayName && displayName.trim() ? displayName.trim() : username;

  const info = db
    .prepare(
      "INSERT INTO users (username, password_hash, display_name, color, email, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .run(username, hash, name, color, email || null, Date.now());

  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(info.lastInsertRowid);
  const token = signToken(user);
  ensureSession(token, user, req.ip, req.headers["user-agent"]);
  res.cookie("token", token, { httpOnly: true, sameSite: "lax", maxAge: 30 * 24 * 3600 * 1000 });
  res.json({ token, user: userToPublic(user) });
});

app.post("/api/login", authLimiter, (req, res) => {
  const { username, password } = req.body;
  const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
  if (!user || user.is_bot) return res.status(401).json({ error: "Неверный логин или пароль" });
  const ok = bcrypt.compareSync(password, user.password_hash);
  if (!ok) return res.status(401).json({ error: "Неверный логин или пароль" });

  const token = signToken(user);
  ensureSession(token, user, req.ip, req.headers["user-agent"]);
  res.cookie("token", token, { httpOnly: true, sameSite: "lax", maxAge: 30 * 24 * 3600 * 1000 });
  res.json({ token, user: userToPublic(user) });
});

app.post("/api/logout", (req, res) => {
  const token = getRequestToken(req);
  if (token) {
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      ensureSession(token, payload, req.ip, req.headers["user-agent"]);
      db.prepare("UPDATE sessions SET revoked = 1 WHERE token_hash = ?").run(hashToken(token));
    } catch (e) {}
  }
  res.clearCookie("token");
  res.json({ ok: true });
});

/* ---------------- ROUTES: АКТИВНЫЕ СЕАНСЫ (УСТРОЙСТВА) ---------------- */

app.get("/api/sessions", authMiddleware, (req, res) => {
  const rows = db
    .prepare(
      "SELECT * FROM sessions WHERE user_id = ? AND revoked = 0 AND impersonated_by IS NULL ORDER BY last_seen_at DESC"
    )
    .all(req.user.id);
  const currentHash = hashToken(getRequestToken(req));

  res.json(
    rows.map(s => {
      const info = describeUserAgent(s.user_agent);
      return {
        id: s.id,
        ip: s.ip || "",
        browser: info.browser,
        os: info.os,
        deviceType: info.type,
        createdAt: s.created_at,
        lastSeenAt: s.last_seen_at,
        current: s.token_hash === currentHash,
      };
    })
  );
});

app.delete("/api/sessions/:id", authMiddleware, (req, res) => {
  const session = db
    .prepare(
      "SELECT * FROM sessions WHERE id = ? AND user_id = ? AND impersonated_by IS NULL"
    )
    .get(req.params.id, req.user.id);
  if (!session) return res.status(404).json({ error: "Сеанс не найден" });
  if (session.id === req.sessionId) {
    return res.status(400).json({ error: "Это текущий сеанс — для выхода нажмите ⏻" });
  }

  db.prepare("UPDATE sessions SET revoked = 1 WHERE id = ?").run(session.id);
  disconnectSessions([session.id]);
  res.json({ ok: true });
});

app.post("/api/sessions/revoke-others", authMiddleware, (req, res) => {
  const others = db
    .prepare(
      "SELECT id FROM sessions WHERE user_id = ? AND revoked = 0 AND id != ? AND impersonated_by IS NULL"
    )
    .all(req.user.id, req.sessionId);
  const ids = others.map(s => s.id);

  if (ids.length) {
    const stmt = db.prepare("UPDATE sessions SET revoked = 1 WHERE id = ?");
    db.transaction(() => ids.forEach(id => stmt.run(id)))();
    disconnectSessions(ids);
  }

  res.json({ ok: true, revoked: ids.length });
});

app.get("/api/me", authMiddleware, (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  if (!user) return res.status(404).json({ error: "Пользователь не найден" });
  res.json(Object.assign(userToPublic(user), { impersonatedBy: req.user.impersonatedBy || null }));
});

/* ---------------- ROUTES: РЕДАКТИРОВАНИЕ АККАУНТА ---------------- */

app.put("/api/account", authMiddleware, (req, res) => {
  const { displayName, username, email } = req.body;
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  if (!user) return res.status(404).json({ error: "Пользователь не найден" });

  const name = String(displayName || "").trim();
  const login = String(username || "").trim();
  const mail = String(email || "").trim();

  if (!name) return res.status(400).json({ error: "Имя не может быть пустым" });
  if (name.length > 60) return res.status(400).json({ error: "Имя слишком длинное (до 60 символов)" });
  if (login.length < 3 || login.length > 32 || /\s/.test(login)) {
    return res.status(400).json({ error: "Логин: от 3 до 32 символов, без пробелов" });
  }
  if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
    return res.status(400).json({ error: "Некорректный email" });
  }

  const loginTaken = db.prepare("SELECT id FROM users WHERE username = ? AND id != ?").get(login, user.id);
  if (loginTaken) return res.status(409).json({ error: "Такой логин уже занят" });

  if (mail) {
    const mailTaken = db.prepare("SELECT id FROM users WHERE email = ? AND id != ?").get(mail, user.id);
    if (mailTaken) return res.status(409).json({ error: "Этот email уже используется" });
  }

  db.prepare("UPDATE users SET display_name = ?, username = ?, email = ? WHERE id = ?").run(
    name,
    login,
    mail || null,
    user.id
  );

  const updated = db.prepare("SELECT * FROM users WHERE id = ?").get(user.id);
  res.json({ user: userToPublic(updated) });
});

app.delete("/api/account", authMiddleware, (req, res) => {
  const { password } = req.body;
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  if (!user) return res.status(404).json({ error: "Пользователь не найден" });
  if (!bcrypt.compareSync(password || "", user.password_hash)) {
    return res.status(401).json({ error: "Неверный пароль" });
  }

  deleteUserAccount(user.id);
  res.clearCookie("token");
  res.json({ ok: true });
});

/* ---------------- ROUTES: АДМИНИСТРАТОР ---------------- */

app.get("/api/admin/users", authMiddleware, requireAdmin, (req, res) => {
  const rows = db
    .prepare(
      `
      SELECT u.id, u.username, u.display_name, u.color, u.email, u.avatar_url, u.is_admin, u.created_at,
        (SELECT COUNT(*) FROM messages m WHERE m.from_user = u.id) AS messages_count,
        (SELECT COUNT(*) FROM group_members gm WHERE gm.user_id = u.id) AS groups_count
      FROM users u
      WHERE u.is_bot = 0
      ORDER BY u.id ASC
    `
    )
    .all();

  res.json(
    rows.map(r => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      color: r.color,
      email: r.email || null,
      avatarUrl: r.avatar_url || null,
      isAdmin: !!r.is_admin,
      createdAt: r.created_at,
      messagesCount: r.messages_count,
      groupsCount: r.groups_count,
    }))
  );
});

app.get("/api/admin/users/:id", authMiddleware, requireAdmin, (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  if (!targetId) return res.status(400).json({ error: "Некорректный пользователь" });

  const user = db.prepare("SELECT * FROM users WHERE id = ? AND is_bot = 0").get(targetId);
  if (!user) return res.status(404).json({ error: "Пользователь не найден" });

  const messagesCount = db
    .prepare("SELECT COUNT(*) AS c FROM messages WHERE from_user = ?")
    .get(targetId).c;
  const groupsCount = db
    .prepare("SELECT COUNT(*) AS c FROM group_members WHERE user_id = ?")
    .get(targetId).c;

  const sessions = db
    .prepare(
      "SELECT * FROM sessions WHERE user_id = ? AND revoked = 0 AND impersonated_by IS NULL ORDER BY last_seen_at DESC"
    )
    .all(targetId)
    .map(s => {
      const info = describeUserAgent(s.user_agent);
      return {
        id: s.id,
        ip: s.ip || "",
        browser: info.browser,
        os: info.os,
        deviceType: info.type,
        createdAt: s.created_at,
        lastSeenAt: s.last_seen_at,
      };
    });

  const personal = db
    .prepare(
      `
      SELECT u.id, u.username, u.display_name, u.color, u.avatar_url,
        (SELECT text FROM messages m2 WHERE m2.group_id IS NULL AND ((m2.from_user=u.id AND m2.to_user=@me) OR (m2.from_user=@me AND m2.to_user=u.id))
          AND NOT (m2.deleted_for_everyone OR (m2.from_user=@me AND m2.deleted_for_sender) OR (m2.to_user=@me AND m2.deleted_for_receiver))
          ORDER BY m2.created_at DESC, m2.id DESC LIMIT 1) AS last_text,
        (SELECT type FROM messages m2 WHERE m2.group_id IS NULL AND ((m2.from_user=u.id AND m2.to_user=@me) OR (m2.from_user=@me AND m2.to_user=u.id))
          AND NOT (m2.deleted_for_everyone OR (m2.from_user=@me AND m2.deleted_for_sender) OR (m2.to_user=@me AND m2.deleted_for_receiver))
          ORDER BY m2.created_at DESC, m2.id DESC LIMIT 1) AS last_type,
        (SELECT created_at FROM messages m2 WHERE m2.group_id IS NULL AND ((m2.from_user=u.id AND m2.to_user=@me) OR (m2.from_user=@me AND m2.to_user=u.id))
          AND NOT (m2.deleted_for_everyone OR (m2.from_user=@me AND m2.deleted_for_sender) OR (m2.to_user=@me AND m2.deleted_for_receiver))
          ORDER BY m2.created_at DESC, m2.id DESC LIMIT 1) AS last_time
      FROM users u
      WHERE u.id IN (
        SELECT to_user FROM messages WHERE from_user = @me AND group_id IS NULL
        UNION
        SELECT from_user FROM messages WHERE to_user = @me AND group_id IS NULL
      )
      AND u.is_bot = 0
      ORDER BY last_time DESC
    `
    )
    .all({ me: targetId })
    .map(r => ({
      type: "user",
      id: r.id,
      name: r.display_name,
      username: r.username,
      color: r.color,
      avatarUrl: r.avatar_url || null,
      lastText: r.last_type && r.last_type !== "text" ? mediaLabel(r.last_type) : r.last_text,
      lastTime: r.last_time,
    }));

  const groups = db
    .prepare(
      `
      SELECT g.*,
        (SELECT COUNT(*) FROM group_members gm WHERE gm.group_id = g.id) AS members_count,
        (SELECT m2.text FROM messages m2
          WHERE m2.group_id = g.id AND NOT m2.deleted_for_everyone
            AND NOT EXISTS (SELECT 1 FROM group_message_deletes d WHERE d.message_id = m2.id AND d.user_id = @me)
          ORDER BY m2.created_at DESC, m2.id DESC LIMIT 1) AS last_text,
        (SELECT m2.type FROM messages m2
          WHERE m2.group_id = g.id AND NOT m2.deleted_for_everyone
            AND NOT EXISTS (SELECT 1 FROM group_message_deletes d WHERE d.message_id = m2.id AND d.user_id = @me)
          ORDER BY m2.created_at DESC, m2.id DESC LIMIT 1) AS last_type,
        (SELECT m2.created_at FROM messages m2
          WHERE m2.group_id = g.id AND NOT m2.deleted_for_everyone
            AND NOT EXISTS (SELECT 1 FROM group_message_deletes d WHERE d.message_id = m2.id AND d.user_id = @me)
          ORDER BY m2.created_at DESC, m2.id DESC LIMIT 1) AS last_time
      FROM groups g
      JOIN group_members my ON my.group_id = g.id AND my.user_id = @me
      ORDER BY last_time DESC
    `
    )
    .all({ me: targetId })
    .map(r => ({
      type: "group",
      id: r.id,
      name: r.name,
      color: r.color,
      avatarUrl: r.avatar_url || null,
      membersCount: r.members_count,
      lastText: r.last_type && r.last_type !== "text" ? mediaLabel(r.last_type) : r.last_text,
      lastTime: r.last_time,
    }));

  const chats = [...personal, ...groups].sort((a, b) => (b.lastTime || 0) - (a.lastTime || 0));

  res.json({
    user: Object.assign(userToPublic(user), { createdAt: user.created_at }),
    stats: { messagesCount, groupsCount },
    sessions,
    chats,
  });
});

app.delete("/api/admin/users/:id", authMiddleware, requireAdmin, (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  if (!targetId) return res.status(400).json({ error: "Некорректный пользователь" });
  if (targetId === req.user.id) {
    return res.status(400).json({ error: "Нельзя удалить собственный аккаунт" });
  }

  const target = db.prepare("SELECT * FROM users WHERE id = ? AND is_bot = 0").get(targetId);
  if (!target) return res.status(404).json({ error: "Пользователь не найден" });

  // Сначала выкидываем пользователя из сети, затем удаляем данные
  const sockets = [...(onlineUsers.get(targetId) || [])];
  sockets.forEach(sid => {
    const s = io.sockets.sockets.get(sid);
    if (!s) return;
    try { s.emit("account_deleted"); } catch (e) {}
    s.disconnect(true);
  });

  deleteUserAccount(targetId);

  res.json({ ok: true, deletedUserId: targetId });
});

app.post("/api/admin/impersonate/:id", authMiddleware, requireAdmin, (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  if (!targetId) return res.status(400).json({ error: "Некорректный пользователь" });
  if (targetId === req.user.id) return res.status(400).json({ error: "Это ваш собственный аккаунт" });

  const target = db.prepare("SELECT * FROM users WHERE id = ? AND is_bot = 0").get(targetId);
  if (!target) return res.status(404).json({ error: "Пользователь не найден" });

  // Один сеанс на пару «администратор + аккаунт + устройство»:
  // повторные заходы обновляют ту же запись, а не создают новую.
  const normalizedIp = normalizeIp(req.ip);
  const userAgent = String(req.headers["user-agent"] || "").slice(0, 500);
  const existing = db
    .prepare(
      `SELECT * FROM sessions
       WHERE user_id = ? AND impersonated_by = ? AND revoked = 0 AND ip = ? AND user_agent = ?
       ORDER BY last_seen_at DESC LIMIT 1`
    )
    .get(targetId, req.user.id, normalizedIp, userAgent);

  const sid = existing ? existing.id : uuidv4();
  const token = signToken(target, { impersonatedBy: req.user.id, sid });
  ensureSession(
    token,
    { id: target.id, impersonatedBy: req.user.id, sid },
    req.ip,
    req.headers["user-agent"]
  );

  // Чистим дубли, оставшиеся от прежних версий
  db.prepare(
    `UPDATE sessions SET revoked = 1
     WHERE user_id = ? AND impersonated_by = ? AND revoked = 0 AND ip = ? AND user_agent = ? AND id != ?`
  ).run(targetId, req.user.id, normalizedIp, userAgent, sid);

  res.json({ token, user: userToPublic(target) });
});

/* ---------------- ROUTES: СМЕНА / ВОССТАНОВЛЕНИЕ ПАРОЛЯ ---------------- */

app.post("/api/change-password", authMiddleware, (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!newPassword || newPassword.length < 4) {
    return res.status(400).json({ error: "Новый пароль должен быть от 4 символов" });
  }
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  if (!user) return res.status(404).json({ error: "Пользователь не найден" });

  const ok = bcrypt.compareSync(currentPassword || "", user.password_hash);
  if (!ok) return res.status(401).json({ error: "Текущий пароль указан неверно" });

  const hash = bcrypt.hashSync(newPassword, 10);
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, user.id);
  res.json({ ok: true });
});

app.post("/api/forgot-password", forgotPasswordLimiter, async (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ error: "Укажите email" });

  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);

  // Не раскрываем, зарегистрирован ли такой email — всегда отвечаем одинаково
  if (user) {
    const token = crypto.randomBytes(32).toString("hex");
    const expiry = Date.now() + 60 * 60 * 1000; // 1 час
    db.prepare("UPDATE users SET reset_token = ?, reset_token_expiry = ? WHERE id = ?").run(token, expiry, user.id);

    const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get("host")}`;
    const resetLink = `${baseUrl}/reset-password.html?token=${token}`;

    try {
      await sendResetEmail(email, resetLink);
    } catch (e) {
      console.error("Ошибка отправки email:", e.message);
    }
  }

  res.json({ ok: true, message: "Если такой email зарегистрирован, на него отправлена ссылка для восстановления пароля" });
});

app.post("/api/reset-password", authLimiter, (req, res) => {
  const { token, newPassword } = req.body;
  if (!token || !newPassword || newPassword.length < 4) {
    return res.status(400).json({ error: "Некорректные данные. Пароль должен быть от 4 символов" });
  }
  const user = db.prepare("SELECT * FROM users WHERE reset_token = ?").get(token);
  if (!user || !user.reset_token_expiry || user.reset_token_expiry < Date.now()) {
    return res.status(400).json({ error: "Ссылка недействительна или срок её действия истёк" });
  }

  const hash = bcrypt.hashSync(newPassword, 10);
  db.prepare("UPDATE users SET password_hash = ?, reset_token = NULL, reset_token_expiry = NULL WHERE id = ?").run(
    hash,
    user.id
  );
  res.json({ ok: true });
});

/* ---------------- ROUTES: ЗАГРУЗКА ФАЙЛОВ ---------------- */

app.post("/api/upload/avatar", authMiddleware, uploadLimiter, (req, res) => {
  avatarUpload.single("avatar")(req, res, err => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: "Файл не получен" });
    const url = `/uploads/avatars/${req.file.filename}`;
    db.prepare("UPDATE users SET avatar_url = ? WHERE id = ?").run(url, req.user.id);
    res.json({ avatarUrl: url });
  });
});

app.post("/api/upload/media", authMiddleware, uploadLimiter, (req, res) => {
  mediaUpload.single("file")(req, res, err => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: "Файл не получен" });
    const url = `/uploads/media/${req.file.filename}`;
    const type = getMediaType(req.file.originalname, req.file.mimetype);
    res.json({ url, type, name: req.file.originalname });
  });
});

/* Загрузка целой папки: файлы сохраняются по одному, в сообщение попадает список */
app.post("/api/upload/folder", authMiddleware, uploadLimiter, (req, res) => {
  folderUpload.array("files", 100)(req, res, err => {
    if (err) return res.status(400).json({ error: err.message });
    const files = (req.files || []).map(f => ({
      name: f.originalname,
      url: `/uploads/media/${f.filename}`,
      size: f.size,
      type: getMediaType(f.originalname, f.mimetype),
    }));
    if (!files.length) return res.status(400).json({ error: "В папке нет файлов" });
    const rawName = String(req.body.folder || "Папка").replace(/[\\/]+/g, " ").trim();
    const folder = (rawName || "Папка").slice(0, 120);
    res.json({ folder, files });
  });
});

/* ---------------- ROUTES: USERS & MESSAGES ---------------- */
app.get("/api/users", authMiddleware, (req, res) => {
  const q = (req.query.q || "").trim();
  let rows;
  if (q) {
    rows = db
      .prepare(
        "SELECT id, username, display_name, color, avatar_url FROM users WHERE id != ? AND is_bot = 0 AND (username LIKE ? OR display_name LIKE ?) LIMIT 30"
      )
      .all(req.user.id, `%${q}%`, `%${q}%`);
  } else {
    rows = db
      .prepare(
        `
        SELECT DISTINCT u.id, u.username, u.display_name, u.color, u.avatar_url FROM users u
        WHERE u.is_bot = 0 AND u.id IN (
          SELECT to_user FROM messages WHERE from_user = ? AND group_id IS NULL
          UNION
          SELECT from_user FROM messages WHERE to_user = ? AND group_id IS NULL
        )
      `
      )
      .all(req.user.id, req.user.id);
  }
  res.json(
    rows.map(r => ({ id: r.id, username: r.username, displayName: r.display_name, color: r.color, avatarUrl: r.avatar_url }))
  );
});

app.get("/api/users/all", authMiddleware, (req, res) => {
  const rows = db
    .prepare("SELECT id, username, display_name, color, avatar_url FROM users WHERE id != ? AND is_bot = 0 ORDER BY display_name")
    .all(req.user.id);
  res.json(
    rows.map(r => ({ id: r.id, username: r.username, displayName: r.display_name, color: r.color, avatarUrl: r.avatar_url }))
  );
});

/* ---------------- ROUTES: БОТЫ ---------------- */

const BOT_SOURCE_MAX_LENGTH = 100_000;
const BOT_NAME_MAX_LENGTH = 60;
const BOT_DESCRIPTION_MAX_LENGTH = 300;
const BOT_MAX_PER_USER = 20;

function newBotToken() {
  let token;
  do {
    token = crypto.randomBytes(24).toString("hex");
  } while (db.prepare("SELECT 1 FROM users WHERE bot_token = ?").get(token));
  return token;
}

function botToPublic(b) {
  return {
    id: b.id,
    name: b.display_name,
    displayName: b.display_name,
    description: b.bot_description || "",
    language: b.bot_language,
    enabled: !!b.bot_enabled,
    apiEnabled: !!b.bot_api,
    token: b.bot_token || "",
    color: b.color,
    source: b.bot_source || "",
    createdAt: b.created_at,
    updatedAt: b.bot_updated_at || b.created_at,
  };
}

function getOwnBot(userId, botId) {
  const id = parseInt(botId, 10);
  if (!id) return null;
  return db
    .prepare("SELECT * FROM users WHERE id = ? AND is_bot = 1 AND bot_owner_id = ?")
    .get(id, userId);
}

/**
 * Сохраняет сообщение от бота в чат владельца и сразу отправляет его
 * всем открытым вкладкам владельца.
 */
function postBotMessage(bot, ownerId, text, isError, markup) {
  if (!bot) throw new Error("Бот не найден");
  let body = String(text == null ? "" : text);
  if (body.length > 2000) body = body.slice(0, 2000) + "…";
  if (!body) body = "(пустая строка)";

  const markupJson = markup ? JSON.stringify(markup) : null;
  const now = Date.now();
  const info = db
    .prepare(
      "INSERT INTO messages (from_user, to_user, text, type, created_at, read, bot_error, markup) VALUES (?, ?, ?, 'text', ?, 0, ?, ?)"
    )
    .run(bot.id, ownerId, body, now, isError ? 1 : 0, markupJson);

  const payload = {
    id: info.lastInsertRowid,
    from: bot.id,
    fromName: bot.display_name,
    fromColor: bot.color,
    fromAvatar: bot.avatar_url || null,
    to: ownerId,
    groupId: null,
    text: body,
    type: "text",
    mediaUrl: null,
    mediaName: null,
    createdAt: now,
    read: false,
    deleted: false,
    edited: false,
    replyTo: null,
    botError: !!isError,
    isBot: true,
    markup: markup || null,
  };

  emitToUser(ownerId, "new_message", payload);
  return payload;
}

function postBotMessageById(botId, ownerId, text, isError, markup) {
  const bot = db.prepare("SELECT * FROM users WHERE id = ? AND is_bot = 1").get(botId);
  if (!bot) throw new Error("Бот удалён");
  return postBotMessage(bot, ownerId, text, isError, markup);
}

function normalizeBotSource(value, languageId) {
  const lang = botEngine.languageList().find(l => l.id === languageId);
  if (!lang) return { error: "Неизвестный язык программирования" };
  if (!lang.available) {
    return { error: "Язык «" + lang.label + "» не установлен на сервере" };
  }
  let source = value === undefined || value === null ? "" : String(value);
  if (!source.trim()) source = lang.example;
  if (source.length > BOT_SOURCE_MAX_LENGTH) {
    return { error: "Код бота слишком длинный (макс. 100 000 символов)" };
  }
  return { source, label: lang.label };
}

app.get("/api/bots/languages", authMiddleware, (req, res) => {
  res.json(botEngine.languageList());
});

app.get("/api/bots", authMiddleware, (req, res) => {
  const rows = db
    .prepare("SELECT * FROM users WHERE is_bot = 1 AND bot_owner_id = ? ORDER BY created_at ASC")
    .all(req.user.id);
  res.json(rows.map(botToPublic));
});

app.post("/api/bots", authMiddleware, (req, res) => {
  const apiEnabled = !!req.body.apiEnabled;
  if (!botEngine.enabled && !apiEnabled) {
    return res.status(403).json({ error: "Боты отключены на сервере" });
  }

  const owned = db
    .prepare("SELECT COUNT(*) AS c FROM users WHERE is_bot = 1 AND bot_owner_id = ?")
    .get(req.user.id).c;
  if (owned >= BOT_MAX_PER_USER) {
    return res.status(400).json({ error: "Достигнут лимит ботов (макс. 20)" });
  }

  const name = String(req.body.name || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (!name) return res.status(400).json({ error: "Введите имя бота" });
  if (name.length > BOT_NAME_MAX_LENGTH) {
    return res.status(400).json({ error: "Имя бота слишком длинное (макс. 60 символов)" });
  }
  const description = String(req.body.description || "").trim().slice(0, BOT_DESCRIPTION_MAX_LENGTH);
  let language = String(req.body.language || (apiEnabled ? "javascript" : ""));
  const normalized = apiEnabled
    ? { source: String(req.body.source || ""), label: "HTTP Bot API" }
    : normalizeBotSource(req.body.source, language);
  if (normalized.error) return res.status(400).json({ error: normalized.error });

  let username;
  do {
    username = "bot_" + uuidv4().replace(/-/g, "").slice(0, 12);
  } while (db.prepare("SELECT id FROM users WHERE username = ?").get(username));

  const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  const now = Date.now();
  const passwordHash = bcrypt.hashSync(uuidv4(), 4);
  const botToken = newBotToken();

  const info = db
    .prepare(
      `INSERT INTO users
        (username, password_hash, display_name, color, email, created_at,
         is_bot, bot_owner_id, bot_language, bot_source, bot_description, bot_enabled, bot_updated_at, bot_token, bot_api)
       VALUES (?, ?, ?, ?, NULL, ?, 1, ?, ?, ?, ?, 1, ?, ?, ?)`
    )
    .run(
      username,
      passwordHash,
      name,
      color,
      now,
      req.user.id,
      language,
      normalized.source,
      description,
      now,
      botToken,
      apiEnabled ? 1 : 0
    );

  const bot = db.prepare("SELECT * FROM users WHERE id = ?").get(info.lastInsertRowid);

  postBotMessage(
    bot,
    req.user.id,
    apiEnabled
      ? "Бот «" + name + "» создан. Включён HTTP Bot API — токен и адрес API есть в разделе «Мои боты».\n" +
          "Внешняя программа может забирать сообщения через getUpdates и отвечать через sendMessage.\n" +
          "Код из редактора при этом не запускается."
      : "Бот «" + name + "» создан на языке " + normalized.label + ".\n" +
          "Отправьте сообщение — каждая строка попадёт в stdin программы, а всё, что она выведет в stdout, появится здесь.\n" +
          "Изменить код можно в разделе «Мои боты».",
    false
  );

  res.json(botToPublic(bot));
});

app.put("/api/bots/:id", authMiddleware, (req, res) => {
  const bot = getOwnBot(req.user.id, req.params.id);
  if (!bot) return res.status(404).json({ error: "Бот не найден" });

  const updates = [];
  const values = [];
  let label = null;
  let restartNeeded = false;

  if (Object.prototype.hasOwnProperty.call(req.body, "name")) {
    const name = String(req.body.name || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
    if (!name) return res.status(400).json({ error: "Введите имя бота" });
    if (name.length > BOT_NAME_MAX_LENGTH) {
      return res.status(400).json({ error: "Имя бота слишком длинное (макс. 60 символов)" });
    }
    updates.push("display_name = ?");
    values.push(name);
  }

  if (Object.prototype.hasOwnProperty.call(req.body, "description")) {
    updates.push("bot_description = ?");
    values.push(String(req.body.description || "").trim().slice(0, BOT_DESCRIPTION_MAX_LENGTH));
  }

  let language = bot.bot_language;
  if (Object.prototype.hasOwnProperty.call(req.body, "language") && req.body.language) {
    language = String(req.body.language);
  }

  const willBeApi = Object.prototype.hasOwnProperty.call(req.body, "apiEnabled")
    ? !!req.body.apiEnabled
    : !!bot.bot_api;

  if (Object.prototype.hasOwnProperty.call(req.body, "source") || language !== bot.bot_language) {
    let normalized;
    if (willBeApi) {
      normalized = {
        source: Object.prototype.hasOwnProperty.call(req.body, "source")
          ? String(req.body.source || "")
          : bot.bot_source || "",
        label: "HTTP Bot API",
      };
    } else {
      normalized = normalizeBotSource(
        Object.prototype.hasOwnProperty.call(req.body, "source") ? req.body.source : undefined,
        language
      );
    }
    if (normalized.error) return res.status(400).json({ error: normalized.error });
    label = normalized.label;
    updates.push("bot_language = ?", "bot_source = ?");
    values.push(language, normalized.source);
    restartNeeded = true;
  }

  if (Object.prototype.hasOwnProperty.call(req.body, "enabled")) {
    updates.push("bot_enabled = ?");
    values.push(req.body.enabled ? 1 : 0);
    restartNeeded = true;
  }

  if (Object.prototype.hasOwnProperty.call(req.body, "apiEnabled")) {
    updates.push("bot_api = ?");
    values.push(req.body.apiEnabled ? 1 : 0);
    restartNeeded = true;
  }

  if (!updates.length) return res.json(botToPublic(bot));

  updates.push("bot_updated_at = ?");
  values.push(Date.now(), bot.id);
  db.prepare(`UPDATE users SET ${updates.join(", ")} WHERE id = ?`).run(...values);

  if (restartNeeded) botEngine.stop(bot.id);

  const updated = db.prepare("SELECT * FROM users WHERE id = ?").get(bot.id);
  res.json(botToPublic(updated));
});

app.post("/api/bots/:id/restart", authMiddleware, (req, res) => {
  const bot = getOwnBot(req.user.id, req.params.id);
  if (!bot) return res.status(404).json({ error: "Бот не найден" });
  botEngine.stop(bot.id);
  res.json({ ok: true, running: false });
});

app.post("/api/bots/:id/token", authMiddleware, (req, res) => {
  const bot = getOwnBot(req.user.id, req.params.id);
  if (!bot) return res.status(404).json({ error: "Бот не найден" });
  const token = newBotToken();
  db.prepare("UPDATE users SET bot_token = ?, bot_updated_at = ? WHERE id = ?").run(token, Date.now(), bot.id);
  res.json({ ok: true, token });
});

app.delete("/api/bots/:id", authMiddleware, (req, res) => {
  const bot = getOwnBot(req.user.id, req.params.id);
  if (!bot) return res.status(404).json({ error: "Бот не найден" });

  botEngine.stop(bot.id);
  db.transaction(() => {
    db.prepare(
      "DELETE FROM message_reactions WHERE message_id IN (SELECT id FROM messages WHERE from_user = ? OR to_user = ?)"
    ).run(bot.id, bot.id);
    db.prepare(
      "DELETE FROM poll_votes WHERE message_id IN (SELECT id FROM messages WHERE from_user = ? OR to_user = ?)"
    ).run(bot.id, bot.id);
    db.prepare(
      "DELETE FROM polls WHERE message_id IN (SELECT id FROM messages WHERE from_user = ? OR to_user = ?)"
    ).run(bot.id, bot.id);
    db.prepare(
      "DELETE FROM pinned_messages WHERE message_id IN (SELECT id FROM messages WHERE from_user = ? OR to_user = ?)"
    ).run(bot.id, bot.id);
    db.prepare("DELETE FROM bot_updates WHERE bot_id = ?").run(bot.id);
    db.prepare("DELETE FROM bot_callback_queries WHERE bot_id = ?").run(bot.id);
    db.prepare("DELETE FROM messages WHERE from_user = ? OR to_user = ?").run(bot.id, bot.id);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(bot.id);
    db.prepare("DELETE FROM users WHERE id = ?").run(bot.id);
  })();
  botEngine.removeRuntime(bot.id);

  res.json({ ok: true, deletedBotId: bot.id });
});

/* ---------------- TELEGRAM-COMPATIBLE HTTP BOT API ---------------- */
// Адрес: /bot<TOKEN>/<method>. Поддерживаются getMe, getUpdates, sendMessage,
// editMessageText, deleteMessage, sendChatAction и answerCallbackQuery.
// Бот пишет только владельцу: chat_id равен id владельца.

async function botApiHandler(req, res, token, method) {
  try {
    const bot = db.prepare("SELECT * FROM users WHERE is_bot = 1 AND bot_token = ?").get(token);
    if (!bot) return tgError(res, 401, "Unauthorized");

    const name = String(method || "").toLowerCase();
    const params = Object.assign({}, req.query || {}, req.body && typeof req.body === "object" ? req.body : {});

    if (name === "getme") {
      return res.json({
        ok: true,
        result: {
          id: bot.id,
          is_bot: true,
          first_name: bot.display_name,
          username: bot.username,
        },
      });
    }

    if (!bot.bot_api) return tgError(res, 403, "Forbidden: HTTP Bot API is disabled");
    if (!bot.bot_enabled) return tgError(res, 403, "Forbidden: bot is disabled");

    if (name === "getupdates") {
      const offset = Math.max(0, toInt(params.offset, 0));
      const limit = Math.max(1, Math.min(toInt(params.limit, 100), 100));
      const timeout = Math.max(0, Math.min(toInt(params.timeout, 0), 25));
      const deadline = Date.now() + timeout * 1000;

      if (offset > 0) {
        db.prepare("DELETE FROM bot_updates WHERE bot_id = ? AND id < ?").run(bot.id, offset);
      }

      let rows = [];
      for (;;) {
        rows = db
          .prepare("SELECT * FROM bot_updates WHERE bot_id = ? AND id >= ? ORDER BY id ASC LIMIT ?")
          .all(bot.id, offset, limit);
        if (rows.length || Date.now() >= deadline) break;
        await delay(350);
      }

      const result = rows.map(row => {
        let payload = {};
        try {
          payload = JSON.parse(row.payload);
        } catch (e) {
          payload = {};
        }
        return Object.assign({ update_id: row.id }, payload);
      });
      return res.json({ ok: true, result });
    }

    if (name === "sendmessage") {
      const ownerId = bot.bot_owner_id;
      const chatId = toInt(params.chat_id, 0);
      if (chatId !== ownerId) {
        return tgError(res, 403, "Forbidden: bot can write only to its owner");
      }
      let text = String(params.text == null ? "" : params.text);
      if (!text.trim()) return tgError(res, 400, "Bad Request: message text is empty");
      if (text.length > 4000) text = text.slice(0, 4000);

      let replyTo = null;
      const replyId = toInt(params.reply_to_message_id, 0);
      if (replyId) {
        const target = db.prepare("SELECT * FROM messages WHERE id = ?").get(replyId);
        if (
          target &&
          !target.group_id &&
          ((target.from_user === ownerId && target.to_user === bot.id) ||
            (target.from_user === bot.id && target.to_user === ownerId))
        ) {
          replyTo = target.id;
        }
      }

      const markup = normalizeInlineKeyboard(params.reply_markup);
      const now = Date.now();
      const info = db
        .prepare(
          "INSERT INTO messages (from_user, to_user, text, type, created_at, read, markup, reply_to) " +
            "VALUES (?, ?, ?, 'text', ?, 0, ?, ?)"
        )
        .run(bot.id, ownerId, text, now, markup ? JSON.stringify(markup) : null, replyTo);

      const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(info.lastInsertRowid);
      const owner = db.prepare("SELECT * FROM users WHERE id = ?").get(ownerId);
      const payload = messageToPublic(row, ownerId);
      payload.isBot = true;
      emitToUser(ownerId, "new_message", payload);
      return res.json({ ok: true, result: tgMessageFromRow(row, owner) });
    }

    if (name === "editmessagetext") {
      const messageId = toInt(params.message_id, 0);
      const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(messageId);
      if (!row || row.from_user !== bot.id || row.to_user !== bot.bot_owner_id) {
        return tgError(res, 404, "Not Found: message");
      }
      let text = String(params.text == null ? "" : params.text);
      if (!text.trim()) return tgError(res, 400, "Bad Request: message text is empty");
      if (text.length > 4000) text = text.slice(0, 4000);

      const hasMarkup = Object.prototype.hasOwnProperty.call(params, "reply_markup");
      const markup = hasMarkup ? normalizeInlineKeyboard(params.reply_markup) : null;
      db.prepare("UPDATE messages SET text = ?, edited = 1, markup = ? WHERE id = ?").run(
        text,
        markup ? JSON.stringify(markup) : null,
        messageId
      );
      const updated = db.prepare("SELECT * FROM messages WHERE id = ?").get(messageId);
      const payload = messageToPublic(updated, bot.bot_owner_id);
      payload.isBot = true;
      emitToUser(bot.bot_owner_id, "message_updated", payload);
      const owner = db.prepare("SELECT * FROM users WHERE id = ?").get(bot.bot_owner_id);
      return res.json({ ok: true, result: tgMessageFromRow(updated, owner) });
    }

    if (name === "deletemessage") {
      const messageId = toInt(params.message_id, 0);
      const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(messageId);
      if (!row || row.from_user !== bot.id || row.to_user !== bot.bot_owner_id) {
        return tgError(res, 404, "Not Found: message");
      }
      db.prepare("UPDATE messages SET deleted_for_everyone = 1 WHERE id = ?").run(messageId);
      emitToUser(bot.bot_owner_id, "message_deleted", { id: messageId, mode: "everyone", deletedBy: bot.id });
      return res.json({ ok: true, result: true });
    }

    if (name === "sendchataction") {
      emitToUser(bot.bot_owner_id, "typing", { from: bot.id, fromName: bot.display_name });
      return res.json({ ok: true, result: true });
    }

    if (name === "answercallbackquery") {
      const id = String(params.callback_query_id || "");
      const row = id ? db.prepare("SELECT * FROM bot_callback_queries WHERE id = ? AND bot_id = ?").get(id, bot.id) : null;
      if (row) {
        db.prepare("DELETE FROM bot_callback_queries WHERE id = ?").run(id);
        const text = String(params.text || "").slice(0, 200);
        if (text) emitToUser(row.user_id, "toast", { text });
      }
      return res.json({ ok: true, result: true });
    }

    if (name === "deletewebhook") return res.json({ ok: true, result: true });
    if (name === "setwebhook") return tgError(res, 501, "Webhook is not supported; use getUpdates");

    return tgError(res, 404, "Not Found: method " + method);
  } catch (err) {
    console.error("bot api error:", err);
    return tgError(res, 500, "Internal Server Error");
  }
}

app.use((req, res, next) => {
  const match = req.path.match(/^\/bot([A-Za-z0-9_-]+)\/([A-Za-z0-9_]+)$/);
  if (!match) return next();
  botApiHandler(req, res, match[1], match[2]);
});

function buildReplyPreview(replyMsg) {
  // Формирует краткое превью сообщения, на которое отвечают
  if (!replyMsg) return null;
  const deleted = !!replyMsg.deleted_for_everyone;
  let previewText = "";
  if (deleted) {
    previewText = "Сообщение удалено";
  } else if (replyMsg.type && replyMsg.type !== "text") {
    previewText = mediaLabel(replyMsg.type) + (replyMsg.text ? " " + replyMsg.text : "");
  } else {
    previewText = replyMsg.text || "";
  }
  const author = db.prepare("SELECT display_name FROM users WHERE id = ?").get(replyMsg.from_user);
  return {
    id: replyMsg.id,
    from: replyMsg.from_user,
    fromName: author ? author.display_name : "",
    text: previewText.slice(0, 120),
    type: replyMsg.type || "text",
    mediaUrl: deleted ? null : replyMsg.media_url,
    deleted,
  };
}

const REACTION_KEYS = new Set(["like", "love", "laugh", "wow", "sad", "fire"]);

function getMessageReactions(messageId) {
  const rows = db
    .prepare("SELECT reaction, user_id FROM message_reactions WHERE message_id = ? ORDER BY created_at ASC")
    .all(messageId);
  const result = {};
  rows.forEach(row => {
    if (!result[row.reaction]) result[row.reaction] = [];
    result[row.reaction].push(row.user_id);
  });
  return result;
}

function getMessagePoll(messageId) {
  const poll = db.prepare("SELECT * FROM polls WHERE message_id = ?").get(messageId);
  if (!poll) return null;
  let options = [];
  try {
    options = JSON.parse(poll.options);
  } catch (e) {
    options = [];
  }
  if (!Array.isArray(options)) options = [];
  const votes = db
    .prepare("SELECT user_id, option_index FROM poll_votes WHERE message_id = ? ORDER BY rowid ASC")
    .all(messageId);
  return {
    question: poll.question,
    multi: !!poll.multi,
    options: options.map((text, index) => ({
      text: String(text),
      voters: votes.filter(v => v.option_index === index).map(v => v.user_id),
    })),
  };
}

function parseMessageMarkup(value) {
  if (!value) return null;
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    if (parsed && Array.isArray(parsed.inline_keyboard)) return parsed;
  } catch (e) {
    /* ignore broken markup */
  }
  return null;
}

function canAccessMessage(msg, userId) {
  if (!msg) return false;
  if (msg.group_id) return isGroupMember(msg.group_id, userId);
  return msg.from_user === userId || msg.to_user === userId;
}

function messageChatKey(msg) {
  if (msg.group_id) return "g:" + msg.group_id;
  const a = Math.min(msg.from_user, msg.to_user);
  const b = Math.max(msg.from_user, msg.to_user);
  return "u:" + a + ":" + b;
}

function chatKeyFromQuery(userId, groupId, otherId) {
  const gid = parseInt(groupId, 10);
  if (gid) {
    if (!isGroupMember(gid, userId)) return null;
    return "g:" + gid;
  }
  const oid = parseInt(otherId, 10);
  if (!oid || oid === userId) return null;
  const a = Math.min(userId, oid);
  const b = Math.max(userId, oid);
  return "u:" + a + ":" + b;
}

function chatParticipantIds(msg) {
  return msg.group_id ? groupMemberIds(msg.group_id) : [...new Set([msg.from_user, msg.to_user])];
}

function emitChatEvent(msg, event, payload) {
  if (msg.group_id) {
    emitToGroup(msg.group_id, event, payload);
    return;
  }
  [...new Set([msg.from_user, msg.to_user])].forEach(uid => emitToUser(uid, event, payload));
}

function emitMessageUpdated(messageId) {
  const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(messageId);
  if (!row) return;
  const payload = messageToPublic(row, row.from_user);
  emitChatEvent(row, "message_updated", payload);
}

function messageToPublic(r, myId) {
  const isGroup = !!r.group_id;
  let deletedForMe;
  if (isGroup) {
    deletedForMe =
      !!r.deleted_for_everyone ||
      !!db.prepare("SELECT 1 FROM group_message_deletes WHERE message_id = ? AND user_id = ?").get(r.id, myId);
  } else {
    deletedForMe =
      r.deleted_for_everyone ||
      (r.from_user === myId && r.deleted_for_sender) ||
      (r.to_user === myId && r.deleted_for_receiver);
  }

  let replyTo = null;
  if (r.reply_to) {
    const replyMsg = db.prepare("SELECT * FROM messages WHERE id = ?").get(r.reply_to);
    replyTo = buildReplyPreview(replyMsg);
  }

  let fromName = r.sender_name;
  if (!fromName) {
    const author = db.prepare("SELECT display_name, color, avatar_url FROM users WHERE id = ?").get(r.from_user);
    fromName = author ? author.display_name : "";
    if (author) {
      r.sender_color = r.sender_color || author.color;
      r.sender_avatar = r.sender_avatar || author.avatar_url;
    }
  }

  const deleted = !!r.deleted_for_everyone;
  return {
    id: r.id,
    from: r.from_user,
    fromName: fromName || null,
    fromColor: r.sender_color || null,
    fromAvatar: r.sender_avatar || null,
    to: isGroup ? null : r.to_user,
    groupId: r.group_id || null,
    text: deleted ? "Сообщение удалено" : r.text,
    type: r.type || "text",
    mediaUrl: deleted ? null : r.media_url,
    mediaName: deleted ? null : r.media_name,
    mediaMeta: deleted ? null : parseMediaMeta(r.media_meta),
    createdAt: r.created_at,
    read: !!r.read,
    deleteAt: r.delete_at || null,
    deleted,
    deletedForMe: !!deletedForMe,
    edited: !!r.edited,
    replyTo,
    botError: !!r.bot_error,
    markup: deleted ? null : parseMessageMarkup(r.markup),
    forwardedFrom: r.forwarded_from || null,
    forwardedName: r.forwarded_name || null,
    reactions: deleted ? {} : getMessageReactions(r.id),
    poll: deleted ? null : getMessagePoll(r.id),
  };
}

/* ---------------- HTTP Bot API helpers ---------------- */
function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function toInt(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

function tgUser(user) {
  return {
    id: user.id,
    is_bot: !!user.is_bot,
    first_name: user.display_name || user.username || "Пользователь",
    username: user.username || undefined,
  };
}

function tgMessageFromRow(row, owner) {
  const from = db.prepare("SELECT * FROM users WHERE id = ?").get(row.from_user);
  const ownerRow = owner || db.prepare("SELECT * FROM users WHERE id = ?").get(row.to_user);
  const markup = parseMessageMarkup(row.markup);
  return {
    message_id: row.id,
    from: tgUser(from || { id: row.from_user, display_name: "Бот" }),
    chat: {
      id: ownerRow ? ownerRow.id : row.to_user,
      type: "private",
      first_name: ownerRow ? ownerRow.display_name : "Чат",
      username: ownerRow ? ownerRow.username : undefined,
    },
    date: Math.floor(row.created_at / 1000),
    text: row.text || "",
    ...(row.reply_to ? { reply_to_message_id: row.reply_to } : {}),
    ...(markup ? { reply_markup: markup } : {}),
  };
}

function queueBotUpdate(botId, payload) {
  db.prepare("INSERT INTO bot_updates (bot_id, payload, created_at) VALUES (?, ?, ?)").run(
    botId,
    JSON.stringify(payload),
    Date.now()
  );
}

function normalizeInlineKeyboard(value) {
  if (value === undefined || value === null || value === "") return null;
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch (e) {
      return null;
    }
  }
  if (!parsed || !Array.isArray(parsed.inline_keyboard)) return null;
  const keyboard = parsed.inline_keyboard
    .slice(0, 8)
    .map(row =>
      (Array.isArray(row) ? row : [])
        .slice(0, 5)
        .map(btn => {
          if (!btn || typeof btn !== "object") return null;
          const text = String(btn.text || "").trim().slice(0, 64);
          if (!text) return null;
          if (btn.url) {
            const url = String(btn.url);
            if (!/^https?:\/\//i.test(url)) return null;
            return { text, url: url.slice(0, 2048) };
          }
          if (btn.callback_data !== undefined) {
            const cb = String(btn.callback_data).slice(0, 64);
            if (!cb) return null;
            return { text, callback_data: cb };
          }
          return null;
        })
        .filter(Boolean)
    )
    .filter(row => row.length);
  return keyboard.length ? { inline_keyboard: keyboard } : null;
}

function tgError(res, code, description) {
  return res.status(code).json({ ok: false, error_code: code, description });
}

app.get("/api/messages/:otherId", authMiddleware, (req, res) => {
  const otherId = parseInt(req.params.otherId, 10);
  const rows = db
    .prepare(
      `
      SELECT * FROM messages
      WHERE group_id IS NULL
        AND ((from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?))
      ORDER BY created_at ASC
    `
    )
    .all(req.user.id, otherId, otherId, req.user.id);

  db.prepare("UPDATE messages SET read = 1 WHERE from_user = ? AND to_user = ? AND group_id IS NULL").run(
    otherId,
    req.user.id
  );

  // Сообщаем отправителю, что его сообщения прочитаны (галочки в личном чате).
  emitToUser(otherId, "messages_read", { by: req.user.id });

  const visible = rows.filter(r => {
    if (r.from_user === req.user.id && r.deleted_for_sender) return false;
    if (r.to_user === req.user.id && r.deleted_for_receiver) return false;
    return true;
  });

  res.json(visible.map(r => messageToPublic(r, req.user.id)));
});

app.get("/api/conversations", authMiddleware, (req, res) => {
  const myId = req.user.id;
  const rows = db
    .prepare(
      `
      SELECT u.id, u.username, u.display_name, u.color, u.avatar_url, u.is_bot, u.bot_language, u.bot_api, u.bot_builtin,
        (SELECT text FROM messages m2 WHERE m2.group_id IS NULL AND ((m2.from_user=u.id AND m2.to_user=@me) OR (m2.from_user=@me AND m2.to_user=u.id))
          AND NOT (m2.deleted_for_everyone OR (m2.from_user=@me AND m2.deleted_for_sender) OR (m2.to_user=@me AND m2.deleted_for_receiver))
          ORDER BY m2.created_at DESC, m2.id DESC LIMIT 1) AS last_text,
        (SELECT type FROM messages m2 WHERE m2.group_id IS NULL AND ((m2.from_user=u.id AND m2.to_user=@me) OR (m2.from_user=@me AND m2.to_user=u.id))
          AND NOT (m2.deleted_for_everyone OR (m2.from_user=@me AND m2.deleted_for_sender) OR (m2.to_user=@me AND m2.deleted_for_receiver))
          ORDER BY m2.created_at DESC, m2.id DESC LIMIT 1) AS last_type,
        (SELECT created_at FROM messages m2 WHERE m2.group_id IS NULL AND ((m2.from_user=u.id AND m2.to_user=@me) OR (m2.from_user=@me AND m2.to_user=u.id))
          AND NOT (m2.deleted_for_everyone OR (m2.from_user=@me AND m2.deleted_for_sender) OR (m2.to_user=@me AND m2.deleted_for_receiver))
          ORDER BY m2.created_at DESC, m2.id DESC LIMIT 1) AS last_time,
        (SELECT COUNT(*) FROM messages m3 WHERE m3.from_user=u.id AND m3.to_user=@me AND m3.group_id IS NULL AND m3.read=0 AND m3.deleted_for_receiver=0) AS unread
      FROM users u
      WHERE u.id IN (
        SELECT to_user FROM messages WHERE from_user = @me AND group_id IS NULL
        UNION
        SELECT from_user FROM messages WHERE to_user = @me AND group_id IS NULL
      )
      ORDER BY last_time DESC
    `
    )
    .all({ me: myId });

  const list = rows.map(r => ({
    id: r.id,
    type: "user",
    username: r.username,
    displayName: r.display_name,
    color: r.color,
    avatarUrl: r.avatar_url,
    isBot: !!r.is_bot,
    isBuiltin: r.bot_builtin === "vobla",
    isSaved: false,
    botLanguage: r.bot_language || null,
    apiEnabled: !!r.bot_api,
    lastText: r.last_type && r.last_type !== "text" ? mediaLabel(r.last_type) : r.last_text,
    lastTime: r.last_time,
    unread: r.unread,
  }));

  // «Избранное» — чат с самим собой. Он есть у каждого, даже до первой заметки.
  const selfChat = list.find(c => c.id === myId);
  if (selfChat) {
    Object.assign(selfChat, { displayName: "Избранное", username: "saved", color: "#64748b", isSaved: true, avatarUrl: null });
  } else {
    list.push({
      id: myId,
      type: "user",
      username: "saved",
      displayName: "Избранное",
      color: "#64748b",
      avatarUrl: null,
      isBot: false,
      isBuiltin: false,
      isSaved: true,
      lastText: "",
      lastTime: 0,
      unread: 0,
    });
  }

  // Вобла видна сразу после регистрации, даже если с ней ещё не писались.
  const vobla = getBuiltinBot();
  if (vobla && !list.some(c => c.id === vobla.id)) {
    list.push({
      id: vobla.id,
      type: "user",
      username: vobla.username,
      displayName: vobla.display_name,
      color: vobla.color,
      avatarUrl: vobla.avatar_url,
      isBot: true,
      isBuiltin: true,
      isSaved: false,
      botLanguage: "builtin",
      apiEnabled: false,
      lastText: "Знакомство с Воблой",
      lastTime: 0,
      unread: 0,
    });
  } else if (vobla) {
    const v = list.find(c => c.id === vobla.id);
    if (v) v.isBuiltin = true;
  }

  res.json(list);
});

function mediaLabel(type) {
  if (type === "image") return "Фото";
  if (type === "video") return "Видео";
  if (type === "audio") return "Аудио";
  if (type === "folder") return "Папка";
  return "Файл";
}

/* ---------------- ROUTES: ГРУППОВЫЕ ЧАТЫ ---------------- */

app.get("/api/groups", authMiddleware, (req, res) => {
  const myId = req.user.id;
  const rows = db
    .prepare(
      `
      SELECT g.*,
        (SELECT COUNT(*) FROM group_members gm WHERE gm.group_id = g.id) AS members_count,
        (SELECT m2.text FROM messages m2
          WHERE m2.group_id = g.id AND NOT m2.deleted_for_everyone
            AND NOT EXISTS (SELECT 1 FROM group_message_deletes d WHERE d.message_id = m2.id AND d.user_id = @me)
          ORDER BY m2.created_at DESC, m2.id DESC LIMIT 1) AS last_text,
        (SELECT m2.type FROM messages m2
          WHERE m2.group_id = g.id AND NOT m2.deleted_for_everyone
            AND NOT EXISTS (SELECT 1 FROM group_message_deletes d WHERE d.message_id = m2.id AND d.user_id = @me)
          ORDER BY m2.created_at DESC, m2.id DESC LIMIT 1) AS last_type,
        (SELECT m2.created_at FROM messages m2
          WHERE m2.group_id = g.id AND NOT m2.deleted_for_everyone
            AND NOT EXISTS (SELECT 1 FROM group_message_deletes d WHERE d.message_id = m2.id AND d.user_id = @me)
          ORDER BY m2.created_at DESC, m2.id DESC LIMIT 1) AS last_time,
        (SELECT COUNT(*) FROM messages m3
          WHERE m3.group_id = g.id AND m3.id > my.last_read_id AND m3.from_user <> @me
            AND NOT m3.deleted_for_everyone
            AND NOT EXISTS (SELECT 1 FROM group_message_deletes d2 WHERE d2.message_id = m3.id AND d2.user_id = @me)) AS unread
      FROM groups g
      JOIN group_members my ON my.group_id = g.id AND my.user_id = @me
      ORDER BY last_time DESC
    `
    )
    .all({ me: myId });

  res.json(
    rows.map(r => ({
      id: r.id,
      type: "group",
      name: r.name,
      displayName: r.name,
      color: r.color,
      avatarUrl: r.avatar_url || null,
      membersCount: r.members_count,
      lastText: r.last_type && r.last_type !== "text" ? mediaLabel(r.last_type) : r.last_text,
      lastTime: r.last_time,
      unread: r.unread,
    }))
  );
});

app.post("/api/groups", authMiddleware, (req, res) => {
  const name = (req.body.name || "").trim();
  if (!name) return res.status(400).json({ error: "Введите название группы" });
  if (name.length > 80) return res.status(400).json({ error: "Название группы слишком длинное (макс. 80 символов)" });

  let memberIds = Array.isArray(req.body.memberIds) ? req.body.memberIds.map(Number).filter(Boolean) : [];
  memberIds = [...new Set(memberIds)].filter(id => id !== req.user.id);
  memberIds = memberIds.filter(id => db.prepare("SELECT id FROM users WHERE id = ? AND is_bot = 0").get(id));
  if (memberIds.length === 0) return res.status(400).json({ error: "Добавьте хотя бы одного участника" });

  const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  const now = Date.now();
  const info = db
    .prepare("INSERT INTO groups (name, color, created_by, created_at) VALUES (?, ?, ?, ?)")
    .run(name, color, req.user.id, now);
  const groupId = info.lastInsertRowid;

  const addMember = db.prepare(
    "INSERT INTO group_members (group_id, user_id, role, joined_at, last_read_id) VALUES (?, ?, ?, ?, 0)"
  );
  db.transaction(() => {
    addMember.run(groupId, req.user.id, "owner", now);
    memberIds.forEach(id => addMember.run(groupId, id, "member", now));
  })();

  const allIds = [req.user.id, ...memberIds];
  notifyGroupsChanged(allIds);

  const group = db.prepare("SELECT * FROM groups WHERE id = ?").get(groupId);
  res.json({ ...groupToPublic(group), membersCount: allIds.length });
});

app.get("/api/groups/:id", authMiddleware, (req, res) => {
  const groupId = parseInt(req.params.id, 10);
  if (!isGroupMember(groupId, req.user.id)) return res.status(403).json({ error: "Вы не участник этой группы" });

  const group = db.prepare("SELECT * FROM groups WHERE id = ?").get(groupId);
  if (!group) return res.status(404).json({ error: "Группа не найдена" });

  const members = db
    .prepare(
      `
      SELECT u.id, u.username, u.display_name, u.color, u.avatar_url, gm.role
      FROM group_members gm
      JOIN users u ON u.id = gm.user_id
      WHERE gm.group_id = ?
      ORDER BY (gm.role = 'owner') DESC, u.display_name COLLATE NOCASE
    `
    )
    .all(groupId);

  const role = getGroupRole(groupId, req.user.id);
  res.json({
    ...groupToPublic(group),
    isOwner: role === "owner",
    members: members.map(m => ({
      id: m.id,
      username: m.username,
      displayName: m.display_name,
      color: m.color,
      avatarUrl: m.avatar_url,
      role: m.role,
    })),
  });
});

app.put("/api/groups/:id", authMiddleware, (req, res) => {
  const groupId = parseInt(req.params.id, 10);
  const role = getGroupRole(groupId, req.user.id);
  if (!role) return res.status(403).json({ error: "Вы не участник этой группы" });
  if (role !== "owner") return res.status(403).json({ error: "Переименовать группу может только владелец" });

  const name = (req.body.name || "").trim();
  if (!name) return res.status(400).json({ error: "Введите название группы" });
  if (name.length > 80) return res.status(400).json({ error: "Название группы слишком длинное (макс. 80 символов)" });

  db.prepare("UPDATE groups SET name = ? WHERE id = ?").run(name, groupId);
  emitToGroup(groupId, "groups_changed");
  res.json({ ok: true, name });
});

app.post("/api/groups/:id/avatar", authMiddleware, uploadLimiter, (req, res) => {
  const groupId = parseInt(req.params.id, 10);
  const role = getGroupRole(groupId, req.user.id);
  if (role !== "owner") return res.status(403).json({ error: "Сменить аватарку группы может только владелец" });

  groupAvatarUpload.single("avatar")(req, res, err => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: "Файл не получен" });
    const url = `/uploads/avatars/${req.file.filename}`;
    db.prepare("UPDATE groups SET avatar_url = ? WHERE id = ?").run(url, groupId);
    emitToGroup(groupId, "groups_changed");
    res.json({ avatarUrl: url });
  });
});

app.post("/api/groups/:id/members", authMiddleware, (req, res) => {
  const groupId = parseInt(req.params.id, 10);
  if (!isGroupMember(groupId, req.user.id)) return res.status(403).json({ error: "Вы не участник этой группы" });

  let memberIds = Array.isArray(req.body.memberIds) ? req.body.memberIds.map(Number).filter(Boolean) : [];
  memberIds = [...new Set(memberIds)].filter(id => id !== req.user.id);
  memberIds = memberIds.filter(id => db.prepare("SELECT id FROM users WHERE id = ? AND is_bot = 0").get(id));
  if (memberIds.length === 0) return res.status(400).json({ error: "Не выбрано ни одного участника" });

  const addMember = db.prepare(
    "INSERT OR IGNORE INTO group_members (group_id, user_id, role, joined_at, last_read_id) VALUES (?, ?, 'member', ?, 0)"
  );
  const now = Date.now();
  const added = [];
  memberIds.forEach(id => {
    const info = addMember.run(groupId, id, now);
    if (info.changes > 0) added.push(id);
  });

  notifyGroupsChanged([...groupMemberIds(groupId), ...added]);

  const group = db.prepare("SELECT * FROM groups WHERE id = ?").get(groupId);
  res.json({ ok: true, added });
});

app.delete("/api/groups/:id/members/:userId", authMiddleware, (req, res) => {
  const groupId = parseInt(req.params.id, 10);
  const targetId = parseInt(req.params.userId, 10);
  const role = getGroupRole(groupId, req.user.id);
  if (!role) return res.status(403).json({ error: "Вы не участник этой группы" });

  const group = db.prepare("SELECT * FROM groups WHERE id = ?").get(groupId);
  if (!group) return res.status(404).json({ error: "Группа не найдена" });
  if (!isGroupMember(groupId, targetId)) return res.status(404).json({ error: "Пользователь не состоит в группе" });

  if (targetId !== req.user.id && role !== "owner") {
    return res.status(403).json({ error: "Удалять участников может только владелец" });
  }
  if (targetId === group.created_by) {
    return res.status(400).json({ error: "Владелец не может покинуть группу — удалите группу целиком" });
  }

  db.prepare("DELETE FROM group_members WHERE group_id = ? AND user_id = ?").run(groupId, targetId);

  (onlineUsers.get(targetId) || []).forEach(sid => io.to(sid).emit("group_removed", { groupId }));
  notifyGroupsChanged(groupMemberIds(groupId));

  res.json({ ok: true });
});

app.delete("/api/groups/:id", authMiddleware, (req, res) => {
  const groupId = parseInt(req.params.id, 10);
  const role = getGroupRole(groupId, req.user.id);
  if (!role) return res.status(403).json({ error: "Вы не участник этой группы" });
  if (role !== "owner") return res.status(403).json({ error: "Удалить группу может только владелец" });

  const members = groupMemberIds(groupId);
  members.forEach(uid => {
    (onlineUsers.get(uid) || []).forEach(sid => io.to(sid).emit("group_deleted", { groupId }));
  });

  const groupBackgroundUrls = db
    .prepare("SELECT url FROM chat_backgrounds WHERE chat_key = ?")
    .all("g:" + groupId)
    .map(r => r.url);

  db.transaction(() => {
    db.prepare(
      "DELETE FROM group_message_deletes WHERE message_id IN (SELECT id FROM messages WHERE group_id = ?)"
    ).run(groupId);
    db.prepare("DELETE FROM messages WHERE group_id = ?").run(groupId);
    db.prepare("DELETE FROM group_members WHERE group_id = ?").run(groupId);
    db.prepare("DELETE FROM groups WHERE id = ?").run(groupId);
    db.prepare("DELETE FROM chat_backgrounds WHERE chat_key = ?").run("g:" + groupId);
  })();
  groupBackgroundUrls.forEach(removeUploadByUrl);

  res.json({ ok: true });
});

app.get("/api/groups/:id/messages", authMiddleware, (req, res) => {
  const groupId = parseInt(req.params.id, 10);
  if (!isGroupMember(groupId, req.user.id)) return res.status(403).json({ error: "Вы не участник этой группы" });

  const rows = db
    .prepare(
      `
      SELECT m.*, u.display_name AS sender_name, u.color AS sender_color, u.avatar_url AS sender_avatar
      FROM messages m
      JOIN users u ON u.id = m.from_user
      WHERE m.group_id = ?
        AND NOT EXISTS (SELECT 1 FROM group_message_deletes d WHERE d.message_id = m.id AND d.user_id = ?)
      ORDER BY m.created_at ASC, m.id ASC
    `
    )
    .all(groupId, req.user.id);

  const maxRow = db.prepare("SELECT MAX(id) AS max_id FROM messages WHERE group_id = ?").get(groupId);
  const maxId = maxRow && maxRow.max_id ? maxRow.max_id : 0;
  db.prepare("UPDATE group_members SET last_read_id = ? WHERE group_id = ? AND user_id = ? AND last_read_id < ?").run(
    maxId,
    groupId,
    req.user.id,
    maxId
  );

  res.json(rows.map(r => messageToPublic(r, req.user.id)));
});

/* ---------------- ROUTES: РЕДАКТИРОВАНИЕ / УДАЛЕНИЕ СООБЩЕНИЙ ---------------- */

app.delete("/api/messages/:id", authMiddleware, (req, res) => {
  const msgId = parseInt(req.params.id, 10);
  const { mode } = req.query; // "everyone" | "me"
  const msg = db.prepare("SELECT * FROM messages WHERE id = ?").get(msgId);
  if (!msg) return res.status(404).json({ error: "Сообщение не найдено" });

  /* ---------- Групповое сообщение ---------- */
  if (msg.group_id) {
    const groupId = msg.group_id;
    if (!isGroupMember(groupId, req.user.id)) {
      return res.status(403).json({ error: "Нет доступа к этому сообщению" });
    }

    if (mode === "everyone") {
      const role = getGroupRole(groupId, req.user.id);
      if (msg.from_user !== req.user.id && role !== "owner") {
        return res.status(403).json({ error: "Удалить у всех может только автор или владелец группы" });
      }
      const wasPinned = !!db.prepare("SELECT 1 FROM pinned_messages WHERE message_id = ?").get(msgId);
      saveMessageToTrash(msg, req.user.id, "everyone");
      db.transaction(() => {
        db.prepare("UPDATE messages SET deleted_for_everyone = 1 WHERE id = ?").run(msgId);
        db.prepare("DELETE FROM message_reactions WHERE message_id = ?").run(msgId);
        db.prepare("DELETE FROM poll_votes WHERE message_id = ?").run(msgId);
        db.prepare("DELETE FROM polls WHERE message_id = ?").run(msgId);
        db.prepare("DELETE FROM pinned_messages WHERE message_id = ?").run(msgId);
      })();
      emitToGroup(groupId, "message_deleted", { id: msgId, mode, deletedBy: req.user.id, groupId });
      if (wasPinned) {
        chatParticipantIds(msg).forEach(uid =>
          emitToUser(uid, "pin_changed", {
            chatKey: "g:" + groupId,
            groupId,
            userIds: chatParticipantIds(msg),
            messageId: null,
          })
        );
      }
    } else {
      saveMessageToTrash(msg, req.user.id, "me");
      db.prepare("INSERT OR IGNORE INTO group_message_deletes (message_id, user_id) VALUES (?, ?)").run(
        msgId,
        req.user.id
      );
      // Сообщение скрываем только у себя (во всех своих вкладках)
      (onlineUsers.get(req.user.id) || []).forEach(sid =>
        io.to(sid).emit("message_deleted", { id: msgId, mode, deletedBy: req.user.id, groupId })
      );
    }
    return res.json({ ok: true });
  }

  /* ---------- Личное сообщение ---------- */
  const isSender = msg.from_user === req.user.id;
  const isReceiver = msg.to_user === req.user.id;
  if (!isSender && !isReceiver) return res.status(403).json({ error: "Нет доступа к этому сообщению" });

  if (mode === "everyone") {
    if (!isSender) return res.status(403).json({ error: "Удалить у всех может только отправитель" });
    const wasPinned = !!db.prepare("SELECT 1 FROM pinned_messages WHERE message_id = ?").get(msgId);
    saveMessageToTrash(msg, req.user.id, "everyone");
    db.transaction(() => {
      db.prepare("UPDATE messages SET deleted_for_everyone = 1 WHERE id = ?").run(msgId);
      db.prepare("DELETE FROM message_reactions WHERE message_id = ?").run(msgId);
      db.prepare("DELETE FROM poll_votes WHERE message_id = ?").run(msgId);
      db.prepare("DELETE FROM polls WHERE message_id = ?").run(msgId);
      db.prepare("DELETE FROM pinned_messages WHERE message_id = ?").run(msgId);
    })();
    if (wasPinned) {
      const key = messageChatKey(msg);
      chatParticipantIds(msg).forEach(uid =>
        emitToUser(uid, "pin_changed", {
          chatKey: key,
          groupId: msg.group_id || null,
          userIds: chatParticipantIds(msg),
          messageId: null,
        })
      );
    }
  } else {
    saveMessageToTrash(msg, req.user.id, "me");
    if (isSender) db.prepare("UPDATE messages SET deleted_for_sender = 1 WHERE id = ?").run(msgId);
    if (isReceiver) db.prepare("UPDATE messages SET deleted_for_receiver = 1 WHERE id = ?").run(msgId);
  }

  const otherId = isSender ? msg.to_user : msg.from_user;

  // Уведомляем оба устройства (свои вкладки + собеседника, если удалено "у всех")
  const targets = mode === "everyone" ? [req.user.id, otherId] : [req.user.id];
  targets.forEach(uid => {
    (onlineUsers.get(uid) || []).forEach(sid =>
      io.to(sid).emit("message_deleted", { id: msgId, mode, deletedBy: req.user.id })
    );
  });

  res.json({ ok: true });
});

/* ---------------- ROUTES: ЛИЧНАЯ КОРЗИНА ---------------- */

app.get("/api/trash", authMiddleware, (req, res) => {
  const limit = Math.max(1, Math.min(parseInt(req.query.limit, 10) || 100, 200));
  const rows = db
    .prepare("SELECT * FROM message_trash WHERE user_id = ? ORDER BY created_at DESC LIMIT ?")
    .all(req.user.id, limit);
  res.json(rows.map(trashRowToPublic));
});

app.post("/api/trash/:id/restore", authMiddleware, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const row = db
    .prepare("SELECT * FROM message_trash WHERE id = ? AND user_id = ?")
    .get(id, req.user.id);
  if (!row) return res.status(404).json({ error: "Запись в корзине не найдена" });

  const result = restoreTrashRow(row, req.user.id);
  if (result.error) {
    const text =
      {
        400: "Не удалось определить чат",
        403: "Нет доступа к этому сообщению",
        410: "Сообщение уже удалено безвозвратно",
      }[result.error] || "Не удалось восстановить сообщение";
    return res.status(result.error).json({ error: text });
  }

  db.prepare("DELETE FROM message_trash WHERE id = ? AND user_id = ?").run(id, req.user.id);
  emitToUser(req.user.id, "trash_changed", {});
  res.json({ ok: true, chatKey: result.chatKey, message: result.message });
});

app.delete("/api/trash/:id", authMiddleware, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const info = db
    .prepare("DELETE FROM message_trash WHERE id = ? AND user_id = ?")
    .run(id, req.user.id);
  if (!info.changes) return res.status(404).json({ error: "Запись в корзине не найдена" });
  emitToUser(req.user.id, "trash_changed", {});
  res.json({ ok: true });
});

app.delete("/api/trash", authMiddleware, (req, res) => {
  db.prepare("DELETE FROM message_trash WHERE user_id = ?").run(req.user.id);
  emitToUser(req.user.id, "trash_changed", {});
  res.json({ ok: true });
});

/* ---------------- ROUTES: НАСТРОЙКИ ЧАТА ---------------- */

app.get("/api/chats/:chatKey/settings", authMiddleware, (req, res) => {
  const key = req.params.chatKey;
  if (!canAccessChatKey(key, req.user.id)) return res.status(403).json({ error: "Нет доступа к чату" });
  res.json({
    autoDeleteSeconds: chatAutoDeleteSeconds(key),
    backgroundUrl: chatBackgroundUrl(key, req.user.id),
  });
});

app.post("/api/chats/:chatKey/background", authMiddleware, uploadLimiter, (req, res) => {
  const key = req.params.chatKey;
  if (!canAccessChatKey(key, req.user.id)) return res.status(403).json({ error: "Нет доступа к чату" });
  backgroundUpload.single("background")(req, res, err => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: "Файл не получен" });
    const url = `/uploads/backgrounds/${req.file.filename}`;
    try {
      const old = db
        .prepare("SELECT url FROM chat_backgrounds WHERE user_id = ? AND chat_key = ?")
        .get(req.user.id, key);
      db.prepare(
        `INSERT INTO chat_backgrounds (user_id, chat_key, url, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, chat_key) DO UPDATE SET
           url = excluded.url,
           updated_at = excluded.updated_at`
      ).run(req.user.id, key, url, Date.now());
      if (old && old.url && old.url !== url) removeUploadByUrl(old.url);
    } catch (e) {
      removeUploadByUrl(url);
      return res.status(500).json({ error: "Не удалось сохранить фон чата" });
    }
    emitToUser(req.user.id, "chat_background_changed", { chatKey: key, backgroundUrl: url });
    res.json({ backgroundUrl: url });
  });
});

app.delete("/api/chats/:chatKey/background", authMiddleware, (req, res) => {
  const key = req.params.chatKey;
  if (!canAccessChatKey(key, req.user.id)) return res.status(403).json({ error: "Нет доступа к чату" });
  const old = db
    .prepare("SELECT url FROM chat_backgrounds WHERE user_id = ? AND chat_key = ?")
    .get(req.user.id, key);
  db.prepare("DELETE FROM chat_backgrounds WHERE user_id = ? AND chat_key = ?").run(req.user.id, key);
  if (old && old.url) removeUploadByUrl(old.url);
  emitToUser(req.user.id, "chat_background_changed", { chatKey: key, backgroundUrl: null });
  res.json({ ok: true, backgroundUrl: null });
});

app.patch("/api/chats/:chatKey/settings", authMiddleware, (req, res) => {
  const key = req.params.chatKey;
  if (!canAccessChatKey(key, req.user.id)) return res.status(403).json({ error: "Нет доступа к чату" });
  const ttl = parseInt(req.body.autoDeleteSeconds, 10) || 0;
  if (!AUTO_DELETE_ALLOWED.has(ttl)) {
    return res.status(400).json({ error: "Недопустимый интервал автоудаления" });
  }

  db.prepare(
    `INSERT INTO chat_settings (chat_key, auto_delete_seconds, updated_by, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(chat_key) DO UPDATE SET
       auto_delete_seconds = excluded.auto_delete_seconds,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`
  ).run(key, ttl, req.user.id, Date.now());

  chatUserIdsForKey(key).forEach(uid =>
    emitToUser(uid, "chat_settings_changed", { chatKey: key, autoDeleteSeconds: ttl })
  );
  emitChatRefresh(key);
  res.json({ autoDeleteSeconds: ttl });
});

/* ---------------- ROUTES: ОТЛОЖЕННЫЕ СООБЩЕНИЯ ---------------- */

app.get("/api/scheduled", authMiddleware, (req, res) => {
  const rows = db
    .prepare("SELECT * FROM scheduled_messages WHERE from_user = ? ORDER BY send_at")
    .all(req.user.id);
  res.json(
    rows.map(r => ({
      id: r.id,
      chatKey: r.group_id ? "g:" + r.group_id : chatKeyForPrivate(r.from_user, r.to_user),
      text: r.text,
      type: r.type,
      mediaUrl: r.media_url,
      mediaName: r.media_name,
      mediaMeta: parseMediaMeta(r.media_meta),
      replyTo: r.reply_to,
      sendAt: r.send_at,
      createdAt: r.created_at,
    }))
  );
});

app.post("/api/scheduled", authMiddleware, (req, res) => {
  const { chatKey, text, type, mediaUrl, mediaName, mediaMeta, replyTo, sendAt } = req.body || {};
  const parsed = parseChatKey(chatKey);
  if (!parsed) return res.status(400).json({ error: "Неверный чат" });
  if (!canAccessChatKey(chatKey, req.user.id)) return res.status(403).json({ error: "Нет доступа к чату" });

  const when = parseInt(sendAt, 10);
  const now = Date.now();
  if (!Number.isFinite(when) || when < now + 5000 || when > now + 30 * 86400000) {
    return res.status(400).json({ error: "Выберите время от 5 секунд до 30 дней" });
  }

  const msgType = type && type !== "text" ? type : "text";
  const meta = normalizeMediaMeta(mediaMeta);
  const isFolder = msgType === "folder" && !!(meta && meta.files && meta.files.length);
  const cleanText = String(text || "").trim().slice(0, 2000);
  if (msgType === "text" && !cleanText) {
    return res.status(400).json({ error: "Нельзя запланировать пустое сообщение" });
  }
  if (msgType !== "text" && !mediaUrl && !isFolder) {
    return res.status(400).json({ error: "Не прикреплён файл" });
  }

  let gid = null;
  let toId = null;
  if (parsed.type === "group") {
    gid = parsed.groupId;
  } else {
    toId = parsed.a === req.user.id ? parsed.b : parsed.a;
    const target = db.prepare("SELECT id, is_bot FROM users WHERE id = ?").get(toId);
    if (!target) return res.status(404).json({ error: "Получатель не найден" });
    if (target.is_bot) return res.status(400).json({ error: "Ботам нельзя планировать сообщения" });
  }

  let replyToId = null;
  if (replyTo) {
    const target = db.prepare("SELECT * FROM messages WHERE id = ?").get(parseInt(replyTo, 10));
    const sameChat =
      target &&
      (gid
        ? target.group_id === gid
        : !target.group_id &&
          ((target.from_user === req.user.id && target.to_user === toId) ||
            (target.from_user === toId && target.to_user === req.user.id)));
    if (sameChat) replyToId = target.id;
  }

  const info = db
    .prepare(
      `INSERT INTO scheduled_messages
       (from_user, to_user, group_id, text, type, media_url, media_name, media_meta, reply_to, send_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      req.user.id,
      toId,
      gid,
      cleanText,
      msgType,
      mediaUrl || null,
      mediaName || (isFolder ? "Папка" : null),
      meta ? JSON.stringify(meta) : null,
      replyToId,
      when,
      now
    );

  emitToUser(req.user.id, "scheduled_changed", {});
  res.json({ id: info.lastInsertRowid, sendAt: when });
});

app.delete("/api/scheduled/:id", authMiddleware, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const info = db
    .prepare("DELETE FROM scheduled_messages WHERE id = ? AND from_user = ?")
    .run(id, req.user.id);
  if (!info.changes) return res.status(404).json({ error: "Запланированное сообщение не найдено" });
  emitToUser(req.user.id, "scheduled_changed", {});
  res.json({ ok: true });
});

app.put("/api/messages/:id", authMiddleware, (req, res) => {
  const msgId = parseInt(req.params.id, 10);
  const { text } = req.body;

  const msg = db.prepare("SELECT * FROM messages WHERE id = ?").get(msgId);
  if (!msg) return res.status(404).json({ error: "Сообщение не найдено" });
  if (msg.from_user !== req.user.id) return res.status(403).json({ error: "Редактировать можно только свои сообщения" });
  if (msg.deleted_for_everyone) return res.status(400).json({ error: "Нельзя редактировать удалённое сообщение" });

  // У сообщений с файлом текст — это подпись, её можно очистить.
  const isMedia = msg.type && msg.type !== "text" && msg.media_url;
  if ((!text || !text.trim()) && !isMedia) return res.status(400).json({ error: "Текст не может быть пустым" });

  const cleanText = (text || "").trim().slice(0, 2000);
  db.prepare("UPDATE messages SET text = ?, edited = 1 WHERE id = ?").run(cleanText, msgId);

  const payload = { id: msgId, text: cleanText, groupId: msg.group_id || null };
  if (msg.group_id) {
    emitToGroup(msg.group_id, "message_edited", payload);
  } else {
    [msg.from_user, msg.to_user].forEach(uid => {
      (onlineUsers.get(uid) || []).forEach(sid => io.to(sid).emit("message_edited", payload));
    });
  }

  res.json({ ok: true, text: cleanText });
});

/* ---------------- ROUTES: РЕАКЦИИ, ОПРОСЫ, ЗАКРЕПЛЕНИЯ, ПЕРЕСЫЛКА, ПОИСК ---------------- */

const REACTION_ALIASES = {
  "👍": "like",
  "❤️": "love",
  "❤": "love",
  "😂": "laugh",
  "😮": "wow",
  "😢": "sad",
  "🔥": "fire",
};

function notifyPinChanged(msg) {
  const payload = {
    chatKey: messageChatKey(msg),
    groupId: msg.group_id || null,
    userIds: chatParticipantIds(msg),
    messageId: msg.id,
  };
  chatParticipantIds(msg).forEach(uid => emitToUser(uid, "pin_changed", payload));
}

app.post("/api/messages/:id/react", authMiddleware, (req, res) => {
  const msgId = parseInt(req.params.id, 10);
  const raw = String(req.body.reaction || req.body.emoji || "");
  const reaction = REACTION_ALIASES[raw] || raw;
  if (!REACTION_KEYS.has(reaction)) return res.status(400).json({ error: "Неизвестная реакция" });

  const msg = db.prepare("SELECT * FROM messages WHERE id = ?").get(msgId);
  if (!msg) return res.status(404).json({ error: "Сообщение не найдено" });
  if (!canAccessMessage(msg, req.user.id)) return res.status(403).json({ error: "Нет доступа к сообщению" });
  if (msg.deleted_for_everyone) return res.status(400).json({ error: "Сообщение удалено" });

  const existing = db
    .prepare("SELECT 1 FROM message_reactions WHERE message_id = ? AND user_id = ? AND reaction = ?")
    .get(msgId, req.user.id, reaction);
  if (existing) {
    db.prepare("DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND reaction = ?").run(
      msgId,
      req.user.id,
      reaction
    );
  } else {
    db.prepare("INSERT INTO message_reactions (message_id, user_id, reaction, created_at) VALUES (?, ?, ?, ?)").run(
      msgId,
      req.user.id,
      reaction,
      Date.now()
    );
  }

  emitMessageUpdated(msgId);
  res.json({ ok: true, reactions: getMessageReactions(msgId) });
});

app.post("/api/messages/:id/vote", authMiddleware, (req, res) => {
  const msgId = parseInt(req.params.id, 10);
  const optionIndex = parseInt(req.body.option, 10);
  const poll = db.prepare("SELECT * FROM polls WHERE message_id = ?").get(msgId);
  if (!poll) return res.status(404).json({ error: "Опрос не найден" });

  const msg = db.prepare("SELECT * FROM messages WHERE id = ?").get(msgId);
  if (!msg) return res.status(404).json({ error: "Сообщение не найдено" });
  if (!canAccessMessage(msg, req.user.id)) return res.status(403).json({ error: "Нет доступа к опросу" });

  let options = [];
  try {
    options = JSON.parse(poll.options);
  } catch (e) {
    options = [];
  }
  if (!Array.isArray(options) || optionIndex < 0 || optionIndex >= options.length) {
    return res.status(400).json({ error: "Нет такого варианта" });
  }

  const existing = db
    .prepare("SELECT 1 FROM poll_votes WHERE message_id = ? AND user_id = ? AND option_index = ?")
    .get(msgId, req.user.id, optionIndex);
  if (existing) {
    db.prepare("DELETE FROM poll_votes WHERE message_id = ? AND user_id = ? AND option_index = ?").run(
      msgId,
      req.user.id,
      optionIndex
    );
  } else {
    if (!poll.multi) {
      db.prepare("DELETE FROM poll_votes WHERE message_id = ? AND user_id = ?").run(msgId, req.user.id);
    }
    db.prepare("INSERT INTO poll_votes (message_id, user_id, option_index) VALUES (?, ?, ?)").run(
      msgId,
      req.user.id,
      optionIndex
    );
  }

  emitMessageUpdated(msgId);
  const updated = db.prepare("SELECT * FROM messages WHERE id = ?").get(msgId);
  res.json({ ok: true, message: messageToPublic(updated, req.user.id) });
});

app.post("/api/polls", authMiddleware, (req, res) => {
  const question = String(req.body.question || "").trim().slice(0, 200);
  const options = Array.isArray(req.body.options)
    ? req.body.options.map(o => String(o || "").trim().slice(0, 80)).filter(Boolean).slice(0, 10)
    : [];
  if (!question) return res.status(400).json({ error: "Введите вопрос" });
  if (options.length < 2) return res.status(400).json({ error: "Нужно минимум два варианта" });

  const gid = req.body.groupId ? parseInt(req.body.groupId, 10) : null;
  const toId = req.body.to ? parseInt(req.body.to, 10) : null;
  if ((gid && toId) || (!gid && !toId)) return res.status(400).json({ error: "Не выбран чат" });

  if (gid) {
    if (!isGroupMember(gid, req.user.id)) return res.status(403).json({ error: "Вы не участник этой группы" });
  } else {
    const target = db.prepare("SELECT id, is_bot FROM users WHERE id = ?").get(toId);
    if (!target) return res.status(404).json({ error: "Пользователь не найден" });
    if (target.is_bot) return res.status(400).json({ error: "Ботам нельзя отправлять опросы" });
    if (toId === req.user.id) return res.status(400).json({ error: "Нельзя создать опрос для себя" });
  }

  const now = Date.now();
  const info = db
    .prepare(
      "INSERT INTO messages (from_user, to_user, text, type, created_at, read, group_id) VALUES (?, ?, ?, 'text', ?, 0, ?)"
    )
    .run(req.user.id, gid ? req.user.id : toId, "Опрос: " + question, now, gid);
  const messageId = info.lastInsertRowid;

  db.prepare("INSERT INTO polls (message_id, question, options, multi) VALUES (?, ?, ?, ?)").run(
    messageId,
    question,
    JSON.stringify(options),
    req.body.multi ? 1 : 0
  );

  const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(messageId);
  const payload = messageToPublic(row, req.user.id);
  emitChatEvent(row, "new_message", payload);
  res.json({ ok: true, message: payload });
});

app.get("/api/pins", authMiddleware, (req, res) => {
  const key = chatKeyFromQuery(req.user.id, req.query.groupId, req.query.otherId);
  if (!key) return res.status(400).json({ error: "Неверный чат" });
  const pin = db.prepare("SELECT * FROM pinned_messages WHERE chat_key = ?").get(key);
  if (!pin) return res.json({ message: null });
  const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(pin.message_id);
  if (!row || !canAccessMessage(row, req.user.id)) return res.json({ message: null });
  res.json({ message: messageToPublic(row, req.user.id) });
});

app.post("/api/pins", authMiddleware, (req, res) => {
  const msgId = parseInt(req.body.messageId, 10);
  const msg = db.prepare("SELECT * FROM messages WHERE id = ?").get(msgId);
  if (!msg) return res.status(404).json({ error: "Сообщение не найдено" });
  if (!canAccessMessage(msg, req.user.id)) return res.status(403).json({ error: "Нет доступа к сообщению" });
  if (msg.deleted_for_everyone) return res.status(400).json({ error: "Нельзя закрепить удалённое сообщение" });

  db.prepare(
    "INSERT INTO pinned_messages (chat_key, message_id, pinned_by, pinned_at) VALUES (?, ?, ?, ?) " +
      "ON CONFLICT(chat_key) DO UPDATE SET message_id = excluded.message_id, pinned_by = excluded.pinned_by, pinned_at = excluded.pinned_at"
  ).run(messageChatKey(msg), msg.id, req.user.id, Date.now());

  notifyPinChanged(msg);
  res.json({ ok: true, message: messageToPublic(msg, req.user.id) });
});

app.delete("/api/pins", authMiddleware, (req, res) => {
  const key = chatKeyFromQuery(req.user.id, req.query.groupId, req.query.otherId);
  if (!key) return res.status(400).json({ error: "Неверный чат" });

  const gid = parseInt(req.query.groupId, 10);
  const otherId = parseInt(req.query.otherId, 10);
  const userIds = gid ? groupMemberIds(gid) : [...new Set([req.user.id, otherId])];

  db.prepare("DELETE FROM pinned_messages WHERE chat_key = ?").run(key);
  userIds.forEach(uid =>
    emitToUser(uid, "pin_changed", { chatKey: key, groupId: gid || null, userIds, messageId: null })
  );
  res.json({ ok: true });
});

app.post("/api/messages/:id/forward", authMiddleware, (req, res) => {
  const msgId = parseInt(req.params.id, 10);
  const original = db.prepare("SELECT * FROM messages WHERE id = ?").get(msgId);
  if (!original) return res.status(404).json({ error: "Сообщение не найдено" });
  if (!canAccessMessage(original, req.user.id)) return res.status(403).json({ error: "Нет доступа к сообщению" });
  if (original.deleted_for_everyone) return res.status(400).json({ error: "Сообщение удалено" });
  if (db.prepare("SELECT 1 FROM polls WHERE message_id = ?").get(original.id)) {
    return res.status(400).json({ error: "Опросы пока нельзя пересылать" });
  }

  const gid = req.body.groupId ? parseInt(req.body.groupId, 10) : null;
  const toId = req.body.to ? parseInt(req.body.to, 10) : null;
  if ((gid && toId) || (!gid && !toId)) return res.status(400).json({ error: "Не выбран чат" });

  if (gid) {
    if (!isGroupMember(gid, req.user.id)) return res.status(403).json({ error: "Вы не участник этой группы" });
  } else {
    const target = db.prepare("SELECT id, is_bot FROM users WHERE id = ?").get(toId);
    if (!target) return res.status(404).json({ error: "Пользователь не найден" });
    if (target.is_bot) return res.status(400).json({ error: "Ботам нельзя пересылать сообщения" });
    if (toId === req.user.id) return res.status(400).json({ error: "Нельзя переслать сообщение самому себе" });
  }

  const author = db.prepare("SELECT display_name FROM users WHERE id = ?").get(original.from_user);
  const now = Date.now();
  const info = db
    .prepare(
      "INSERT INTO messages (from_user, to_user, text, type, media_url, media_name, created_at, read, group_id, forwarded_from, forwarded_name) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)"
    )
    .run(
      req.user.id,
      gid ? req.user.id : toId,
      original.text || "",
      original.type || "text",
      original.media_url || null,
      original.media_name || null,
      now,
      gid,
      original.from_user,
      author ? author.display_name : ""
    );

  const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(info.lastInsertRowid);
  const payload = messageToPublic(row, req.user.id);
  emitChatEvent(row, "new_message", payload);
  res.json({ ok: true, message: payload });
});

app.get("/api/search/messages", authMiddleware, (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 60);
  if (q.length < 2) return res.json([]);

  const gid = req.query.groupId ? parseInt(req.query.groupId, 10) : null;
  const otherId = req.query.otherId ? parseInt(req.query.otherId, 10) : null;
  if ((gid && otherId) || (!gid && !otherId)) return res.status(400).json({ error: "Неверный чат" });

  let rows;
  if (gid) {
    if (!isGroupMember(gid, req.user.id)) return res.status(403).json({ error: "Вы не участник этой группы" });
    rows = db
      .prepare(
        `SELECT m.*, u.display_name AS sender_name, u.color AS sender_color, u.avatar_url AS sender_avatar
         FROM messages m JOIN users u ON u.id = m.from_user
         WHERE m.group_id = ? AND NOT m.deleted_for_everyone
           AND NOT EXISTS (SELECT 1 FROM group_message_deletes d WHERE d.message_id = m.id AND d.user_id = ?)
         ORDER BY m.id DESC LIMIT 3000`
      )
      .all(gid, req.user.id);
  } else {
    if (!otherId) return res.status(400).json({ error: "Неверный чат" });
    rows = db
      .prepare(
        `SELECT * FROM messages
         WHERE group_id IS NULL
           AND ((from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?))
           AND NOT deleted_for_everyone
         ORDER BY id DESC LIMIT 3000`
      )
      .all(req.user.id, otherId, otherId, req.user.id);
  }

  const needle = q.toLocaleLowerCase("ru-RU");
  const found = rows
    .filter(row => (row.text || "").toLocaleLowerCase("ru-RU").includes(needle))
    .slice(0, 30)
    .map(row => messageToPublic(row, req.user.id))
    .filter(msg => !msg.deletedForMe);
  res.json(found);
});

app.post("/api/messages/:id/press", authMiddleware, (req, res) => {
  const msgId = parseInt(req.params.id, 10);
  const data = String(req.body.data || req.body.callback_data || "").slice(0, 64);
  if (!data) return res.status(400).json({ error: "Пустые данные кнопки" });

  const msg = db.prepare("SELECT * FROM messages WHERE id = ?").get(msgId);
  if (!msg) return res.status(404).json({ error: "Сообщение не найдено" });
  if (msg.to_user !== req.user.id || msg.group_id) return res.status(403).json({ error: "Это не ваш чат с ботом" });
  if (!canAccessMessage(msg, req.user.id)) return res.status(403).json({ error: "Нет доступа" });

  const bot = db.prepare("SELECT * FROM users WHERE id = ? AND is_bot = 1").get(msg.from_user);
  if (!bot) return res.status(400).json({ error: "Это не сообщение бота" });

  if (bot.bot_builtin === "vobla") {
    if (data === "fb:good" || data === "fb:bad") {
      const good = data === "fb:good";
      voblaRecordFeedback(req.user.id, good);
      return res.json({
        ok: true,
        toast: good ? "Вобла учла: ответ понравился" : "Вобла учла: ответ не понравился",
      });
    }
    const question = { fact: "расскажи интересный факт", math: "сколько будет 2+2?" }[data] || "привет";
    scheduleVoblaReply(bot, req.user.id, question);
    return res.json({ ok: true, toast: "Вобла думает…" });
  }

  if (!bot.bot_api) return res.status(400).json({ error: "У бота не включён HTTP Bot API" });

  const owner = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  const callbackId = crypto.randomBytes(8).toString("hex");
  db.prepare("INSERT INTO bot_callback_queries (id, bot_id, user_id, created_at) VALUES (?, ?, ?, ?)").run(
    callbackId,
    bot.id,
    req.user.id,
    Date.now()
  );
  db.prepare("DELETE FROM bot_callback_queries WHERE created_at < ?").run(Date.now() - 24 * 60 * 60 * 1000);

  queueBotUpdate(bot.id, {
    callback_query: {
      id: callbackId,
      from: tgUser(owner),
      data,
      message: tgMessageFromRow(msg, owner),
    },
  });
  res.json({ ok: true });
});

/* ---------------- SOCKET.IO REALTIME ---------------- */
const onlineUsers = new Map(); // userId -> Set(socketId)

// Простая защита от спама через сокеты: не более N сообщений за окно времени с одного пользователя.
const MESSAGE_RATE_LIMIT = 15;
const MESSAGE_RATE_WINDOW_MS = 10_000;
const messageRateMap = new Map();

function isRateLimited(userId) {
  const now = Date.now();
  const timestamps = (messageRateMap.get(userId) || []).filter(t => now - t < MESSAGE_RATE_WINDOW_MS);
  timestamps.push(now);
  messageRateMap.set(userId, timestamps);
  return timestamps.length > MESSAGE_RATE_LIMIT;
}

// Ограничиваем число одновременных Socket.IO подключений с одного IP.
const MAX_CONNECTIONS_PER_IP = 20;
const connectionsByIp = new Map();

// Активные звонки: callId -> { from, to, type, status, timer }
const activeCalls = new Map();
const CALL_RING_TIMEOUT_MS =
  parseInt(process.env.CALL_RING_TIMEOUT_MS, 10) || 45_000;

function emitToUser(userId, event, payload) {
  (onlineUsers.get(userId) || []).forEach(sid => io.to(sid).emit(event, payload));
}

function emitToUserExcept(userId, exceptSocketId, event, payload) {
  (onlineUsers.get(userId) || []).forEach(sid => {
    if (sid !== exceptSocketId) io.to(sid).emit(event, payload);
  });
}

function clearCallTimer(call) {
  if (call && call.timer) {
    clearTimeout(call.timer);
    call.timer = null;
  }
}

function isUserInCall(userId) {
  for (const call of activeCalls.values()) {
    if (call.from === userId || call.to === userId) return true;
  }
  return false;
}

function endCallEverywhere(callId, reason) {
  const call = activeCalls.get(callId);
  if (!call) return;
  clearCallTimer(call);
  activeCalls.delete(callId);
  emitToUser(call.from, "call_ended", { callId, reason });
  emitToUser(call.to, "call_ended", { callId, reason });
}

io.use((socket, next) => {
  const token =
    socket.handshake.auth?.token ||
    (socket.handshake.headers.cookie || "")
      .split(";")
      .map(s => s.trim())
      .find(s => s.startsWith("token="))
      ?.split("=")[1];
  if (!token) return next(new Error("no token"));
  try {
    const payload = jwt.verify(token, JWT_SECRET);

    const dbUser = db.prepare("SELECT id FROM users WHERE id = ? AND is_bot = 0").get(payload.id);
    if (!dbUser) return next(new Error("account deleted"));

    const session = ensureSession(
      token,
      payload,
      socket.handshake.address,
      socket.handshake.headers["user-agent"]
    );
    if (session.revoked) return next(new Error("session revoked"));
    if (session.user_id !== payload.id) return next(new Error("invalid session"));

    socket.sessionId = session.id;
    socket.userId = payload.id;
    socket.username = payload.username;
    next();
  } catch (e) {
    next(new Error("invalid token"));
  }
});

io.use((socket, next) => {
  const ip = socket.handshake.address;
  const count = connectionsByIp.get(ip) || 0;
  if (count >= MAX_CONNECTIONS_PER_IP) {
    return next(new Error("too many connections from this IP"));
  }
  connectionsByIp.set(ip, count + 1);
  socket._ipForCleanup = ip;
  next();
});

io.on("connection", socket => {
  const uid = socket.userId;
  if (!onlineUsers.has(uid)) onlineUsers.set(uid, new Set());
  onlineUsers.get(uid).add(socket.id);
  io.emit("presence", { userId: uid, online: true });

  /* ---------- Текстовые и медиа-сообщения ---------- */
  socket.on("send_message", ({ to, groupId, text, type, mediaUrl, mediaName, replyTo, mediaMeta }) => {
    const msgType = type && type !== "text" ? type : "text";
    const meta = normalizeMediaMeta(mediaMeta);
    const isFolder = msgType === "folder" && !!(meta && meta.files && meta.files.length);

    if (msgType === "text" && (!text || !text.trim())) return;
    if (msgType !== "text" && !mediaUrl && !isFolder) return;

    const gid = groupId ? parseInt(groupId, 10) : null;
    const toId = to ? parseInt(to, 10) : null;
    if ((groupId && !gid) || (!gid && !toId)) return;

    if (isRateLimited(uid)) {
      socket.emit("error_message", { error: "Слишком много сообщений. Подождите немного." });
      return;
    }

    /* ---------- Сообщение в группу ---------- */
    if (gid) {
      if (!isGroupMember(gid, uid)) return;

      let replyToId = null;
      if (replyTo) {
        const target = db.prepare("SELECT * FROM messages WHERE id = ?").get(replyTo);
        if (target && target.group_id === gid) replyToId = target.id;
      }

      const cleanText = (text || "").trim().slice(0, 2000);
      const now = Date.now();
      const deleteAt = chatDeleteAt("g:" + gid, now);

      const info = db
        .prepare(
          "INSERT INTO messages (from_user, to_user, text, type, media_url, media_name, created_at, read, reply_to, group_id, media_meta, delete_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)"
        )
        .run(uid, uid, cleanText, msgType, mediaUrl || null, mediaName || (isFolder ? "Папка" : null), now, replyToId, gid, meta ? JSON.stringify(meta) : null, deleteAt);

      const author = db
        .prepare("SELECT display_name, color, avatar_url FROM users WHERE id = ?")
        .get(uid);
      const payload = {
        id: info.lastInsertRowid,
        from: uid,
        fromName: author ? author.display_name : "",
        fromColor: author ? author.color : null,
        fromAvatar: author ? author.avatar_url : null,
        to: null,
        groupId: gid,
        text: cleanText,
        type: msgType,
        mediaUrl: mediaUrl || null,
        mediaName: mediaName || (isFolder ? "Папка" : null),
        mediaMeta: meta,
        createdAt: now,
        read: false,
        deleteAt: deleteAt || null,
        deleted: false,
        edited: false,
        replyTo: replyToId ? buildReplyPreview(db.prepare("SELECT * FROM messages WHERE id = ?").get(replyToId)) : null,
      };

      emitToGroup(gid, "new_message", payload);
      return;
    }

    /* ---------- Личное сообщение ---------- */
    // Сообщение боту попадает в stdin его программы, а не в обычный чат
    const targetRow = db
      .prepare("SELECT id, is_bot, bot_owner_id, bot_api, bot_enabled, bot_builtin FROM users WHERE id = ?")
      .get(toId);
    const targetBot = targetRow && targetRow.is_bot ? targetRow : null;
    const builtinBot = targetBot && targetBot.bot_builtin === "vobla" ? targetBot : null;

    if (targetBot && !builtinBot && targetBot.bot_owner_id !== uid) {
      socket.emit("error_message", { error: "Это чужой бот" });
      return;
    }
    if (targetBot && msgType !== "text" && !builtinBot) {
      postBotMessageById(targetBot.id, uid, "Ботам можно отправлять только текст. Файлы и медиа не поддерживаются.", true);
      return;
    }

    // Проверяем, что сообщение, на которое отвечают, существует и относится к этому диалогу
    let replyToId = null;
    if (replyTo) {
      const target = db.prepare("SELECT * FROM messages WHERE id = ?").get(replyTo);
      const samePair =
        target &&
        !target.group_id &&
        ((target.from_user === uid && target.to_user === toId) ||
          (target.from_user === toId && target.to_user === uid));
      if (samePair) replyToId = target.id;
    }

    const cleanText = (text || "").trim().slice(0, 2000);
    const now = Date.now();
    const deleteAt = chatDeleteAt(chatKeyForPrivate(uid, toId), now);

    const info = db
      .prepare(
        "INSERT INTO messages (from_user, to_user, text, type, media_url, media_name, created_at, read, reply_to, media_meta, delete_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .run(
        uid,
        toId,
        cleanText,
        msgType,
        mediaUrl || null,
        mediaName || (isFolder ? "Папка" : null),
        now,
        toId === uid ? 1 : 0,
        replyToId,
        meta ? JSON.stringify(meta) : null,
        deleteAt
      );

    const author = db
      .prepare("SELECT username, display_name, color, avatar_url FROM users WHERE id = ?")
      .get(uid);
    const payload = {
      id: info.lastInsertRowid,
      from: uid,
      fromName: author ? author.display_name : "",
      fromColor: author ? author.color : null,
      fromAvatar: author ? author.avatar_url : null,
      to: toId,
      groupId: null,
      text: cleanText,
      type: msgType,
      mediaUrl: mediaUrl || null,
      mediaName: mediaName || (isFolder ? "Папка" : null),
      mediaMeta: meta,
      createdAt: now,
      read: toId === uid,
      deleteAt: deleteAt || null,
      deleted: false,
      edited: false,
      replyTo: replyToId ? buildReplyPreview(db.prepare("SELECT * FROM messages WHERE id = ?").get(replyToId)) : null,
    };

    (onlineUsers.get(uid) || []).forEach(sid => io.to(sid).emit("new_message", payload));
    (onlineUsers.get(toId) || []).forEach(sid => io.to(sid).emit("new_message", payload));

    if (targetBot) {
      const bot = db.prepare("SELECT * FROM users WHERE id = ? AND is_bot = 1").get(targetBot.id);
      if (!bot) return;

      if (bot.bot_builtin === "vobla") {
        scheduleVoblaReply(bot, uid, cleanText);
        return;
      }

      if (bot.bot_api) {
        if (bot.bot_enabled) {
          queueBotUpdate(bot.id, {
            message: {
              message_id: info.lastInsertRowid,
              from: tgUser({ id: uid, ...author, is_bot: false }),
              chat: {
                id: uid,
                type: "private",
                first_name: author ? author.display_name : "Чат",
                username: author ? author.username : undefined,
              },
              date: Math.floor(now / 1000),
              text: cleanText,
              ...(replyToId ? { reply_to_message_id: replyToId } : {}),
            },
          });
        }
        return;
      }

      botEngine
        .feed(bot, cleanText, evt => {
          postBotMessageById(evt.botId, evt.ownerId, evt.text, evt.isError);
        })
        .catch(err => {
          try {
            postBotMessage(bot, uid, "Не удалось запустить бота: " + err.message, true);
          } catch (e) {
            console.error("bot start error:", e);
          }
        });
    }
  });

  // Отметка группового чата прочитанным (когда он открыт у пользователя)
  socket.on("mark_group_read", ({ groupId }) => {
    const gid = parseInt(groupId, 10);
    if (!gid || !isGroupMember(gid, uid)) return;
    const row = db.prepare("SELECT MAX(id) AS max_id FROM messages WHERE group_id = ?").get(gid);
    const maxId = row && row.max_id ? row.max_id : 0;
    db.prepare(
      "UPDATE group_members SET last_read_id = ? WHERE group_id = ? AND user_id = ? AND last_read_id < ?"
    ).run(maxId, gid, uid, maxId);
  });

  // Отметка личного чата прочитанным, когда он открыт и виден
  socket.on("mark_read", ({ from }) => {
    const fromId = parseInt(from, 10);
    if (!fromId) return;
    db.prepare(
      "UPDATE messages SET read = 1 WHERE from_user = ? AND to_user = ? AND group_id IS NULL"
    ).run(fromId, uid);
    emitToUser(fromId, "messages_read", { by: uid });
  });

  socket.on("typing", ({ to, groupId }) => {
    if (groupId) {
      const gid = parseInt(groupId, 10);
      if (!isGroupMember(gid, uid)) return;
      const author = db.prepare("SELECT display_name FROM users WHERE id = ?").get(uid);
      const fromName = author ? author.display_name : "";
      groupMemberIds(gid).forEach(mid => {
        if (mid === uid) return;
        (onlineUsers.get(mid) || []).forEach(sid =>
          io.to(sid).emit("typing", { from: uid, fromName, groupId: gid })
        );
      });
      return;
    }
    const toId = to ? parseInt(to, 10) : null;
    if (!toId) return;
    (onlineUsers.get(toId) || []).forEach(sid => io.to(sid).emit("typing", { from: uid }));
  });

  /* ---------- WebRTC сигналинг: аудио / видео звонки ---------- */
  // Клиент сам создаёт RTCPeerConnection и обменивается SDP/ICE через эти события.
  // Сервер выступает только "почтальоном" — пересылает сигналы между двумя участниками звонка.

  socket.on("call_invite", ({ to, callType, callId, offer }) => {
    const toId = parseInt(to, 10);
    if (!toId || toId === uid) {
      socket.emit("call_failed", { callId, reason: "Неверный получатель" });
      return;
    }

    const target = db.prepare("SELECT id FROM users WHERE id = ?").get(toId);
    if (!target) {
      socket.emit("call_failed", { callId, reason: "Пользователь не найден" });
      return;
    }
    if (!onlineUsers.has(toId)) {
      socket.emit("call_failed", { callId, reason: "Пользователь не в сети" });
      return;
    }
    if (isUserInCall(uid) || isUserInCall(toId)) {
      socket.emit("call_busy", {
        callId,
        reason: isUserInCall(uid) ? "Вы уже в разговоре" : "Пользователь занят",
      });
      return;
    }

    const caller = db
      .prepare("SELECT display_name, color, avatar_url FROM users WHERE id = ?")
      .get(uid);
    const type = callType === "video" ? "video" : "audio";
    const call = { from: uid, to: toId, type, status: "ringing", timer: null };
    call.timer = setTimeout(() => {
      const current = activeCalls.get(callId);
      if (!current || current.status !== "ringing") return;
      clearCallTimer(current);
      activeCalls.delete(callId);
      emitToUser(current.from, "call_timeout", { callId });
      emitToUser(current.to, "call_cancelled", { callId, reason: "timeout" });
    }, CALL_RING_TIMEOUT_MS);
    activeCalls.set(callId, call);

    emitToUser(toId, "call_incoming", {
      callId,
      from: uid,
      fromName: caller ? caller.display_name : "",
      fromColor: caller ? caller.color : null,
      fromAvatar: caller ? caller.avatar_url : null,
      callType: type,
      offer,
    });
  });

  socket.on("call_answer", ({ callId, answer }) => {
    const call = activeCalls.get(callId);
    if (!call || call.to !== uid) return;
    call.status = "active";
    clearCallTimer(call);
    emitToUser(call.from, "call_answered", { callId, answer });
    // На остальных устройствах принявшего звонок больше не звонит
    emitToUserExcept(call.to, socket.id, "call_cancelled", { callId, reason: "answered_elsewhere" });
  });

  socket.on("call_ice_candidate", ({ callId, candidate }) => {
    const call = activeCalls.get(callId);
    if (!call || (call.from !== uid && call.to !== uid)) return;
    const otherId = call.from === uid ? call.to : call.from;
    emitToUser(otherId, "call_ice_candidate", { callId, candidate });
  });

  socket.on("call_reject", ({ callId }) => {
    const call = activeCalls.get(callId);
    if (!call || (call.from !== uid && call.to !== uid)) return;
    clearCallTimer(call);
    activeCalls.delete(callId);
    const otherId = call.from === uid ? call.to : call.from;
    emitToUser(otherId, "call_rejected", { callId });
    // Закрываем входящий вызов на остальных устройствах этого же пользователя
    emitToUserExcept(uid, socket.id, "call_cancelled", { callId, reason: "rejected_elsewhere" });
  });

  socket.on("call_end", ({ callId }) => {
    const call = activeCalls.get(callId);
    if (!call || (call.from !== uid && call.to !== uid)) return;
    const reason = call.status === "ringing" ? "cancelled" : "ended";
    endCallEverywhere(callId, reason);
  });

  socket.on("disconnect", () => {
    const set = onlineUsers.get(uid);
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) {
        onlineUsers.delete(uid);
        io.emit("presence", { userId: uid, online: false });

        // Если пользователь отключился во время активного звонка — завершаем его для собеседника
        for (const [callId, call] of activeCalls.entries()) {
          if (call.from === uid || call.to === uid) {
            clearCallTimer(call);
            const otherId = call.from === uid ? call.to : call.from;
            emitToUser(otherId, "call_ended", { callId, reason: "disconnected" });
            activeCalls.delete(callId);
          }
        }
      }
    }
    if (socket._ipForCleanup) {
      const ip = socket._ipForCleanup;
      const count = (connectionsByIp.get(ip) || 1) - 1;
      if (count <= 0) connectionsByIp.delete(ip);
      else connectionsByIp.set(ip, count);
    }
  });
});

app.get("/api/online/:id", authMiddleware, (req, res) => {
  res.json({ online: onlineUsers.has(parseInt(req.params.id, 10)) });
});

app.get(/.*/, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

function getLocalIPs() {
  const os = require("os");
  const interfaces = os.networkInterfaces();
  const wifiLike = [];
  const other = [];

  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family !== "IPv4" || iface.internal) continue;

      const ip = iface.address;
      const isPrivateWifi =
        /^192\.168\./.test(ip) ||
        /^10\./.test(ip) ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip);

      const looksLikeVpn = /vpn|radmin|hamachi|tap|tun|zerotier|virtual/i.test(name);

      if (isPrivateWifi && !looksLikeVpn) {
        wifiLike.push({ name, ip });
      } else {
        other.push({ name, ip });
      }
    }
  }
  return { wifiLike, other };
}

server.listen(PORT, "0.0.0.0", () => {
  startMaintenance();
  const { wifiLike, other } = getLocalIPs();
  console.log("\n========================================");
  console.log("  Мессенджер запущен!");
  console.log("========================================");
  console.log(`  На этом компьютере:  http://localhost:${PORT}`);

  if (wifiLike.length > 0) {
    console.log(`\n  ✅ С других устройств в этой Wi-Fi сети (пробуй эти в первую очередь):`);
    wifiLike.forEach(({ name, ip }) => console.log(`     → http://${ip}:${PORT}   (адаптер: ${name})`));
  }

  if (other.length > 0) {
    console.log(`\n  ⚠️  Другие адреса на этом компьютере (обычно VPN/виртуальные сети, для локалки НЕ подходят):`);
    other.forEach(({ name, ip }) => console.log(`     → http://${ip}:${PORT}   (адаптер: ${name})`));
  }

  if (wifiLike.length === 0 && other.length === 0) {
    console.log("\n  Не удалось определить локальный IP. Проверь подключение к Wi-Fi.");
  }

  if (!mailTransporter) {
    console.log("\n  ⚠️  SMTP не настроен — ссылки для восстановления пароля будут выводиться прямо в этой консоли.");
    console.log("     Чтобы включить реальную отправку email, заполни SMTP_* переменные в .env (см. README.md)");
  }

  console.log("\n========================================\n");
});

/* Аккуратно останавливаем процессы ботов при выключении сервера */
function shutdownBots(signal) {
  try {
    botEngine.stopAll();
  } catch (e) {}
  console.log("Сервер остановлен (" + signal + "), процессы ботов завершены");
  process.exit(0);
}
process.on("SIGINT", () => shutdownBots("SIGINT"));
process.on("SIGTERM", () => shutdownBots("SIGTERM"));
