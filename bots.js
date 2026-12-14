"use strict";

/**
 * Движок ботов.
 *
 * Бот — это обычная программа, которую пользователь пишет прямо в мессенджере.
 * Протокол простой, как у консольной утилиты:
 *   - каждое сообщение пользователя = одна строка в stdin;
 *   - каждая строка, которую программа вывела в stdout, = сообщение в чате;
 *   - всё, что программа вывела в stderr, показывается как ошибка (красным).
 *
 * Поддерживаются любые языки, для которых на сервере есть интерпретатор или
 * компилятор: JavaScript (Node.js), Python 3, Java, C, C++, C#, Bash, Ruby, PHP.
 *
 * ВАЖНО: код выполняется на сервере от имени процесса сервера. Это не песочница.
 */

const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const BOTS_ENABLED = process.env.BOTS_ENABLED !== "0";
const BOT_IDLE_MS = parseInt(process.env.BOT_IDLE_MS, 10) || 10 * 60 * 1000;
const BOT_MAX_LIFE_MS = parseInt(process.env.BOT_MAX_LIFE_MS, 10) || 60 * 60 * 1000;
const BOT_MAX_LINES_PER_SEC = parseInt(process.env.BOT_MAX_LINES_PER_SEC, 10) || 30;
const BOT_MAX_LINE_LEN = 2000;
const BOT_MAX_PENDING_OUTPUT = 512 * 1024;
const BOT_COMPILE_TIMEOUT_MS = 25_000;

const IS_WINDOWS = process.platform === "win32";
const BIN_NAME = IS_WINDOWS ? "bot.exe" : "bot";
const CS_BIN_NAME = IS_WINDOWS ? "Bot.exe" : "Bot.exe";

const RUNTIME_ROOT = path.join(
  process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : os.tmpdir(),
  "messenger-bot-runtime"
);

/* ------------------------------ шаблоны ------------------------------ */

const TEMPLATE_JS = [
  'const readline = require("readline");',
  'const rl = readline.createInterface({ input: process.stdin });',
  'let count = 0;',
  'console.log("Бот запущен. Отправьте строку — она придёт в stdin.");',
  'rl.on("line", line => {',
  '  count += 1;',
  '  console.log("[" + count + "] " + line);',
  '});',
].join("\n");

const TEMPLATE_PY = [
  "import sys",
  "",
  "count = 0",
  'print("Бот запущен. Отправьте строку — она придёт в stdin.", flush=True)',
  "",
  "for line in sys.stdin:",
  '    line = line.rstrip("\\n")',
  "    count += 1",
  '    print(f"[{count}] {line}", flush=True)',
].join("\n");

const TEMPLATE_JAVA = [
  "import java.io.*;",
  "",
  "public class Main {",
  "  public static void main(String[] args) throws Exception {",
  "    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, \"UTF-8\"));",
  "    PrintStream out = new PrintStream(System.out, true, \"UTF-8\");",
  "    out.println(\"Бот запущен. Отправьте строку — она придёт в stdin.\");",
  "    String line;",
  "    int count = 0;",
  "    while ((line = in.readLine()) != null) {",
  "      count++;",
  "      out.println(\"[\" + count + \"] \" + line);",
  "    }",
  "  }",
  "}",
].join("\n");

const TEMPLATE_C = [
  "#include <stdio.h>",
  "",
  "int main(void) {",
  "  setvbuf(stdout, NULL, _IOLBF, 0);",
  "  char line[4096];",
  "  int count = 0;",
  "  printf(\"Бот запущен. Отправьте строку — она придёт в stdin.\\n\");",
  "  while (fgets(line, sizeof(line), stdin)) {",
  "    count++;",
  "    printf(\"[%d] %s\", count, line);",
  "  }",
  "  return 0;",
  "}",
].join("\n");

const TEMPLATE_CPP = [
  "#include <iostream>",
  "#include <string>",
  "",
  "int main() {",
  "  std::ios::sync_with_stdio(false);",
  "  std::string line;",
  "  int count = 0;",
  "  std::cout << \"Бот запущен. Отправьте строку — она придёт в stdin.\" << std::endl;",
  "  while (std::getline(std::cin, line)) {",
  "    count++;",
  "    std::cout << \"[\" << count << \"] \" << line << std::endl;",
  "  }",
  "  return 0;",
  "}",
].join("\n");

const TEMPLATE_CS = [
  "using System;",
  "using System.Text;",
  "",
  "class Program {",
  "  static void Main() {",
  "    try { Console.InputEncoding = Encoding.UTF8; } catch {}",
  "    try { Console.OutputEncoding = Encoding.UTF8; } catch {}",
  "    Console.WriteLine(\"Бот запущен. Отправьте строку — она придёт в stdin.\");",
  "    string line;",
  "    int count = 0;",
  "    while ((line = Console.ReadLine()) != null) {",
  "      count++;",
  "      Console.WriteLine(\"[\" + count + \"] \" + line);",
  "    }",
  "  }",
  "}",
].join("\n");

const TEMPLATE_BASH = [
  '#!/usr/bin/env bash',
  'echo "Бот запущен. Отправьте строку — она придёт в stdin."',
  'count=0',
  'while IFS= read -r line; do',
  '  count=$((count + 1))',
  '  echo "[$count] $line"',
  'done',
].join("\n");

const TEMPLATE_RUBY = [
  'puts "Бот запущен. Отправьте строку — она придёт в stdin."',
  '$stdout.sync = true',
  'count = 0',
  'while (line = $stdin.gets)',
  '  count += 1',
  '  puts "[#{count}] #{line.chomp}"',
  'end',
].join("\n");

const TEMPLATE_PHP = [
  '<?php',
  'echo "Бот запущен. Отправьте строку — она придёт в stdin.\\n";',
  '$count = 0;',
  'while (($line = fgets(STDIN)) !== false) {',
  '  $count++;',
  '  echo "[$count] " . rtrim($line, "\\r\\n") . "\\n";',
  '}',
].join("\n");

/* --------------------------- определение языков --------------------------- */

function probe(cmd, args, allowNonZero = false) {
  try {
    const res = spawnSync(cmd, args, {
      timeout: 4000,
      windowsHide: true,
      stdio: "ignore",
    });
    if (res.error) return false;
    return allowNonZero ? true : res.status === 0;
  } catch (e) {
    return false;
  }
}

const LANGUAGE_DEFS = [
  {
    id: "javascript",
    label: "JavaScript (Node.js)",
    filename: "main.js",
    example: TEMPLATE_JS,
    detect() {
      return {
        compile: null,
        run: { cmd: process.execPath, args: ["main.js"], env: {} },
      };
    },
  },
  {
    id: "python",
    label: "Python 3",
    filename: "main.py",
    example: TEMPLATE_PY,
    detect() {
      const candidates = IS_WINDOWS ? ["python", "python3"] : ["python3", "python"];
      const cmd = candidates.find(c => probe(c, ["--version"]));
      if (!cmd) return null;
      return {
        compile: null,
        run: {
          cmd,
          args: ["-u", "main.py"],
          env: { PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1", PYTHONUTF8: "1" },
        },
      };
    },
  },
  {
    id: "java",
    label: "Java",
    filename: "Main.java",
    example: TEMPLATE_JAVA,
    detect() {
      if (!probe("javac", ["-version"]) || !probe("java", ["-version"])) return null;
      return {
        compile: { cmd: "javac", args: ["-encoding", "UTF-8", "Main.java"] },
        run: {
          cmd: "java",
          args: ["-Dfile.encoding=UTF-8", "-cp", ".", "Main"],
          env: {},
        },
      };
    },
  },
  {
    id: "c",
    label: "C (GCC)",
    filename: "main.c",
    example: TEMPLATE_C,
    detect() {
      const cmd = ["gcc", "cc", "clang"].find(c => probe(c, ["--version"]));
      if (!cmd) return null;
      return {
        compile: { cmd, args: ["main.c", "-O2", "-o", "%BIN%"] },
        run: { cmd: "%BIN%", args: [], env: {} },
      };
    },
  },
  {
    id: "cpp",
    label: "C++ (G++)",
    filename: "main.cpp",
    example: TEMPLATE_CPP,
    detect() {
      const cmd = ["g++", "clang++"].find(c => probe(c, ["--version"]));
      if (!cmd) return null;
      return {
        compile: { cmd, args: ["main.cpp", "-O2", "-o", "%BIN%"] },
        run: { cmd: "%BIN%", args: [], env: {} },
      };
    },
  },
  {
    id: "csharp",
    label: "C# (.NET / Mono)",
    filename: "Program.cs",
    example: TEMPLATE_CS,
    detect() {
      const cscCandidates = ["csc"];
      if (IS_WINDOWS) {
        cscCandidates.push(
          "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe",
          "C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe"
        );
      }
      const csc = cscCandidates.find(c => probe(c, ["/nologo", "/?"], true));
      if (csc) {
        return {
          compile: { cmd: csc, args: ["/nologo", "/out:%BIN%", "Program.cs"] },
          run: { cmd: "%BIN%", args: [], env: {} },
        };
      }
      if (probe("mcs", ["--version"]) && probe("mono", ["--version"])) {
        return {
          compile: { cmd: "mcs", args: ["-out:%BIN%", "Program.cs"] },
          run: { cmd: "mono", args: ["%BIN%"], env: {} },
        };
      }
      return null;
    },
  },
  {
    id: "bash",
    label: "Bash",
    filename: "main.sh",
    example: TEMPLATE_BASH,
    detect() {
      if (!probe("bash", ["--version"])) return null;
      return { compile: null, run: { cmd: "bash", args: ["main.sh"], env: {} } };
    },
  },
  {
    id: "ruby",
    label: "Ruby",
    filename: "main.rb",
    example: TEMPLATE_RUBY,
    detect() {
      if (!probe("ruby", ["--version"])) return null;
      return { compile: null, run: { cmd: "ruby", args: ["main.rb"], env: {} } };
    },
  },
  {
    id: "php",
    label: "PHP",
    filename: "main.php",
    example: TEMPLATE_PHP,
    detect() {
      if (!probe("php", ["--version"])) return null;
      return { compile: null, run: { cmd: "php", args: ["main.php"], env: {} } };
    },
  },
];

let detectionCache = null;
let detectionAt = 0;

function detectAll(force = false) {
  if (!force && detectionCache && Date.now() - detectionAt < 60_000) {
    return detectionCache;
  }
  detectionCache = LANGUAGE_DEFS.map(def => {
    let runtime = null;
    try {
      runtime = def.detect();
    } catch (e) {
      runtime = null;
    }
    return { def, runtime };
  });
  detectionAt = Date.now();
  return detectionCache;
}

function languageList() {
  return detectAll().map(({ def, runtime }) => ({
    id: def.id,
    label: def.label,
    available: !!runtime,
    filename: def.filename,
    example: def.example,
  }));
}

function findLanguage(id) {
  const entry = detectAll().find(e => e.def.id === id);
  return entry || null;
}

/* ------------------------------ процессы ------------------------------ */

const sessions = new Map();

function safeEnv(workDir, extra) {
  const env = {
    PATH: process.env.PATH || "",
    PATHEXT: process.env.PATHEXT || "",
    SystemRoot: process.env.SystemRoot || "",
    SYSTEMDRIVE: process.env.SYSTEMDRIVE || "",
    windir: process.env.windir || "",
    COMSPEC: process.env.COMSPEC || "",
    TEMP: workDir,
    TMP: workDir,
    HOME: workDir,
    USERPROFILE: workDir,
    LANG: "C.UTF-8",
    LC_ALL: "C.UTF-8",
    PYTHONIOENCODING: "utf-8",
    PYTHONUNBUFFERED: "1",
    PYTHONUTF8: "1",
    DOTNET_CLI_TELEMETRY_OPTOUT: "1",
    NODE_ENV: "production",
  };
  return Object.assign(env, extra || {});
}

function cleanCompilerOutput(text, workDir) {
  let out = String(text || "").split(workDir).join("<bot>");
  out = out.split(/\r?\n/).slice(0, 40).join("\n").trim();
  if (out.length > 4000) out = out.slice(0, 4000) + "\n…";
  return out;
}

function prepareWorkDir(botId) {
  const dir = path.join(RUNTIME_ROOT, String(botId));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function sourceHash(language, source) {
  return crypto
    .createHash("sha256")
    .update(language + "\n")
    .update(source)
    .digest("hex");
}

function compileTarget(def, dir) {
  if (def.id === "csharp") return path.join(dir, CS_BIN_NAME);
  if (def.id === "java") return path.join(dir, "Main.class");
  return path.join(dir, BIN_NAME);
}

function compileIfNeeded(def, runtime, dir, source) {
  if (!runtime.compile) return;
  const hash = sourceHash(def.id, source);
  const hashFile = path.join(dir, ".source-hash");
  const binPath = compileTarget(def, dir);
  let previous = "";
  try {
    previous = fs.readFileSync(hashFile, "utf8").trim();
  } catch (e) {}

  if (previous === hash && fs.existsSync(binPath)) return;

  try {
    fs.unlinkSync(binPath);
  } catch (e) {}
  try {
    fs.unlinkSync(path.join(dir, CS_BIN_NAME));
  } catch (e) {}
  if (def.id === "java") {
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith(".class")) {
        try {
          fs.unlinkSync(path.join(dir, f));
        } catch (e) {}
      }
    }
  }

  const args = runtime.compile.args.map(a =>
    a.split("%BIN%").join(def.id === "csharp" ? path.join(dir, CS_BIN_NAME) : path.join(dir, BIN_NAME))
  );
  const res = spawnSync(runtime.compile.cmd, args, {
    cwd: dir,
    env: safeEnv(dir),
    timeout: BOT_COMPILE_TIMEOUT_MS,
    windowsHide: true,
    encoding: "utf8",
  });
  const output = cleanCompilerOutput(
    (res.stdout || "") + (res.stderr || ""),
    dir
  );
  if (res.error || res.status !== 0) {
    try {
      fs.unlinkSync(hashFile);
    } catch (e) {}
    const reason = res.error
      ? "не удалось запустить компилятор (" + res.error.message + ")"
      : "код выхода " + res.status;
    throw new Error("Ошибка компиляции, " + reason + (output ? ":\n" + output : ""));
  }
  fs.writeFileSync(hashFile, hash);
}

function resolveRuntime(def, runtime, dir) {
  const binPath =
    def.id === "csharp" ? path.join(dir, CS_BIN_NAME) : path.join(dir, BIN_NAME);
  const resolve = value => value.split("%BIN%").join(binPath);
  return {
    cmd: resolve(runtime.run.cmd),
    args: runtime.run.args.map(resolve),
    env: runtime.run.env || {},
  };
}

function startProcess(bot, entry) {
  return new Promise((resolve, reject) => {
    const found = findLanguage(bot.bot_language);
    if (!found || !found.runtime) {
      reject(new Error("Язык «" + bot.bot_language + "» не установлен на сервере"));
      return;
    }
    const { def, runtime } = found;
    const dir = prepareWorkDir(bot.id);
    const source = String(bot.bot_source || def.example);

    fs.writeFileSync(path.join(dir, def.filename), source, "utf8");

    try {
      compileIfNeeded(def, runtime, dir, source);
    } catch (e) {
      reject(e);
      return;
    }

    const run = resolveRuntime(def, runtime, dir);
    let child;
    try {
      child = spawn(run.cmd, run.args, {
        cwd: dir,
        env: safeEnv(dir, run.env),
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (e) {
      reject(new Error("Не удалось запустить бота: " + e.message));
      return;
    }

    let spawned = false;
    child.on("spawn", () => {
      spawned = true;
      resolve(entry);
    });
    child.on("error", err => {
      if (!spawned) reject(new Error("Не удалось запустить бота: " + err.message));
    });

    entry.child = child;
    entry.dir = dir;
    attachProcess(entry);
  });
}

function allowLine(entry) {
  const now = Date.now();
  entry.lineTimes = entry.lineTimes.filter(t => now - t < 1000);
  if (entry.lineTimes.length >= BOT_MAX_LINES_PER_SEC) return false;
  entry.lineTimes.push(now);
  return true;
}

function sendOutput(entry, text, isError) {
  if (!text || !text.trim()) return;
  if (!allowLine(entry)) {
    killEntry(entry, "Бот выдаёт слишком много строк и был остановлен.");
    return;
  }
  if (text.length > BOT_MAX_LINE_LEN) text = text.slice(0, BOT_MAX_LINE_LEN) + "…";
  try {
    entry.onOutput({
      botId: entry.bot.id,
      ownerId: entry.ownerId,
      text,
      isError: !!isError,
    });
  } catch (e) {
    console.error("bot output handler failed:", e);
    stop(entry.bot.id);
  }
}

function attachProcess(entry) {
  const child = entry.child;

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", chunk => {
    entry.buffer += chunk;
    let idx;
    while ((idx = entry.buffer.indexOf("\n")) !== -1) {
      const line = entry.buffer.slice(0, idx).replace(/\r$/, "");
      entry.buffer = entry.buffer.slice(idx + 1);
      sendOutput(entry, line, false);
    }
    if (entry.buffer.length > BOT_MAX_PENDING_OUTPUT) {
      killEntry(entry, "Бот выдал слишком длинную строку и был остановлен.");
    }
  });
  child.stdout.on("end", () => {
    if (entry.buffer) sendOutput(entry, entry.buffer, false);
    entry.buffer = "";
  });

  child.stderr.setEncoding("utf8");
  child.stderr.on("data", chunk => {
    entry.errBuffer += chunk;
    let idx;
    while ((idx = entry.errBuffer.indexOf("\n")) !== -1) {
      const line = entry.errBuffer.slice(0, idx).replace(/\r$/, "");
      entry.errBuffer = entry.errBuffer.slice(idx + 1);
      sendOutput(entry, line, true);
    }
    if (entry.errBuffer.length > BOT_MAX_PENDING_OUTPUT) {
      killEntry(entry, "Бот выдал слишком много ошибок и был остановлен.");
    }
  });
  child.stderr.on("end", () => {
    if (entry.errBuffer) sendOutput(entry, entry.errBuffer, true);
    entry.errBuffer = "";
  });

  child.stdin.on("error", () => {});

  child.on("exit", (code, signal) => {
    clearEntryTimers(entry);
    if (sessions.get(entry.bot.id) === entry) sessions.delete(entry.bot.id);
    if (entry.intentionalStop) return;
    const reason = signal ? "сигнал " + signal : "код " + code;
    try {
      entry.onOutput({
        botId: entry.bot.id,
        ownerId: entry.ownerId,
        text: "Бот остановился (" + reason + "). Отправьте сообщение, чтобы запустить снова.",
        isError: true,
      });
    } catch (e) {}
  });
}

function clearEntryTimers(entry) {
  if (entry.idleTimer) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
  }
  if (entry.lifeTimer) {
    clearTimeout(entry.lifeTimer);
    entry.lifeTimer = null;
  }
}

function touchIdle(entry) {
  if (entry.idleTimer) clearTimeout(entry.idleTimer);
  entry.idleTimer = setTimeout(() => {
    stop(entry.bot.id, { silent: true });
  }, BOT_IDLE_MS);
  if (entry.idleTimer.unref) entry.idleTimer.unref();
}

function killEntry(entry, message) {
  entry.intentionalStop = true;
  stop(entry.bot.id);
  if (message) {
    try {
      entry.onOutput({
        botId: entry.bot.id,
        ownerId: entry.ownerId,
        text: message,
        isError: true,
      });
    } catch (e) {}
  }
}

function stop(botId, options = {}) {
  const entry = sessions.get(botId);
  if (!entry) return false;
  if (options.silent !== false) entry.intentionalStop = true;
  clearEntryTimers(entry);
  sessions.delete(botId);
  if (entry.child && !entry.child.killed) {
    try {
      entry.child.stdin.end();
    } catch (e) {}
    try {
      entry.child.kill();
    } catch (e) {}
  }
  return true;
}

function stopAll() {
  for (const botId of [...sessions.keys()]) stop(botId);
}

/**
 * Запускает процесс бота (если он ещё не запущен) и возвращает запись.
 */
function ensureStarted(bot, onOutput) {
  if (!BOTS_ENABLED) {
    return Promise.reject(new Error("Боты отключены на сервере"));
  }
  if (!bot.bot_enabled) {
    return Promise.reject(new Error("Бот выключен"));
  }

  const existing = sessions.get(bot.id);
  if (existing) {
    if (existing.ready) return existing.ready;
    return Promise.resolve(existing);
  }

  const entry = {
    bot,
    ownerId: bot.bot_owner_id,
    child: null,
    dir: null,
    buffer: "",
    errBuffer: "",
    lineTimes: [],
    idleTimer: null,
    lifeTimer: null,
    intentionalStop: false,
    onOutput,
    ready: null,
  };

  entry.ready = startProcess(bot, entry)
    .then(() => {
      if (entry.intentionalStop) throw new Error("Бот был остановлен");
      touchIdle(entry);
      entry.lifeTimer = setTimeout(() => {
        killEntry(entry, "Бот работал слишком долго и был остановлен. Отправьте сообщение, чтобы запустить снова.");
      }, BOT_MAX_LIFE_MS);
      if (entry.lifeTimer.unref) entry.lifeTimer.unref();
      return entry;
    })
    .catch(err => {
      if (sessions.get(bot.id) === entry) sessions.delete(bot.id);
      if (entry.child) {
        try {
          entry.child.kill();
        } catch (e) {}
      }
      entry.ready = null;
      throw err;
    });

  sessions.set(bot.id, entry);
  return entry.ready;
}

/**
 * Отправляет одну строку в stdin бота.
 */
async function feed(bot, text, onOutput) {
  const entry = await ensureStarted(bot, onOutput);
  const line = String(text == null ? "" : text)
    .replace(/[\r\n]+/g, " ")
    .slice(0, 4000);

  if (!entry.child || entry.child.killed) {
    stop(bot.id);
    throw new Error("Процесс бота не запущен");
  }
  if (entry.child.stdin.writableLength > 1024 * 1024) {
    killEntry(entry, "Бот не читает входные данные и был остановлен.");
    throw new Error("Бот не успевает обрабатывать сообщения");
  }

  entry.buffer = "";
  entry.errBuffer = "";
  touchIdle(entry);

  return new Promise((resolve, reject) => {
    entry.child.stdin.write(line + "\n", err => {
      if (err) reject(new Error("Не удалось отправить строку боту: " + err.message));
      else resolve();
    });
  });
}

function isRunning(botId) {
  const entry = sessions.get(botId);
  return !!(entry && entry.child && !entry.child.killed);
}

/** Удаляет временный каталог бота (после удаления бота или аккаунта). */
function removeRuntime(botId) {
  try {
    fs.rmSync(path.join(RUNTIME_ROOT, String(botId)), { recursive: true, force: true });
  } catch (e) {}
}

module.exports = {
  enabled: BOTS_ENABLED,
  languageList,
  findLanguage,
  feed,
  stop,
  stopAll,
  isRunning,
  removeRuntime,
  BOTS_ENABLED,
};
