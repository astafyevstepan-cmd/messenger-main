const Database = require("better-sqlite3");
const fs = require("fs");
const path = require("path");

// На хостинге (Render) база лежит на постоянном диске в DATA_DIR.
// Локально без DATA_DIR всё работает как раньше — рядом с проектом.
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : null;
if (DATA_DIR) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(
  DATA_DIR ? path.join(DATA_DIR, "messenger.db") : path.join(__dirname, "messenger.db")
);
db.pragma("journal_mode = WAL");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  color TEXT NOT NULL,
  email TEXT,
  avatar_url TEXT,
  reset_token TEXT,
  reset_token_expiry INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_user INTEGER NOT NULL,
  to_user INTEGER NOT NULL,
  text TEXT NOT NULL,
  type TEXT DEFAULT 'text',
  media_url TEXT,
  media_name TEXT,
  created_at INTEGER NOT NULL,
  read INTEGER DEFAULT 0,
  deleted_for_everyone INTEGER DEFAULT 0,
  deleted_for_sender INTEGER DEFAULT 0,
  deleted_for_receiver INTEGER DEFAULT 0,
  edited INTEGER DEFAULT 0,
  reply_to INTEGER,
  group_id INTEGER,
  FOREIGN KEY(from_user) REFERENCES users(id),
  FOREIGN KEY(to_user) REFERENCES users(id),
  FOREIGN KEY(group_id) REFERENCES groups(id)
);

CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(from_user, to_user);

/* ---------------- Групповые чаты ---------------- */
CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  avatar_url TEXT,
  created_by INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS group_members (
  group_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at INTEGER NOT NULL,
  last_read_id INTEGER DEFAULT 0,
  PRIMARY KEY (group_id, user_id),
  FOREIGN KEY(group_id) REFERENCES groups(id) ON DELETE CASCADE,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_group_members_user ON group_members(user_id);

/* Какие групповые сообщения пользователь удалил «у себя» */
CREATE TABLE IF NOT EXISTS group_message_deletes (
  message_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  PRIMARY KEY (message_id, user_id)
);

CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_user INTEGER NOT NULL,
  to_user INTEGER NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER
);

/* Активные сеансы (входы с устройств) */
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  token_hash TEXT UNIQUE NOT NULL,
  ip TEXT,
  user_agent TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  revoked INTEGER DEFAULT 0,
  impersonated_by INTEGER
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);

/* ---------------- Реакции, опросы, закреплённые сообщения ---------------- */
CREATE TABLE IF NOT EXISTS message_reactions (
  message_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  reaction TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (message_id, user_id, reaction)
);

CREATE INDEX IF NOT EXISTS idx_message_reactions_message ON message_reactions(message_id);

CREATE TABLE IF NOT EXISTS polls (
  message_id INTEGER PRIMARY KEY,
  question TEXT NOT NULL,
  options TEXT NOT NULL,
  multi INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS poll_votes (
  message_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  option_index INTEGER NOT NULL,
  PRIMARY KEY (message_id, user_id, option_index)
);

CREATE INDEX IF NOT EXISTS idx_poll_votes_message ON poll_votes(message_id);

CREATE TABLE IF NOT EXISTS pinned_messages (
  chat_key TEXT PRIMARY KEY,
  message_id INTEGER NOT NULL,
  pinned_by INTEGER NOT NULL,
  pinned_at INTEGER NOT NULL
);

/* ---------------- HTTP Bot API ---------------- */
CREATE TABLE IF NOT EXISTS bot_updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id INTEGER NOT NULL,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bot_updates_bot ON bot_updates(bot_id, id);

CREATE TABLE IF NOT EXISTS bot_callback_queries (
  id TEXT PRIMARY KEY,
  bot_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

/* ---------------- Обучение встроенного бота «Вобла» ---------------- */
CREATE TABLE IF NOT EXISTS vobla_memory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'fact',
  content TEXT NOT NULL,
  weight INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(user_id, kind, content)
);

CREATE INDEX IF NOT EXISTS idx_vobla_memory_user
  ON vobla_memory(user_id, kind, weight DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS vobla_profile (
  user_id INTEGER PRIMARY KEY,
  messages_count INTEGER NOT NULL DEFAULT 0,
  total_length INTEGER NOT NULL DEFAULT 0,
  questions INTEGER NOT NULL DEFAULT 0,
  exclamations INTEGER NOT NULL DEFAULT 0,
  positive_feedback INTEGER NOT NULL DEFAULT 0,
  negative_feedback INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);

/* ---------------- Автоудаление, личная корзина, отложенные сообщения ---------------- */
CREATE TABLE IF NOT EXISTS chat_settings (
  chat_key TEXT PRIMARY KEY,
  auto_delete_seconds INTEGER NOT NULL DEFAULT 0,
  updated_by INTEGER,
  updated_at INTEGER NOT NULL DEFAULT 0
);

/* Персональный фон чата: у каждого пользователя свой для каждого чата */
CREATE TABLE IF NOT EXISTS chat_backgrounds (
  user_id INTEGER NOT NULL,
  chat_key TEXT NOT NULL,
  url TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, chat_key)
);

CREATE TABLE IF NOT EXISTS message_trash (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  chat_key TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'me',
  snapshot TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_message_trash_user ON message_trash(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS scheduled_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_user INTEGER NOT NULL,
  to_user INTEGER,
  group_id INTEGER,
  text TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'text',
  media_url TEXT,
  media_name TEXT,
  media_meta TEXT,
  reply_to INTEGER,
  send_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scheduled_due ON scheduled_messages(send_at);
CREATE INDEX IF NOT EXISTS idx_scheduled_sender ON scheduled_messages(from_user);
`);

/* ---------------- Лёгкие миграции для уже существующих баз ---------------- */
function columnExists(table, column) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  return cols.some(c => c.name === column);
}

function addColumnIfMissing(table, column, definition) {
  if (!columnExists(table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

addColumnIfMissing("users", "email", "TEXT");
addColumnIfMissing("users", "avatar_url", "TEXT");
addColumnIfMissing("users", "reset_token", "TEXT");
addColumnIfMissing("users", "reset_token_expiry", "INTEGER");
addColumnIfMissing("users", "is_admin", "INTEGER DEFAULT 0");

/* Боты: отдельные «пользователи», которыми управляет владелец */
addColumnIfMissing("users", "is_bot", "INTEGER DEFAULT 0");
addColumnIfMissing("users", "bot_owner_id", "INTEGER");
addColumnIfMissing("users", "bot_language", "TEXT");
addColumnIfMissing("users", "bot_source", "TEXT");
addColumnIfMissing("users", "bot_description", "TEXT");
addColumnIfMissing("users", "bot_enabled", "INTEGER DEFAULT 1");
addColumnIfMissing("users", "bot_updated_at", "INTEGER");
addColumnIfMissing("users", "bot_token", "TEXT");
addColumnIfMissing("users", "bot_api", "INTEGER DEFAULT 0");
addColumnIfMissing("users", "bot_builtin", "TEXT");

addColumnIfMissing("messages", "type", "TEXT DEFAULT 'text'");
addColumnIfMissing("messages", "media_url", "TEXT");
addColumnIfMissing("messages", "media_name", "TEXT");
addColumnIfMissing("messages", "deleted_for_everyone", "INTEGER DEFAULT 0");
addColumnIfMissing("messages", "deleted_for_sender", "INTEGER DEFAULT 0");
addColumnIfMissing("messages", "deleted_for_receiver", "INTEGER DEFAULT 0");
addColumnIfMissing("messages", "edited", "INTEGER DEFAULT 0");
addColumnIfMissing("messages", "reply_to", "INTEGER");
addColumnIfMissing("messages", "group_id", "INTEGER");
addColumnIfMissing("messages", "bot_error", "INTEGER DEFAULT 0");
addColumnIfMissing("messages", "markup", "TEXT");
addColumnIfMissing("messages", "media_meta", "TEXT");
addColumnIfMissing("messages", "forwarded_from", "INTEGER");
addColumnIfMissing("messages", "forwarded_name", "TEXT");
addColumnIfMissing("messages", "delete_at", "INTEGER");

addColumnIfMissing("sessions", "impersonated_by", "INTEGER");

db.exec("CREATE INDEX IF NOT EXISTS idx_messages_group ON messages(group_id, created_at)");
db.exec("CREATE INDEX IF NOT EXISTS idx_messages_delete_at ON messages(delete_at)");
db.exec("CREATE INDEX IF NOT EXISTS idx_users_bot_owner ON users(bot_owner_id)");
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_bot_token ON users(bot_token)");

/* Existing bots get a token once; new bots receive one on creation. */
db.exec(
  "UPDATE users SET bot_token = lower(hex(randomblob(24))) " +
  "WHERE is_bot = 1 AND (bot_token IS NULL OR bot_token = '')"
);

module.exports = db;
