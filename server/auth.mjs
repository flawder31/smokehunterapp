// Проверка Telegram WebApp initData (HMAC-SHA256 по спецификации Telegram).
import crypto from "node:crypto";
import { config } from "./config.mjs";

export function timingSafeEqualHex(a, b) {
  const left = Buffer.from(String(a), "hex");
  const right = Buffer.from(String(b), "hex");
  if (left.length !== right.length || left.length === 0) return false;
  return crypto.timingSafeEqual(left, right);
}

export function parseInitData(initData) {
  if (typeof initData !== "string" || !initData) return null;
  const params = new URLSearchParams(initData);
  const userRaw = params.get("user");
  if (!userRaw) return null;
  try {
    const user = JSON.parse(userRaw);
    if (!user || typeof user.id !== "number") return null;
    return { params, user };
  } catch {
    return null;
  }
}

export function validateInitData(initData, { maxAge = config.initDataMaxAge } = {}) {
  if (!config.botToken) return { ok: false, reason: "BOT_TOKEN не настроен на сервере" };
  const parsed = parseInitData(initData);
  if (!parsed) return { ok: false, reason: "initData отсутствует или повреждён" };
  const { params, user } = parsed;

  const hash = params.get("hash");
  if (!hash) return { ok: false, reason: "в initData нет hash" };
  params.delete("hash");

  const entries = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const dataCheckString = entries.map(([key, value]) => `${key}=${value}`).join("\n");

  const secret = crypto.createHmac("sha256", "WebAppData").update(config.botToken).digest();
  const computed = crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex");
  if (!timingSafeEqualHex(computed, hash)) {
    return { ok: false, reason: "подпись initData недействительна" };
  }

  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate)) return { ok: false, reason: "в initData нет auth_date" };
  const age = Math.floor(Date.now() / 1000) - authDate;
  if (age > maxAge) return { ok: false, reason: "initData устарел, откройте мини-апп заново" };
  if (age < -300) return { ok: false, reason: "неверное время initData" };

  return {
    ok: true,
    authDate,
    user: {
      id: user.id,
      firstName: String(user.first_name ?? ""),
      lastName: String(user.last_name ?? ""),
      username: String(user.username ?? ""),
      languageCode: String(user.language_code ?? ""),
      isPremium: Boolean(user.is_premium),
    },
  };
}

export function isAdmin(userId) {
  return config.adminIds.includes(Number(userId));
}

export function publicUser(user, isAdminFlag) {
  return {
    id: user.id,
    name: [user.firstName, user.lastName].filter(Boolean).join(" ") || `ID ${user.id}`,
    username: user.username,
    isAdmin: Boolean(isAdminFlag),
  };
}