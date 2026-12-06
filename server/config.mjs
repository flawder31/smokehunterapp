// Конфигурация сервера. Значения читаются из .env (см. .env.example).
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

// Минимальный загрузчик .env: не перезаписывает уже заданные переменные окружения.
function loadDotEnv(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    return;
  }
  for (const line of raw.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv(path.join(root, ".env"));

function list(value) {
  return String(value ?? "")
    .split(/[\s,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function int(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const botToken = String(process.env.BOT_TOKEN ?? "").trim();
const adminIds = list(process.env.ADMIN_IDS ?? "929215143").map(Number).filter(Number.isFinite);

export const config = {
  root,
  host: String(process.env.HOST ?? "0.0.0.0"),
  port: int(process.env.PORT, 3000),
  botToken,
  botUsername: String(process.env.BOT_USERNAME ?? "smokehunter77_bot").replace(/^@/, ""),
  adminIds: adminIds.length ? adminIds : [929215143],
  publicUrl: String(process.env.PUBLIC_URL ?? "").trim().replace(/\/+$/, ""),
  dataDir: path.resolve(root, String(process.env.DATA_DIR ?? "data")),
  catalogFile: path.resolve(root, String(process.env.CATALOG_FILE ?? "src/catalog-library.json")),
  distDir: path.resolve(root, String(process.env.DIST_DIR ?? "dist")),
  initDataMaxAge: int(process.env.INIT_DATA_MAX_AGE, 60 * 60 * 24),
  trustProxy: String(process.env.TRUST_PROXY ?? "1") !== "0",
  rateLimit: {
    windowMs: int(process.env.RATE_LIMIT_WINDOW_MS, 10 * 60 * 1000),
    maxOrders: int(process.env.RATE_LIMIT_MAX_ORDERS, 5),
    maxRequests: int(process.env.RATE_LIMIT_MAX_REQUESTS, 5),
    maxReviews: int(process.env.RATE_LIMIT_MAX_REVIEWS, 3),
  },
};

export function assertConfig() {
  const problems = [];
  if (!config.botToken) problems.push("BOT_TOKEN не задан — уведомления в Telegram отключены");
  if (!config.publicUrl) problems.push("PUBLIC_URL не задан — кнопки в мини-аппе не будут работать");
  for (const problem of problems) console.warn(`[config] ${problem}`);
  return problems;
}