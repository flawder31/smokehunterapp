// Простое файловое хранилище (JSON) с атомарной записью.
// Для одного VPS этого достаточно; при росте нагрузки заменить на PostgreSQL.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config.mjs";

const TIME_ZONE = process.env.TIME_ZONE ?? "Europe/Moscow";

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
  return { orders: [], requests: [], reviews: [], products: [], productOverrides: {} };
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
    };
  }
}
