// Клиент API. Все запросы, кроме /api/me и /api/orders, требуют initData из Telegram.
import type { Metrics, Product } from "./catalog";
import { initData, inTelegram } from "./telegram";

export type ApiUser = { id: number; name: string; username: string; isAdmin: boolean };

export type OrderRecord = {
  id: string;
  number?: number;
  productId: string;
  productName: string;
  quantity: number;
  status: string;
  createdAt: string;
  createdAtLabel: string;
  referralDiscount?: number;
};

export type ReviewRecord = {
  id: string;
  productId: string;
  userId: number;
  author: string;
  username: string;
  rating: number;
  text: string;
  metrics?: Metrics;
  createdAt: string;
  createdAtLabel: string;
};

export type AdminOrder = OrderRecord & {
  userId: number;
  userName: string;
  username: string;
  productId: string;
  comment?: string;
  contact?: string;
  updatedAt: string;
  referralCode?: string;
  referralDiscount?: number;
};

export type AdminRequest = {
  id: string;
  userId: number;
  userName: string;
  username: string;
  message: string;
  contact?: string;
  status: string;
  createdAt: string;
  createdAtLabel: string;
};

export type ReferralInfo = {
  referralCode: string | null;
  referralLink: string | null;
  availableBonus: number;
  usedBonus: number;
  referredCount: number;
  maxBonuses: number;
  maxDiscount: number;
};

export type AdminUser = {
  id: number;
  firstName: string;
  lastName: string;
  username: string;
  referralCode: string;
  referrerId: number | null;
  referredCount: number;
  totalOrders: number;
  deliveredOrders: number;
  totalSpent: number;
  firstOrderAt: string | null;
  lastOrderAt: string | null;
  availableBonus: number;
  usedBonus: number;
  pendingBonus: number;
  createdAt: string;
  createdAtLabel: string;
  orders: AdminOrder[];
  requests: AdminRequest[];
  reviews: ReviewRecord[];
  referralBonuses: Array<{
    id: string;
    referredUserId: number;
    amount: number;
    status: string;
    orderId: string;
    createdAt: string;
    creditedAt?: string;
    usedAt?: string;
  }>;
  referredUsers: Array<{
    id: number;
    firstName: string;
    lastName: string;
    username: string;
    totalOrders: number;
    createdAt: string;
  }>;
};

export type AdminUsersResponse = {
  ok: true;
  users: AdminUser[];
  total: number;
};

export type CatalogResponse = {
  categories: Record<string, string>;
  categoryIds: string[];
  comingSoonCategories: string[];
  hasPrices: boolean;
  products: Product[];
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set("content-type", "application/json");
  const data = initData();
  if (data) headers.set("x-telegram-init-data", data);

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiError(0, "Нет связи с сервером. Проверьте подключение и попробуйте снова.");
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.ok === false) {
    const message = payload?.error || `Ошибка сервера (${response.status})`;
    throw new ApiError(response.status, message);
  }
  return payload as T;
}

export const api = {
  me: () => request<{ ok: true; user: ApiUser }>("/api/me"),
  referral: () => request<{ ok: true; referralCode: string | null; referralLink: string | null; availableBonus: number; usedBonus: number; referredCount: number; maxBonuses: number; maxDiscount: number }>("/api/me/referral"),
  applyReferral: (referralCode: string) => request<{ ok: true; referralCode: string; discount: number; referrerName: string }>("/api/orders/apply-referral", {
    method: "POST",
    body: JSON.stringify({ referralCode }),
  }),
  catalog: () => request<CatalogResponse>("/api/catalog"),
  reviews: (productId: string) =>
    request<{ ok: true; reviews: ReviewRecord[] }>(
      `/api/reviews?productId=${encodeURIComponent(productId)}`,
    ),
  myOrders: () => request<{ ok: true; orders: OrderRecord[] }>("/api/orders/mine"),
  createOrder: (body: {
    productId: string;
    quantity: number;
    contact?: string;
    comment?: string;
    referralCode?: string;
  }) =>
    request<{ ok: true; order: { id: string; number?: number; status: string; createdAt: string; referralDiscount?: number } }>("/api/orders", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  createRequest: (body: { message: string; contact?: string }) =>
    request<{ ok: true; request: { id: string; status: string } }>("/api/requests", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  createReview: (body: {
    productId: string;
    rating: number;
    text: string;
    metrics?: Metrics;
  }) =>
    request<{ ok: true; review: { id: string; createdAt: string } }>("/api/reviews", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  admin: {
    summary: () => request<{ ok: true; stats: Record<string, number | Record<string, number>> }>("/api/admin/summary"),
    products: () => request<{ ok: true; products: Product[] }>("/api/admin/products"),
    orders: (status = "") =>
      request<{ ok: true; orders: AdminOrder[] }>(`/api/admin/orders${status ? `?status=${status}` : ""}`),
    setOrderStatus: (id: string, status: string) =>
      request<{ ok: true }>(`/api/admin/orders/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
    deleteOrder: (id: string) =>
      request<{ ok: true }>(`/api/admin/orders/${encodeURIComponent(id)}`, { method: "DELETE" }),
    requests: () => request<{ ok: true; requests: AdminRequest[] }>("/api/admin/requests"),
    setRequestStatus: (id: string, status: string) =>
      request<{ ok: true }>(`/api/admin/requests/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
    createProduct: (body: {
      name: string;
      brand: string;
      category: string;
      description: string;
      nicotine: number;
      color: string;
      price?: number | null;
      metrics?: Metrics;
    }) =>
      request<{ ok: true; product: Product }>("/api/admin/products", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    updateProduct: (id: string, body: Partial<{
      name: string;
      brand: string;
      category: string;
      description: string;
      nicotine: number;
      color: string;
      price: number | null;
      metrics: Metrics;
      seriesPrefix?: string;
    }>) =>
      request<{ ok: true; product: Product }>(`/api/admin/products/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    deleteProduct: (id: string) =>
      request<{ ok: true }>(`/api/admin/products/${encodeURIComponent(id)}`, { method: "DELETE" }),
    users: (search = "", limit = 50, offset = 0) =>
      request<AdminUsersResponse>(`/api/admin/users?search=${encodeURIComponent(search)}&limit=${limit}&offset=${offset}`),
    userDetails: (id: string) =>
      request<{ ok: true; user: AdminUser }>(`/api/admin/users/${encodeURIComponent(id)}`),
  },
};

export function requireTelegram() {
  return inTelegram();
}