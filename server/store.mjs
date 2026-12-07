// Простое файловое хранилище (JSON) с атомарной записью.
// Для одного VPS этого достаточно; при росте нагрузки заменить на PostgreSQL.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config.mjs";

const TIME_ZONE = process.env.TIME_ZONE ?? "Europe/Moscow";

function normalizeSearch(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function nowLabel(date = new Date()) {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function shortId(prefix) {
  const stamp = Date.now().toString(36).toUpperCase();
  const random = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `${prefix}-${stamp}${random}`;
}

function emptyDb() {
  return {
    orders: [],
    requests: [],
    reviews: [],
    products: [],
    productOverrides: {},
    users: [],
    referralBonuses: [],
  };
}

export class Store {
  constructor(file = path.join(config.dataDir, "db.json")) {
    this.file = file;
    this.data = emptyDb();
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, "utf8");
      const parsed = JSON.parse(raw);
      this.data = { ...emptyDb(), ...parsed };
      let nextNumber = 1;
      for (const order of [...this.data.orders].reverse()) {
        if (!Number.isFinite(Number(order.number))) order.number = nextNumber;
        nextNumber = Math.max(nextNumber, Number(order.number) + 1);
      }
    } catch (error) {
      if (error.code !== "ENOENT") console.error(`[store] не удалось прочитать ${this.file}: ${error.message}`);
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), "utf8");
      fs.renameSync(tmp, this.file);
    } catch (error) {
      console.error(`[store] не удалось сохранить ${this.file}: ${error.message}`);
    }
  }

  // ---------- заказы ----------
  addOrder(order) {
    const number = Math.max(0, ...this.data.orders.map((item) => Number(item.number ?? item.id)).filter(Number.isFinite)) + 1;
    const record = {
      status: "new",
      number,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ...order,
    };
    record.createdAtLabel = nowLabel(new Date(record.createdAt));
    this.data.orders.unshift(record);
    this.save();
    return record;
  }

  getOrder(id) {
    return this.data.orders.find((order) => order.id === id) ?? null;
  }

  listOrders({ status, userId, limit = 100 } = {}) {
    return this.data.orders
      .filter((order) => (status ? order.status === status : true))
      .filter((order) => (userId ? Number(order.userId) === Number(userId) : true))
      .slice(0, limit);
  }

  updateOrder(id, patch) {
    const order = this.getOrder(id);
    if (!order) return null;
    Object.assign(order, patch, { updatedAt: new Date().toISOString() });
    this.save();
    return order;
  }

  deleteOrder(id) {
    const before = this.data.orders.length;
    this.data.orders = this.data.orders.filter((order) => String(order.id) !== String(id));
    if (this.data.orders.length !== before) this.save();
    return this.data.orders.length !== before;
  }

  // ---------- заявки «не нашли позицию» ----------
  addRequest(request) {
    const record = {
      status: "new",
      createdAt: new Date().toISOString(),
      ...request,
    };
    record.createdAtLabel = nowLabel(new Date(record.createdAt));
    this.data.requests.unshift(record);
    this.save();
    return record;
  }

  listRequests({ status, limit = 100 } = {}) {
    return this.data.requests
      .filter((request) => (status ? request.status === status : true))
      .slice(0, limit);
  }

  updateRequest(id, patch) {
    const request = this.data.requests.find((item) => item.id === id);
    if (!request) return null;
    Object.assign(request, patch);
    this.save();
    return request;
  }

  // ---------- отзывы ----------
  addReview(review) {
    const record = { createdAt: new Date().toISOString(), ...review };
    record.createdAtLabel = nowLabel(new Date(record.createdAt));
    this.data.reviews.unshift(record);
    this.save();
    return record;
  }

  listReviews(productId) {
    return this.data.reviews
      .filter((review) => (productId ? review.productId === productId : true))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  hasReview(userId, productId) {
    return this.data.reviews.some(
      (review) => Number(review.userId) === Number(userId) && review.productId === productId,
    );
  }

  hasPurchased(userId, productId) {
    return this.data.orders.some(
      (order) => Number(order.userId) === Number(userId) && order.productId === productId,
    );
  }

  // ---------- товары, созданные в админ-панели ----------
  addProduct(product) {
    this.data.products.unshift(product);
    this.save();
    return product;
  }

  updateProduct(id, patch) {
    const product = this.data.products.find((item) => item.id === id);
    if (!product) return null;
    Object.assign(product, patch);
    this.save();
    return product;
  }

  updateProductOverride(id, patch) {
    this.data.productOverrides[id] = {
      ...(this.data.productOverrides[id] ?? {}),
      ...patch,
    };
    this.save();
    return this.data.productOverrides[id];
  }

  deleteProduct(id) {
    const before = this.data.products.length;
    this.data.products = this.data.products.filter((item) => item.id !== id);
    if (this.data.products.length !== before) this.save();
    return before !== this.data.products.length;
  }

  stats() {
    const byStatus = this.data.orders.reduce((acc, order) => {
      acc[order.status] = (acc[order.status] ?? 0) + 1;
      return acc;
    }, {});
    return {
      orders: this.data.orders.length,
      ordersByStatus: byStatus,
      requests: this.data.requests.length,
      newRequests: this.data.requests.filter((request) => request.status === "new").length,
      reviews: this.data.reviews.length,
      customProducts: this.data.products.length,
      users: this.data.users.length,
    };
  }

  // ---------- пользователи ----------
  getUser(userId) {
    return this.data.users.find((user) => Number(user.id) === Number(userId)) ?? null;
  }

  getUserByReferralCode(code) {
    return this.data.users.find((user) => user.referralCode === code) ?? null;
  }

  upsertUser(userData) {
    const existing = this.getUser(userData.id);
    if (existing) {
      Object.assign(existing, userData, { updatedAt: new Date().toISOString() });
      this.save();
      return existing;
    }
    const record = {
      ...userData,
      referralCode: userData.referralCode ?? this.generateReferralCode(userData.id),
      referrerId: userData.referrerId ?? null,
      referredCount: 0,
      totalOrders: 0,
      totalSpent: 0,
      firstOrderAt: null,
      lastOrderAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.data.users.unshift(record);
    this.save();
    return record;
  }

  generateReferralCode(userId) {
    const base = String(userId).slice(-6);
    const random = crypto.randomBytes(2).toString("hex").toUpperCase();
    return `ref_${base}${random}`;
  }

  listUsers({ search = "", limit = 100, offset = 0 } = {}) {
    let users = [...this.data.users];
    if (search) {
      const q = normalizeSearch(search);
      users = users.filter((user) =>
        normalizeSearch(`${user.firstName} ${user.lastName} ${user.username} ${user.id}`).includes(q),
      );
    }
    // Сортируем по дате создания (новые сверху)
    users.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    return users.slice(offset, offset + limit);
  }

  countUsers({ search = "" } = {}) {
    if (!search) return this.data.users.length;
    const q = normalizeSearch(search);
    return this.data.users.filter((user) =>
      normalizeSearch(`${user.firstName} ${user.lastName} ${user.username} ${user.id}`).includes(q),
    ).length;
  }

  // ---------- реферальные бонусы ----------
  addReferralBonus(bonus) {
    const record = {
      status: "pending", // pending | credited | used | canceled
      createdAt: new Date().toISOString(),
      ...bonus,
    };
    this.data.referralBonuses.unshift(record);
    this.save();
    return record;
  }

  getReferralBonus(id) {
    return this.data.referralBonuses.find((bonus) => bonus.id === id) ?? null;
  }

  listReferralBonuses({ referrerId, referredUserId, status, limit = 100 } = {}) {
    return this.data.referralBonuses
      .filter((bonus) => (referrerId ? Number(bonus.referrerId) === Number(referrerId) : true))
      .filter((bonus) => (referredUserId ? Number(bonus.referredUserId) === Number(referredUserId) : true))
      .filter((bonus) => (status ? bonus.status === status : true))
      .slice(0, limit);
  }

  updateReferralBonus(id, patch) {
    const bonus = this.getReferralBonus(id);
    if (!bonus) return null;
    Object.assign(bonus, patch);
    this.save();
    return bonus;
  }

  getPendingReferralBonus(referrerId, referredUserId) {
    return this.data.referralBonuses.find(
      (bonus) =>
        Number(bonus.referrerId) === Number(referrerId) &&
        Number(bonus.referredUserId) === Number(referredUserId) &&
        bonus.status === "pending",
    ) ?? null;
  }

  getAvailableBonusAmount(referrerId) {
    return this.data.referralBonuses
      .filter((bonus) => Number(bonus.referrerId) === Number(referrerId) && bonus.status === "credited")
      .reduce((sum, bonus) => sum + (bonus.amount ?? 100), 0);
  }

  getUsedBonusAmount(referrerId) {
    return this.data.referralBonuses
      .filter((bonus) => Number(bonus.referrerId) === Number(referrerId) && bonus.status === "used")
      .reduce((sum, bonus) => sum + (bonus.amount ?? 100), 0);
  }

  // Начислить бонус рефереру когда заказ реферала становится delivered/done
  creditReferralBonus(referredUserId, orderId) {
    const referredUser = this.getUser(referredUserId);
    if (!referredUser || !referredUser.referrerId) return null;

    // Проверяем, что это первый заказ реферала
    const userOrders = this.data.orders.filter(
      (order) => Number(order.userId) === Number(referredUserId) && order.status === "delivered",
    );
    if (userOrders.length !== 1) return null; // Не первый завершённый заказ

    // Проверяем, не начислен ли уже бонус
    const existing = this.getPendingReferralBonus(referredUser.referrerId, referredUserId);
    if (existing) {
      // Обновляем существующий
      return this.updateReferralBonus(existing.id, { status: "credited", orderId, creditedAt: new Date().toISOString() });
    }

    // Создаём новый бонус
    return this.addReferralBonus({
      id: shortId("RB"),
      referrerId: referredUser.referrerId,
      referredUserId,
      amount: 100,
      status: "credited",
      orderId,
      creditedAt: new Date().toISOString(),
    });
  }

  // Отменить бонус если заказ отменён
  cancelReferralBonus(referredUserId, orderId) {
    const bonus = this.data.referralBonuses.find(
      (b) => Number(b.referredUserId) === Number(referredUserId) && b.orderId === orderId && b.status !== "canceled",
    );
    if (bonus) {
      return this.updateReferralBonus(bonus.id, { status: "canceled", canceledAt: new Date().toISOString() });
    }
    return null;
  }

  // Использовать бонус при оформлении заказа
  useReferralBonuses(referrerId, orderId, maxAmount = 500) {
    const available = this.data.referralBonuses
      .filter((bonus) => Number(bonus.referrerId) === Number(referrerId) && bonus.status === "credited")
      .sort((a, b) => (a.creditedAt > b.creditedAt ? 1 : -1)); // Сначала старые

    let remaining = maxAmount;
    const used = [];

    for (const bonus of available) {
      if (remaining <= 0) break;
      const useAmount = Math.min(bonus.amount ?? 100, remaining);
      this.updateReferralBonus(bonus.id, {
        status: "used",
        usedAt: new Date().toISOString(),
        usedOrderId: orderId,
        usedAmount: useAmount,
      });
      used.push({ bonusId: bonus.id, amount: useAmount });
      remaining -= useAmount;
    }

    return used;
  }
}
