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

addColumnIfMissing("sessions", "impersonated_by", "INTEGER");

db.exec("CREATE INDEX IF NOT EXISTS idx_messages_group ON messages(group_id, created_at)");
db.exec("CREATE INDEX IF NOT EXISTS idx_users_bot_owner ON users(bot_owner_id)");

module.exports = db;
