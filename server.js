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
[UPLOAD_DIR, AVATAR_DIR, MEDIA_DIR].forEach(d => {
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

  const tx = db.transaction(() => {
    // Боты пользователя
    for (const botId of ownedBots) {
      db.prepare("DELETE FROM messages WHERE from_user = ? OR to_user = ?").run(botId, botId);
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(botId);
      db.prepare("DELETE FROM users WHERE id = ?").run(botId);
    }

    // Группы, которыми владел пользователь — удаляем целиком
    const ownedGroups = db.prepare("SELECT id FROM groups WHERE created_by = ?").all(userId);
    for (const g of ownedGroups) {
      const msgIds = db.prepare("SELECT id FROM messages WHERE group_id = ?").all(g.id);
      msgIds.forEach(m => db.prepare("DELETE FROM group_message_deletes WHERE message_id = ?").run(m.id));
      db.prepare("DELETE FROM messages WHERE group_id = ?").run(g.id);
      db.prepare("DELETE FROM group_members WHERE group_id = ?").run(g.id);
      db.prepare("DELETE FROM groups WHERE id = ?").run(g.id);
    }

    // Сообщения пользователя в чужих группах и в личных чатах
    const authored = db.prepare("SELECT id FROM messages WHERE from_user = ?").all(userId);
    authored.forEach(m => db.prepare("DELETE FROM group_message_deletes WHERE message_id = ?").run(m.id));

    db.prepare("DELETE FROM messages WHERE from_user = ? OR to_user = ?").run(userId, userId);
    db.prepare("DELETE FROM group_message_deletes WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM group_members WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM calls WHERE from_user = ? OR to_user = ?").run(userId, userId);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM users WHERE id = ?").run(userId);
  });
  tx();

  ownedBots.forEach(botId => botEngine.removeRuntime(botId));

  removeUploadByUrl(user.avatar_url);
  for (const url of new Set(mediaUrls)) removeUploadByUrl(url);
  for (const url of new Set(ownedGroupAvatars)) removeUploadByUrl(url);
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
  if ([".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".svg"].includes(ext) || mt.startsWith("image/")) return "image";
  if ([".mp4", ".mov", ".webm", ".mkv", ".avi"].includes(ext) || mt.startsWith("video/")) return "video";
  if ([".mp3", ".wav", ".ogg", ".m4a", ".flac"].includes(ext) || mt.startsWith("audio/")) return "audio";
  return "file";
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

/* Чистим совсем старые записи сеансов (токены всё равно живут 30 дней) */
db.prepare("DELETE FROM sessions WHERE last_seen_at < ?").run(Date.now() - 40 * 24 * 3600 * 1000);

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

function botToPublic(b) {
  return {
    id: b.id,
    name: b.display_name,
    displayName: b.display_name,
    description: b.bot_description || "",
    language: b.bot_language,
    enabled: !!b.bot_enabled,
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
function postBotMessage(bot, ownerId, text, isError) {
  if (!bot) throw new Error("Бот не найден");
  let body = String(text == null ? "" : text);
  if (body.length > 2000) body = body.slice(0, 2000) + "…";
  if (!body) body = "(пустая строка)";

  const now = Date.now();
  const info = db
    .prepare(
      "INSERT INTO messages (from_user, to_user, text, type, created_at, read, bot_error) VALUES (?, ?, ?, 'text', ?, 0, ?)"
    )
    .run(bot.id, ownerId, body, now, isError ? 1 : 0);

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
  };

  emitToUser(ownerId, "new_message", payload);
  return payload;
}

function postBotMessageById(botId, ownerId, text, isError) {
  const bot = db.prepare("SELECT * FROM users WHERE id = ? AND is_bot = 1").get(botId);
  if (!bot) throw new Error("Бот удалён");
  return postBotMessage(bot, ownerId, text, isError);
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
  if (!botEngine.enabled) return res.json([]);
  res.json(botEngine.languageList());
});

app.get("/api/bots", authMiddleware, (req, res) => {
  const rows = db
    .prepare("SELECT * FROM users WHERE is_bot = 1 AND bot_owner_id = ? ORDER BY created_at ASC")
    .all(req.user.id);
  res.json(rows.map(botToPublic));
});

app.post("/api/bots", authMiddleware, (req, res) => {
  if (!botEngine.enabled) return res.status(403).json({ error: "Боты отключены на сервере" });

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
  const language = String(req.body.language || "");
  const normalized = normalizeBotSource(req.body.source, language);
  if (normalized.error) return res.status(400).json({ error: normalized.error });

  let username;
  do {
    username = "bot_" + uuidv4().replace(/-/g, "").slice(0, 12);
  } while (db.prepare("SELECT id FROM users WHERE username = ?").get(username));

  const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  const now = Date.now();
  const passwordHash = bcrypt.hashSync(uuidv4(), 4);

  const info = db
    .prepare(
      `INSERT INTO users
        (username, password_hash, display_name, color, email, created_at,
         is_bot, bot_owner_id, bot_language, bot_source, bot_description, bot_enabled, bot_updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, 1, ?, ?, ?, ?, 1, ?)`
    )
    .run(username, passwordHash, name, color, now, req.user.id, language, normalized.source, description, now);

  const bot = db.prepare("SELECT * FROM users WHERE id = ?").get(info.lastInsertRowid);

  postBotMessage(
    bot,
    req.user.id,
    "Бот «" + name + "» создан на языке " + normalized.label + ".\n" +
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

  if (Object.prototype.hasOwnProperty.call(req.body, "source") || language !== bot.bot_language) {
    const normalized = normalizeBotSource(
      Object.prototype.hasOwnProperty.call(req.body, "source") ? req.body.source : undefined,
      language
    );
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

app.delete("/api/bots/:id", authMiddleware, (req, res) => {
  const bot = getOwnBot(req.user.id, req.params.id);
  if (!bot) return res.status(404).json({ error: "Бот не найден" });

  botEngine.stop(bot.id);
  db.transaction(() => {
    db.prepare("DELETE FROM messages WHERE from_user = ? OR to_user = ?").run(bot.id, bot.id);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(bot.id);
    db.prepare("DELETE FROM users WHERE id = ?").run(bot.id);
  })();
  botEngine.removeRuntime(bot.id);

  res.json({ ok: true, deletedBotId: bot.id });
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
  if (isGroup && !fromName) {
    const author = db.prepare("SELECT display_name FROM users WHERE id = ?").get(r.from_user);
    fromName = author ? author.display_name : "";
  }

  return {
    id: r.id,
    from: r.from_user,
    fromName: fromName || null,
    to: isGroup ? null : r.to_user,
    groupId: r.group_id || null,
    text: r.deleted_for_everyone ? "Сообщение удалено" : r.text,
    type: r.type || "text",
    mediaUrl: r.deleted_for_everyone ? null : r.media_url,
    mediaName: r.deleted_for_everyone ? null : r.media_name,
    createdAt: r.created_at,
    read: !!r.read,
    deleted: !!r.deleted_for_everyone,
    deletedForMe: !!deletedForMe,
    edited: !!r.edited,
    replyTo,
    botError: !!r.bot_error,
  };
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
      SELECT u.id, u.username, u.display_name, u.color, u.avatar_url, u.is_bot, u.bot_language,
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

  res.json(
    rows.map(r => ({
      id: r.id,
      type: "user",
      username: r.username,
      displayName: r.display_name,
      color: r.color,
      avatarUrl: r.avatar_url,
      isBot: !!r.is_bot,
      botLanguage: r.bot_language || null,
      lastText: r.last_type && r.last_type !== "text" ? mediaLabel(r.last_type) : r.last_text,
      lastTime: r.last_time,
      unread: r.unread,
    }))
  );
});

function mediaLabel(type) {
  if (type === "image") return "Фото";
  if (type === "video") return "Видео";
  if (type === "audio") return "Аудио";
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

  db.transaction(() => {
    db.prepare(
      "DELETE FROM group_message_deletes WHERE message_id IN (SELECT id FROM messages WHERE group_id = ?)"
    ).run(groupId);
    db.prepare("DELETE FROM messages WHERE group_id = ?").run(groupId);
    db.prepare("DELETE FROM group_members WHERE group_id = ?").run(groupId);
    db.prepare("DELETE FROM groups WHERE id = ?").run(groupId);
  })();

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
      db.prepare("UPDATE messages SET deleted_for_everyone = 1 WHERE id = ?").run(msgId);
      emitToGroup(groupId, "message_deleted", { id: msgId, mode, deletedBy: req.user.id, groupId });
    } else {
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
    db.prepare("UPDATE messages SET deleted_for_everyone = 1 WHERE id = ?").run(msgId);
  } else {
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
  socket.on("send_message", ({ to, groupId, text, type, mediaUrl, mediaName, replyTo }) => {
    const msgType = type && type !== "text" ? type : "text";

    if (msgType === "text" && (!text || !text.trim())) return;
    if (msgType !== "text" && !mediaUrl) return;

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

      const info = db
        .prepare(
          "INSERT INTO messages (from_user, to_user, text, type, media_url, media_name, created_at, read, reply_to, group_id) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)"
        )
        .run(uid, uid, cleanText, msgType, mediaUrl || null, mediaName || null, now, replyToId, gid);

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
        mediaName: mediaName || null,
        createdAt: now,
        read: false,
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
      .prepare("SELECT id, is_bot, bot_owner_id FROM users WHERE id = ?")
      .get(toId);
    const targetBot = targetRow && targetRow.is_bot ? targetRow : null;

    if (targetBot && targetBot.bot_owner_id !== uid) {
      socket.emit("error_message", { error: "Это чужой бот" });
      return;
    }
    if (targetBot && msgType !== "text") {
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

    const info = db
      .prepare(
        "INSERT INTO messages (from_user, to_user, text, type, media_url, media_name, created_at, read, reply_to) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)"
      )
      .run(uid, toId, cleanText, msgType, mediaUrl || null, mediaName || null, now, replyToId);

    const author = db
      .prepare("SELECT display_name, color, avatar_url FROM users WHERE id = ?")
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
      mediaName: mediaName || null,
      createdAt: now,
      read: false,
      deleted: false,
      edited: false,
      replyTo: replyToId ? buildReplyPreview(db.prepare("SELECT * FROM messages WHERE id = ?").get(replyToId)) : null,
    };

    (onlineUsers.get(uid) || []).forEach(sid => io.to(sid).emit("new_message", payload));
    (onlineUsers.get(toId) || []).forEach(sid => io.to(sid).emit("new_message", payload));

    if (targetBot) {
      const bot = db.prepare("SELECT * FROM users WHERE id = ? AND is_bot = 1").get(targetBot.id);
      if (!bot) return;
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
