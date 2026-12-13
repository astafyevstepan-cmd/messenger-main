/*
 * Создание администратора или назначение администратором существующего аккаунта.
 *
 * Использование:
 *   npm run create-admin -- <логин> <пароль> ["Отображаемое имя"]
 *
 * Если аккаунт с таким логином уже есть — он станет администратором,
 * пароль при этом не меняется.
 */
require("dotenv").config();
const bcrypt = require("bcryptjs");
const db = require("./db");

const COLORS = ["#e17076", "#7bc862", "#6ec9cb", "#faa774", "#a695e7", "#54cbe1", "#ff9fb0", "#f7b955"];

const username = String(process.argv[2] || process.env.ADMIN_USERNAME || "").trim();
const password = String(process.argv[3] || process.env.ADMIN_PASSWORD || "");
const displayName = String(process.argv[4] || "Администратор").trim();

if (!username || username.length < 3) {
  console.error("Укажите логин администратора: npm run create-admin -- <логин> <пароль> [имя]");
  process.exit(1);
}
if (password.length < 4) {
  console.error("Пароль должен быть не короче 4 символов.");
  process.exit(1);
}

const existing = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
if (existing) {
  db.prepare("UPDATE users SET is_admin = 1 WHERE id = ?").run(existing.id);
  console.log(`Аккаунт «${username}» (id ${existing.id}) назначен администратором.`);
  console.log("Пароль не изменён. Если нужно — смените его в настройках профиля.");
} else {
  const color = COLORS[Math.floor(Math.random() * COLORS.length)];
  const hash = bcrypt.hashSync(password, 10);
  const info = db
    .prepare(
      "INSERT INTO users (username, password_hash, display_name, color, email, created_at, is_admin) VALUES (?, ?, ?, ?, NULL, ?, 1)"
    )
    .run(username, hash, displayName || username, color, Date.now());
  console.log("Администратор создан:");
  console.log(`  логин: ${username}`);
  console.log(`  пароль: ${password}`);
  console.log(`  id: ${info.lastInsertRowid}`);
  console.log("Обязательно смените пароль в настройках профиля.");
}

db.close();
