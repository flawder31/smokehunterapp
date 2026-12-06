// Smoke-тест API: поднимает initData с валидной подписью и проверяет сценарии.
// Запуск: node scripts/smoke-test.mjs   (TEST_URL по умолчанию http://127.0.0.1:3100)
import crypto from "node:crypto";
import { config } from "../server/config.mjs";

const BASE = process.env.TEST_URL ?? "http://127.0.0.1:3100";
let failures = 0;

function makeInitData(userId, { username = "tester", firstName = "Тест" } = {}) {
  const user = JSON.stringify({ id: userId, first_name: firstName, username });
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: "SMOKE_TEST",
    user,
  });
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(config.botToken).digest();
  params.set("hash", crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex"));
  return params.toString();
}

async function call(path, { method = "GET", body, userId, username, firstName } = {}) {
  const headers = {};
  if (userId) headers["x-telegram-init-data"] = makeInitData(userId, { username, firstName });
  if (body) headers["content-type"] = "application/json";
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 120) };
  }
  return { status: response.status, json };
}

function check(name, condition, extra = "") {
  if (condition) {
    console.log(`  ok  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name} ${extra}`);
  }
}

const adminId = Number(process.env.TEST_ADMIN_ID ?? config.adminIds[0] ?? 929215143);
// Случайный id, чтобы тест можно было запускать повторно без остатков в базе.
const userId = 777000000 + Math.floor(Math.random() * 900000);

console.log(`Тест API: ${BASE}`);
const health = await call("/api/health");
check("health 200", health.status === 200 && health.json.ok === true, JSON.stringify(health));

const catalog = await call("/api/catalog");
const count = catalog.json.products?.length ?? 0;
check("catalog отдаёт товары", catalog.status === 200 && count > 100, `count=${count}`);
check("каталог без цен", catalog.json.hasPrices === false);
check(
  "разделы tobacco/liquids скрыты",
  (catalog.json.products ?? []).every((p) => !["tobacco", "liquids"].includes(p.category)),
);

const meAdmin = await call("/api/me", { userId: adminId });
check("админ распознан", meAdmin.json.user?.isAdmin === true, JSON.stringify(meAdmin.json));

const meUser = await call("/api/me", { userId });
check("обычный пользователь без прав", meUser.json.user?.isAdmin === false);

const noAuth = await call("/api/orders", { method: "POST", body: { productId: "x" } });
check("заказ без initData отклонён", noAuth.status === 401, `status=${noAuth.status}`);

const badHash = await fetch(`${BASE}/api/me`, {
  headers: { "x-telegram-init-data": "user=%7B%22id%22%3A1%7D&hash=deadbeef" },
});
check("подделанный initData отклонён", badHash.status === 401, `status=${badHash.status}`);

const product = catalog.json.products?.[0];
const order = await call("/api/orders", {
  method: "POST",
  userId,
  username: "smoke_test",
  body: { productId: product.id, quantity: 2, comment: "smoke-тест", contact: "@smoke_test" },
});
check("заказ создан", order.status === 201 && order.json.order?.id, JSON.stringify(order.json));

const mine = await call("/api/orders/mine", { userId });
check("заказ виден в профиле", mine.json.orders?.[0]?.productId === product.id);

const request = await call("/api/requests", {
  method: "POST",
  userId,
  username: "smoke_test",
  body: { message: "Ищу позицию для smoke-теста", contact: "@smoke_test" },
});
check("заявка создана", request.status === 201 && request.json.request?.id, JSON.stringify(request.json));

const reviewDenied = await call("/api/reviews", {
  method: "POST",
  userId: 777000222,
  body: { productId: product.id, rating: 5, text: "Отзыв без покупки" },
});
check("отзыв без покупки отклонён", reviewDenied.status === 403, `status=${reviewDenied.status}`);

const review = await call("/api/reviews", {
  method: "POST",
  userId,
  username: "smoke_test",
  body: {
    productId: product.id,
    rating: 5,
    text: "Отзыв после smoke-заказа",
    metrics: { strength: 5, sweetness: 5, cold: 5 },
  },
});
check("отзыв создан", review.status === 201 && review.json.review?.id, JSON.stringify(review.json));

const duplicate = await call("/api/reviews", {
  method: "POST",
  userId,
  body: { productId: product.id, rating: 4, text: "Повторный отзыв" },
});
check("повторный отзыв отклонён", duplicate.status === 409, `status=${duplicate.status}`);

const adminOrders = await call("/api/admin/orders", { userId: adminId });
check("админ видит заказы", adminOrders.status === 200 && adminOrders.json.orders?.length > 0);

const userOrders = await call("/api/admin/orders", { userId });
check("пользователь не видит админ-заказы", userOrders.status === 403, `status=${userOrders.status}`);

const summary = await call("/api/admin/summary", { userId: adminId });
check("сводка админа", summary.status === 200 && typeof summary.json.stats?.orders === "number");

const created = await call("/api/admin/products", {
  method: "POST",
  userId: adminId,
  body: {
    name: "SMOKE TEST",
    brand: "TEST",
    category: "vapes",
    description: "Тестовая карточка",
    nicotine: 0,
    color: "#baff29",
    metrics: { strength: 5, sweetness: 5, cold: 5 },
  },
});
check("карточка создана админом", created.status === 201 && created.json.product?.id, JSON.stringify(created.json));

const afterCreate = await call("/api/catalog");
check(
  "карточка появилась в каталоге",
  (afterCreate.json.products ?? []).some((p) => p.id === created.json.product?.id),
);

const removed = await call(`/api/admin/products/${created.json.product?.id}`, {
  method: "DELETE",
  userId: adminId,
});
check("карточка удалена", removed.status === 200 && removed.json.ok === true);

const page = await fetch(`${BASE}/`);
const html = await page.text();
check("мини-апп отдаётся", page.status === 200 && html.includes("<div id=\"root\">"));

console.log(failures ? `\nПРОВАЛЕНО: ${failures}` : "\nВСЕ ПРОВЕРКИ ПРОЙДЕНЫ");
process.exit(failures ? 1 : 0);