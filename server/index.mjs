// SMOKE HUNTER — production-сервер: статика + API + Telegram-уведомления.
// Без внешних зависимостей: node:http, node:fs, node:crypto.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

import { config, assertConfig } from "./config.mjs";
import { Store, shortId } from "./store.mjs";
import { validateInitData, isAdmin, publicUser } from "./auth.mjs";
import { buildCatalog, catalogPayload, findProduct, isCategory, isComingSoon, categories } from "./catalog.mjs";
import {
  enqueueTelegram,
  notifyAdmins,
  formatOrderCard,
  formatRequestCard,
  orderKeyboard,
  requestKeyboard,
} from "./telegram.mjs";

const store = new Store();
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

// ---------- вспомогательные ----------
function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, "Слишком большой запрос"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new HttpError(400, "Некорректный JSON"));
      }
    });
    req.on("error", reject);
  });
}

function text(value, max, field, { required = false } = {}) {
  const result = String(value ?? "").trim();
  if (required && !result) throw new HttpError(400, `Поле «${field}» обязательно`);
  if (result.length > max) throw new HttpError(400, `Поле «${field}» длиннее ${max} символов`);
  return result;
}

function numberInRange(value, min, max, field, fallback) {
  if (value === undefined || value === null || value === "") {
    if (fallback !== undefined) return fallback;
    throw new HttpError(400, `Поле «${field}» обязательно`);
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new HttpError(400, `Поле «${field}» должно быть от ${min} до ${max}`);
  }
  return parsed;
}

function priceFrom(value, { required = false } = {}) {
  if (value === undefined || value === null || value === "") {
    if (required) throw new HttpError(400, "Поле «Цена» обязательно");
    return null;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1000000) {
    throw new HttpError(400, "Поле «Цена» должно быть от 0 до 1 000 000");
  }
  return Math.round(parsed * 100) / 100;
}

function clientIp(req) {
  if (config.trustProxy) {
    const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim();
    if (forwarded) return forwarded;
  }
  return req.socket.remoteAddress ?? "unknown";
}

const buckets = new Map();
function rateLimit(key, max, windowMs = config.rateLimit.windowMs) {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  bucket.count += 1;
  if (bucket.count > max) {
    throw new HttpError(429, "Слишком много запросов, попробуйте позже");
  }
}
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) if (now > bucket.resetAt) buckets.delete(key);
}, 10 * 60 * 1000).unref();

function authenticate(req) {
  const initData = req.headers["x-telegram-init-data"];
  const result = validateInitData(typeof initData === "string" ? initData : "");
  if (!result.ok) throw new HttpError(401, result.reason);
  return result.user;
}

function requireAdmin(req) {
  const user = authenticate(req);
  if (!isAdmin(user.id)) throw new HttpError(403, "Недостаточно прав");
  return user;
}

function metricsFrom(value) {
  if (value === undefined || value === null) return undefined;
  return {
    strength: numberInRange(value.strength, 0, 10, "Крепость", 5),
    sweetness: numberInRange(value.sweetness, 0, 10, "Сладость", 5),
    cold: numberInRange(value.cold, 0, 10, "Холод", 5),
  };
}

// ---------- API ----------
const routes = [];
function route(method, pattern, handler) {
  routes.push({ method, pattern, handler });
}

route("GET", /^\/api\/health$/, () => ({ ok: true, status: "up", time: new Date().toISOString() }));

route("GET", /^\/api\/config$/, () => ({
  hasPrices: false,
  catalogTitle: "SMOKE HUNTER",
  adminIds: config.adminIds,
  botUsername: config.botUsername,
  publicUrl: config.publicUrl,
  requestHint: "Оставьте заявку — менеджер свяжется с вами",
}));

route("GET", /^\/api\/catalog$/, () => catalogPayload(store));

route("GET", /^\/api\/me$/, (req) => {
  const user = authenticate(req);
  return { ok: true, user: publicUser(user, isAdmin(user.id)) };
});

route("GET", /^\/api\/reviews$/, (req, url) => {
  const productId = url.searchParams.get("productId") ?? "";
  const reviews = store.listReviews(productId).map((review) => ({
    id: review.id,
    productId: review.productId,
    userId: review.userId,
    author: review.userName || "Покупатель",
    username: review.username ?? "",
    rating: review.rating,
    text: review.text,
    metrics: review.metrics,
    createdAt: review.createdAt,
    createdAtLabel: review.createdAtLabel,
  }));
  return { ok: true, reviews };
});

route("POST", /^\/api\/orders$/, async (req) => {
  const body = await readBody(req);
  const user = authenticate(req);
  rateLimit(`order:${user.id}`, config.rateLimit.maxOrders);

  const product = findProduct(store, body.productId);
  if (!product) throw new HttpError(400, "Позиция не найдена в каталоге");
  if (isComingSoon(product.category)) throw new HttpError(400, "Раздел временно недоступен");

  const quantity = numberInRange(body.quantity, 1, 99, "Количество", 1);
  const comment = text(body.comment, 1000, "Комментарий");
  const contact = text(body.contact, 120, "Контакт");

  const order = store.addOrder({
    id: String(Math.max(0, ...store.data.orders.map((item) => Number(item.number ?? item.id)).filter(Number.isFinite)) + 1),
    userId: user.id,
    userName: [user.firstName, user.lastName].filter(Boolean).join(" ") || `ID ${user.id}`,
    username: user.username,
    productId: product.id,
    productName: product.name,
    quantity,
    comment,
    contact,
  });

  enqueueTelegram(async () => {
    await notifyAdmins(formatOrderCard(order), { ...orderKeyboard() });
  });

  return { ok: true, order: { id: order.id, number: order.number, status: order.status, createdAt: order.createdAt } };
});

route("GET", /^\/api\/orders\/mine$/, (req) => {
  const user = authenticate(req);
  const orders = store.listOrders({ userId: user.id, limit: 50 }).map((order) => ({
    id: order.id,
    number: order.number,
    productId: order.productId,
    productName: order.productName,
    quantity: order.quantity,
    status: order.status,
    createdAt: order.createdAt,
    createdAtLabel: order.createdAtLabel,
  }));
  return { ok: true, orders };
});

route("POST", /^\/api\/requests$/, async (req) => {
  const body = await readBody(req);
  const user = authenticate(req);
  rateLimit(`request:${user.id}`, config.rateLimit.maxRequests);

  const message = text(body.message, 1000, "Что ищете", { required: true });
  const contact = text(body.contact, 120, "Контакт");

  const request = store.addRequest({
    id: shortId("RQ"),
    userId: user.id,
    userName: [user.firstName, user.lastName].filter(Boolean).join(" ") || `ID ${user.id}`,
    username: user.username,
    message,
    contact,
  });

  enqueueTelegram(async () => {
    await notifyAdmins(formatRequestCard(request), { ...requestKeyboard() });
  });

  return { ok: true, request: { id: request.id, status: request.status } };
});

route("POST", /^\/api\/reviews$/, async (req) => {
  const body = await readBody(req);
  const user = authenticate(req);
  rateLimit(`review:${user.id}`, config.rateLimit.maxReviews);

  const product = findProduct(store, body.productId);
  if (!product) throw new HttpError(400, "Позиция не найдена в каталоге");

  const rating = numberInRange(body.rating, 1, 5, "Оценка");
  const reviewText = text(body.text, 1000, "Отзыв", { required: true });
  if (reviewText.length < 3) throw new HttpError(400, "Отзыв слишком короткий");
  const metrics = metricsFrom(body.metrics);

  if (!store.hasPurchased(user.id, product.id)) {
    throw new HttpError(403, "Отзыв можно оставить только по своему заказу");
  }
  if (store.hasReview(user.id, product.id)) {
    throw new HttpError(409, "Вы уже оставили отзыв по этой позиции");
  }

  const review = store.addReview({
    id: shortId("RV"),
    userId: user.id,
    userName: [user.firstName, user.lastName].filter(Boolean).join(" ") || `ID ${user.id}`,
    username: user.username,
    productId: product.id,
    rating,
    text: reviewText,
    metrics,
  });

  return { ok: true, review: { id: review.id, createdAt: review.createdAt } };
});

// ---------- админ ----------
route("GET", /^\/api\/admin\/summary$/, (req) => {
  requireAdmin(req);
  return { ok: true, stats: store.stats() };
});

route("GET", /^\/api\/admin\/orders$/, (req, url) => {
  requireAdmin(req);
  const status = url.searchParams.get("status") ?? "";
  return { ok: true, orders: store.listOrders({ status, limit: 200 }) };
});

route("PATCH", /^\/api\/admin\/orders\/([^/]+)$/, async (req, _url, match) => {
  requireAdmin(req);
  const body = await readBody(req);
  const status = text(body.status, 20, "Статус", { required: true });
  const allowed = ["new", "confirmed", "delivered", "canceled"];
  if (!allowed.includes(status)) throw new HttpError(400, `Недопустимый статус: ${status}`);
  const order = store.updateOrder(safeDecode(match[1]), { status });
  if (!order) throw new HttpError(404, "Заказ не найден");
  return { ok: true, order };
});

route("DELETE", /^\/api\/admin\/orders\/([^/]+)$/, (req, _url, match) => {
  requireAdmin(req);
  const deleted = store.deleteOrder(safeDecode(match[1]));
  if (!deleted) throw new HttpError(404, "Заказ не найден");
  return { ok: true };
});

route("GET", /^\/api\/admin\/requests$/, (req, url) => {
  requireAdmin(req);
  const status = url.searchParams.get("status") ?? "";
  return { ok: true, requests: store.listRequests({ status, limit: 200 }) };
});

route("PATCH", /^\/api\/admin\/requests\/([^/]+)$/, async (req, _url, match) => {
  requireAdmin(req);
  const body = await readBody(req);
  const status = text(body.status, 20, "Статус", { required: true });
  if (!["new", "in_progress", "done"].includes(status)) {
    throw new HttpError(400, `Недопустимый статус: ${status}`);
  }
  const request = store.updateRequest(safeDecode(match[1]), { status });
  if (!request) throw new HttpError(404, "Заявка не найдена");
  return { ok: true, request };
});

route("GET", /^\/api\/admin\/products$/, (req) => {
  requireAdmin(req);
  return { ok: true, products: buildCatalog(store), categories };
});

route("POST", /^\/api\/admin\/products$/, async (req) => {
  requireAdmin(req);
  const body = await readBody(req);
  const name = text(body.name, 80, "Название", { required: true });
  const brand = text(body.brand, 60, "Бренд", { required: true });
  const category = text(body.category, 20, "Категория", { required: true });
  if (!isCategory(category)) throw new HttpError(400, "Неизвестная категория");
  if (isComingSoon(category)) throw new HttpError(400, "Раздел пока закрыт для добавления");
  const description = text(body.description, 1000, "Описание");
  const nicotine = numberInRange(body.nicotine, 0, 100, "Никотин", 0);
  const color = /^#[0-9a-fA-F]{6}$/.test(String(body.color ?? "")) ? body.color : "#baff29";
  const metrics = metricsFrom(body.metrics);
  const price = priceFrom(body.price);

  const product = store.addProduct({
    id: shortId("CP"),
    name,
    brand,
    category,
    description,
    nicotine,
    color,
    metrics,
    price,
    image: null,
    custom: true,
    createdAt: new Date().toISOString(),
  });

  return { ok: true, product };
});

route("PATCH", /^\/api\/admin\/products\/([^/]+)$/, async (req, _url, match) => {
  requireAdmin(req);
  const body = await readBody(req);
  const patch = {};

  if (body.name !== undefined) patch.name = text(body.name, 80, "Название", { required: true });
  if (body.brand !== undefined) patch.brand = text(body.brand, 60, "Бренд", { required: true });
  if (body.description !== undefined) patch.description = text(body.description, 1000, "Описание");
  if (body.nicotine !== undefined) {
    patch.nicotine = numberInRange(body.nicotine, 0, 100, "Никотин", 0);
  }
  if (body.color !== undefined) {
    patch.color = /^#[0-9a-fA-F]{6}$/.test(String(body.color)) ? body.color : "#baff29";
  }
  if (body.metrics !== undefined) patch.metrics = metricsFrom(body.metrics);
  if (body.price !== undefined) patch.price = priceFrom(body.price);
  if (body.category !== undefined) {
    const category = text(body.category, 20, "Категория", { required: true });
    if (!isCategory(category)) throw new HttpError(400, "Неизвестная категория");
    if (isComingSoon(category)) throw new HttpError(400, "Раздел пока закрыт");
    patch.category = category;
  }

  const seriesPrefix = text(body.seriesPrefix, 200, "Серия");
  if (seriesPrefix && patch.price !== undefined) {
    const matches = buildCatalog(store).filter((product) => product.name.startsWith(seriesPrefix));
    for (const product of matches) store.updateProductOverride(product.id, { price: patch.price });
  }

  if (!Object.keys(patch).length) throw new HttpError(400, "Нет полей для обновления");

  const productId = safeDecode(match[1]);
  const existing = findProduct(store, productId);
  if (!existing) throw new HttpError(404, "Товар не найден");
  const product = store.data.products.some((item) => item.id === productId)
    ? store.updateProduct(productId, patch)
    : { ...existing, ...store.updateProductOverride(productId, patch) };
  return { ok: true, product };
});

route("DELETE", /^\/api\/admin\/products\/([^/]+)$/, (req, _url, match) => {
  requireAdmin(req);
  const removed = store.deleteProduct(safeDecode(match[1]));
  if (!removed) throw new HttpError(404, "Товар не найден");
  return { ok: true };
});

// ---------- статика ----------
function serveStatic(req, res, pathname) {
  const relative = safeDecode(pathname).replace(/^\/+/, "");
  let filePath = path.resolve(config.distDir, relative);
  if (!filePath.startsWith(config.distDir + path.sep) && filePath !== config.distDir) {
    sendJson(res, 403, { ok: false, error: "Доступ запрещён" });
    return;
  }

  fs.stat(filePath, (statError, stats) => {
    if (!statError && stats.isDirectory()) filePath = path.join(filePath, "index.html");
    fs.stat(filePath, (error, finalStats) => {
      if (error || !finalStats.isFile()) {
        // SPA fallback: все неизвестные пути отдаём как index.html.
        const fallback = path.join(config.distDir, "index.html");
        fs.stat(fallback, (fallbackError, fallbackStats) => {
          if (fallbackError || !fallbackStats.isFile()) {
            sendJson(res, 404, { ok: false, error: "Файл не найден. Соберите проект: pnpm build" });
            return;
          }
          streamFile(res, fallback, fallbackStats, "no-store");
        });
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      const isAsset = filePath.includes(`${path.sep}assets${path.sep}`) || ext === ".woff2";
      streamFile(res, filePath, finalStats, isAsset ? "public, max-age=31536000, immutable" : "no-cache", MIME[ext]);
    });
  });
}

function streamFile(res, filePath, stats, cacheControl, contentType) {
  res.writeHead(200, {
    "content-type": contentType ?? MIME[path.extname(filePath).toLowerCase()] ?? "application/octet-stream",
    "content-length": stats.size,
    "cache-control": cacheControl,
    "x-content-type-options": "nosniff",
  });
  if (res.req.method === "HEAD") return res.end();
  const stream = fs.createReadStream(filePath);
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  } catch {
    sendJson(res, 400, { ok: false, error: "Некорректный URL" });
    return;
  }

  res.setHeader("content-security-policy", "frame-ancestors https://web.telegram.org https://*.telegram.org;");
  res.setHeader("referrer-policy", "strict-origin-when-cross-origin");
  res.setHeader("x-content-type-options", "nosniff");

  if (url.pathname.startsWith("/api/")) {
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    for (const entry of routes) {
      if (entry.method !== req.method) continue;
      const match = entry.pattern.exec(url.pathname);
      if (!match) continue;
      try {
        const result = await entry.handler(req, url, match);
        sendJson(res, req.method === "POST" ? 201 : 200, result ?? { ok: true });
      } catch (error) {
        const status = error instanceof HttpError ? error.status : 500;
        if (status >= 500) console.error(`[api] ${req.method} ${url.pathname}:`, error);
        sendJson(res, status, {
          ok: false,
          error: status >= 500 ? "Внутренняя ошибка сервера" : error.message,
          ...(error.details ? { details: error.details } : {}),
        });
      }
      return;
    }
    sendJson(res, 404, { ok: false, error: "Метод не найден" });
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    sendJson(res, 405, { ok: false, error: "Метод не поддерживается" });
    return;
  }

  serveStatic(req, res, url.pathname);
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

assertConfig();
server.listen(config.port, config.host, () => {
  console.log(`[smokehunter] API + мини-апп слушает http://${config.host}:${config.port}`);
  console.log(`[smokehunter] каталог: ${config.catalogFile}`);
  console.log(`[smokehunter] админы: ${config.adminIds.join(", ")}`);
  if (config.publicUrl) console.log(`[smokehunter] публичный адрес: ${config.publicUrl}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    console.log(`[smokehunter] ${signal}: останавливаемся`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}

export { server, store };
