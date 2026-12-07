import { useEffect, useMemo, useState } from "react";
import type { CSSProperties, FormEvent, ReactNode } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Battery,
  Check,
  ChevronRight,
  Circle,
  ClipboardList,
  Clock,
  Copy,
  Droplet,
  ExternalLink,
  Gift,
  Heart,
  LayoutGrid,
  MessageSquare,
  Minus,
  Moon,
  Package,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Star,
  Sun,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import {
  categories,
  categoryIds,
  formatPrice,
  displayProductName,
  displayProductDescription,
  isComingSoon,
  libraryProducts,
  matchesSearch,
  normalizeSearch,
  type Category,
  type Metrics,
  type Product,
} from "./catalog";
import {
  api,
  ApiError,
  type AdminOrder,
  type AdminRequest,
  type AdminUser,
  type ReferralInfo,
  type ApiUser,
  type OrderRecord,
  type ReviewRecord,
} from "./api";
import { haptic, inTelegram, webApp } from "./telegram";

type Screen = "catalog" | "favorites" | "profile" | "admin";
type Sheet = { type: "order"; product: Product; referral?: ReferralInfo | null } | { type: "request" } | null;

const labels: [keyof Metrics, string][] = [
  ["strength", "Крепость"],
  ["sweetness", "Сладость"],
  ["cold", "Холод"],
];
const pageSize = 24;
const ORDER_STATUSES = ["new", "confirmed", "delivered", "canceled"];
const REQUEST_STATUSES = ["new", "in_progress", "done"];
const statusLabels: Record<string, string> = {
  new: "Новый",
  confirmed: "Подтверждён",
  delivered: "Выдан",
  canceled: "Отменён",
  in_progress: "В работе",
  done: "Готово",
};

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function useSaved<T>(key: string, initial: T | (() => T)) {
  const [value, setValue] = useState<T>(() => {
    const saved = read<T | undefined>(key, undefined);
    if (saved !== undefined) return saved;
    return typeof initial === "function" ? (initial as () => T)() : initial;
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* Session remains usable without storage. */
    }
  }, [key, value]);
  return [value, setValue] as const;
}

function Bars({ value }: { value: Metrics }) {
  return (
    <div className="bars">
      {labels.map(([key, title]) => (
        <div key={key}>
          <div className="bar-label">
            <span>{title}</span>
            <b>
              {value[key]}
              <small>/10</small>
            </b>
          </div>
          <div
            className="bar-track"
            role="meter"
            aria-label={title}
            aria-valuenow={value[key]}
            aria-valuemin={0}
            aria-valuemax={10}
          >
            <i style={{ width: `${value[key] * 10}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}
function Ranges({ value, onChange }: { value: Metrics; onChange: (value: Metrics) => void }) {
  return (
    <div className="ranges">
      {labels.map(([key, title]) => (
        <label key={key}>
          {title}
          <b>{value[key]}/10</b>
          <input
            type="range"
            min="0"
            max="10"
            value={value[key]}
            onChange={(e) => onChange({ ...value, [key]: Number(e.target.value) })}
          />
        </label>
      ))}
    </div>
  );
}
function Visual({ product }: { product: Product }) {
  const Icon = product.category === "tobacco" ? Circle
    : product.category === "liquids" ? Droplet : Battery;
  return (
    <div className="visual" style={{ "--device-color": product.color } as CSSProperties}>
      {product.image ? (
        <img
          src={`${import.meta.env.BASE_URL}catalog/${product.image}`}
          alt=""
          loading="lazy"
          decoding="async"
        />
      ) : product.color && product.category === "vapes" ? (
        <div className="device" aria-hidden="true">
          <div className="mouth" />
          <div className="device-body">
            <span>SH</span>
            <i />
            <small>{displayProductName(product.name)}</small>
          </div>
        </div>
      ) : (
        <div className="visual-placeholder">
          <Icon size={38} aria-hidden="true" />
          <span>Фото скоро</span>
        </div>
      )}
    </div>
  );
}
function StatusPill({ status }: { status: string }) {
  return <span className={`pill pill-${status}`}>{statusLabels[status] ?? status}</span>;
}

// ---------- модальные окна ----------
function SheetShell({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  return (
    <div className="sheet-backdrop" role="presentation" onMouseDown={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="sheet-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p className="muted">{subtitle}</p>}
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Закрыть">
            <X size={20} />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

function OrderSheet({ product, onClose, referral }: { product: Product; onClose: () => void; referral: ReferralInfo | null }) {
  const [quantity, setQuantity] = useState(1);
  const [contact, setContact] = useState("");
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [orderId, setOrderId] = useState("");
  const [referralCode, setReferralCode] = useState("");
  const [referralDiscount, setReferralDiscount] = useState(0);
  const [applyingReferral, setApplyingReferral] = useState(false);

  const applyReferral = async () => {
    if (!referralCode.trim() || applyingReferral) return;
    setApplyingReferral(true);
    setError("");
    try {
      const result = await api.applyReferral(referralCode.trim());
      setReferralDiscount(result.discount);
      setReferralCode(result.referralCode);
      setError("");
      haptic("success");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось применить реферальный код");
      haptic("error");
    } finally {
      setApplyingReferral(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setError("");
    try {
      const result = await api.createOrder({
        productId: product.id,
        quantity,
        contact: contact.trim() || undefined,
        comment: comment.trim() || undefined,
        referralCode: referralDiscount > 0 ? referralCode : undefined,
      });
      setOrderId(result.order.id);
      haptic("success");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось отправить заказ");
      haptic("error");
    } finally {
      setSending(false);
    }
  };

  if (orderId) {
    return (
      <SheetShell title="Заказ отправлен" onClose={onClose}>
        <div className="success-state">
          <span className="success-icon">
            <Check size={34} />
          </span>
          <h3>Заказ № {orderId}</h3>
          <p className="muted">
            Менеджер свяжется с вами, подтвердит наличие и стоимость. Цены в мини-аппе не
            указаны — итоговую сумму назовёт менеджер.
          </p>
          <button className="primary" onClick={onClose}>
            Отлично
          </button>
        </div>
      </SheetShell>
    );
  }

  return (
    <SheetShell
      title="Оформить заказ"
      subtitle={`${categories[product.category]} · ${product.brand}`}
      onClose={onClose}
    >
      <form className="editor" onSubmit={submit}>
        <div className="order-product">
          <span className="mini-swatch" style={{ background: product.color }} />
          <span>
            <b>{displayProductName(product.name)}</b>
            <small>
              {formatPrice(product.price) ?? "Цена и наличие — по запросу"}
            </small>
          </span>
        </div>
        <div className="qty">
          <span>Количество</span>
          <div className="qty-controls">
            <button
              type="button"
              onClick={() => setQuantity((value) => Math.max(1, value - 1))}
              aria-label="Меньше"
            >
              <Minus size={16} />
            </button>
            <b>{quantity}</b>
            <button
              type="button"
              onClick={() => setQuantity((value) => Math.min(99, value + 1))}
              aria-label="Больше"
            >
              <Plus size={16} />
            </button>
          </div>
        </div>

        {referral && referral.availableBonus > 0 && (
          <div className="referral-discount-section">
            <h3>Реферальная скидка</h3>
            <p className="muted">
              Доступно: <b>{referral.availableBonus} ₽</b> (макс. {referral.maxDiscount} ₽ за заказ)
            </p>
            <div className="referral-input-group">
              <input
                type="text"
                value={referralCode}
                onChange={(event) => setReferralCode(event.target.value)}
                placeholder="Введите реферальный код друга"
                disabled={referralDiscount > 0 || applyingReferral}
              />
              {referralDiscount > 0 ? (
                <div className="referral-applied">
                  <span>Применено: <b>-{referralDiscount} ₽</b></span>
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() => {
                      setReferralCode("");
                      setReferralDiscount(0);
                    }}
                  >
                    Убрать
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="primary small"
                  onClick={applyReferral}
                  disabled={applyingReferral || !referralCode.trim()}
                >
                  {applyingReferral ? "Применяем…" : "Применить"}
                </button>
              )}
            </div>
          </div>
        )}

        <label>
          Контакт для связи
          <input
            value={contact}
            onChange={(event) => setContact(event.target.value)}
            placeholder="@username или телефон"
            maxLength={120}
          />
        </label>
        <label>
          Комментарий
          <textarea
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            placeholder="Пожелания, удобное время для звонка"
            maxLength={1000}
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            <AlertCircle size={16} /> {error}
          </p>
        )}
        <button className="primary" type="submit" disabled={sending}>
          <Send size={18} /> {sending ? "Отправляем…" : "Отправить заказ"}
        </button>
        <p className="form-note">
          Нажимая кнопку, вы соглашаетесь на обработку данных для связи по заказу. 18+
        </p>
      </form>
    </SheetShell>
  );
}

function RequestSheet({ onClose }: { onClose: () => void }) {
  const [message, setMessage] = useState("");
  const [contact, setContact] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [requestId, setRequestId] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setError("");
    try {
      const result = await api.createRequest({
        message: message.trim(),
        contact: contact.trim() || undefined,
      });
      setRequestId(result.request.id);
      haptic("success");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось отправить заявку");
      haptic("error");
    } finally {
      setSending(false);
    }
  };

  if (requestId) {
    return (
      <SheetShell title="Заявка отправлена" onClose={onClose}>
        <div className="success-state">
          <span className="success-icon">
            <Check size={34} />
          </span>
          <h3>Заявка № {requestId}</h3>
          <p className="muted">
            Мы получили ваш запрос и уже передали его менеджеру. Он свяжется с вами и подберёт
            позицию.
          </p>
          <button className="primary" onClick={onClose}>
            Отлично
          </button>
        </div>
      </SheetShell>
    );
  }

  return (
    <SheetShell
      title="Не нашли нужную позицию?"
      subtitle="Опишите, что ищете — менеджер подберёт и свяжется с вами"
      onClose={onClose}
    >
      <form className="editor" onSubmit={submit}>
        <label>
          Что ищете
          <textarea
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="Например: Lost Mary X Link, вкус манго, 2 шт."
            required
            minLength={3}
            maxLength={1000}
          />
        </label>
        <label>
          Контакт для связи
          <input
            value={contact}
            onChange={(event) => setContact(event.target.value)}
            placeholder="@username или телефон"
            maxLength={120}
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            <AlertCircle size={16} /> {error}
          </p>
        )}
        <button className="primary" type="submit" disabled={sending}>
          <Send size={18} /> {sending ? "Отправляем…" : "Отправить запрос"}
        </button>
      </form>
    </SheetShell>
  );
}

// ---------- админ ----------
function AdminPanel({ onCatalogChange }: { onCatalogChange: () => void }) {
  const [tab, setTab] = useState<"orders" | "requests" | "products" | "users">("orders");
  const [userSearch, setUserSearch] = useState("");
  const [userPage, setUserPage] = useState(1);
  const [userDetail, setUserDetail] = useState<AdminUser | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [usersTotal, setUsersTotal] = useState(0);
  const [usersLoading, setUsersLoading] = useState(false);
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [requests, setRequests] = useState<AdminRequest[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [stats, setStats] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [metrics, setMetrics] = useState<Metrics>({ strength: 5, sweetness: 5, cold: 5 });
  const [editMetrics, setEditMetrics] = useState<Metrics>({ strength: 5, sweetness: 5, cold: 5 });
  const [editing, setEditing] = useState<Product | null>(null);
  const [productSearch, setProductSearch] = useState("");
  const [productBrand, setProductBrand] = useState("");
  const [productPage, setProductPage] = useState(1);
  const [openBrands, setOpenBrands] = useState<string[]>([]);

  const usersPerPage = 30;

  const productBrands = useMemo(
    () => [...new Set(products.map((product) => product.brand))].sort((a, b) => a.localeCompare(b, "ru")),
    [products],
  );
  const filteredProducts = useMemo(() => {
    const query = normalizeSearch(productSearch);
    return products.filter((product) =>
      (!productBrand || product.brand === productBrand) &&
      (!query || normalizeSearch(`${product.name} ${product.brand}`).includes(query)),
    );
  }, [products, productBrand, productSearch]);
  const productsPerPage = 60;
  const visibleProducts = filteredProducts.slice(0, productPage * productsPerPage);
  const groupedProducts = useMemo(() => {
    const groups = new Map<string, Product[]>();
    for (const product of visibleProducts) groups.set(product.brand, [...(groups.get(product.brand) ?? []), product]);
    return [...groups.entries()];
  }, [visibleProducts]);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [summary, orderList, requestList, productList] = await Promise.all([
        api.admin.summary(),
        api.admin.orders(),
        api.admin.requests(),
        api.admin.products(),
      ]);
      setStats(summary.stats as Record<string, unknown>);
      setOrders(orderList.orders);
      setRequests(requestList.requests);
      setProducts(productList.products);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось загрузить данные");
    } finally {
      setLoading(false);
    }
  };

  const loadUsers = async (page = 1) => {
    setUsersLoading(true);
    setError("");
    try {
      const result = await api.admin.users(userSearch, usersPerPage, (page - 1) * usersPerPage);
      setUsers(result.users);
      setUsersTotal(result.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось загрузить пользователей");
    } finally {
      setUsersLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (tab === "users") {
      setUserPage(1);
      void loadUsers(1);
    }
  }, [tab, userSearch]);

  useEffect(() => {
    if (editing) {
      setEditMetrics(
        editing.metrics ?? { strength: 5, sweetness: 5, cold: 5 },
      );
    }
  }, [editing]);

  const changeOrder = async (id: string, status: string) => {
    try {
      await api.admin.setOrderStatus(id, status);
      setOrders((current) => current.map((order) => (order.id === id ? { ...order, status } : order)));
      haptic("success");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось обновить заказ");
    }
  };

  const deleteOrder = async (id: string) => {
    try {
      await api.admin.deleteOrder(id);
      setOrders((current) => current.filter((order) => order.id !== id));
      haptic("success");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось удалить заказ");
      haptic("error");
    }
  };

  const changeRequest = async (id: string, status: string) => {
    try {
      await api.admin.setRequestStatus(id, status);
      setRequests((current) =>
        current.map((request) => (request.id === id ? { ...request, status } : request)),
      );
      haptic("success");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось обновить заявку");
    }
  };

  return (
    <>
      <span className="eyebrow">УПРАВЛЕНИЕ</span>
      <h1>
        Админ-панель<span className="dot">.</span>
      </h1>
      <p className="description">Заказы, заявки и карточки магазина</p>

      <div className="stat-grid">
        <div className="stat">
          <span>Заказов</span>
          <b>{Number(stats?.orders ?? 0)}</b>
        </div>
        <div className="stat">
          <span>Новых</span>
          <b>{Number((stats?.ordersByStatus as Record<string, number>)?.new ?? 0)}</b>
        </div>
        <div className="stat">
          <span>Заявок</span>
          <b>{Number(stats?.requests ?? 0)}</b>
        </div>
        <div className="stat">
          <span>Отзывов</span>
          <b>{Number(stats?.reviews ?? 0)}</b>
        </div>
      </div>

      <div className="admin-tabs" role="tablist">
        {(
          [
            ["orders", "Заказы", ClipboardList],
            ["requests", "Заявки", MessageSquare],
            ["products", "Карточки", Package],
            ["users", "Пользователи", UserRound],
          ] as const
        ).map(([id, title, Icon]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "active" : ""}
            onClick={() => setTab(id)}
          >
            <Icon size={16} /> {title}
          </button>
        ))}
        <button className="refresh" onClick={() => void load()} aria-label="Обновить">
          <RefreshCw size={16} className={loading ? "spin" : ""} />
        </button>
      </div>

      {error && (
        <p className="form-error" role="alert">
          <AlertCircle size={16} /> {error}
        </p>
      )}

      {tab === "orders" && (
        <div className="admin-list">
          {!orders.length && !loading && <p className="notice">Заказов пока нет.</p>}
          {orders.map((order) => (
            <article className="admin-row" key={order.id}>
              <div className="section-title">
                <b>{order.productName}</b>
                <StatusPill status={order.status} />
              </div>
              <p className="muted">
                {order.quantity} шт. · {order.userName}
                {order.username ? ` (@${order.username})` : ""} · {order.createdAtLabel}
              </p>
              {order.comment && <p className="muted">💬 {order.comment}</p>}
              {order.contact && <p className="muted">📞 {order.contact}</p>}
              <div className="row-actions">
                <select
                  value={order.status}
                  onChange={(event) => void changeOrder(order.id, event.target.value)}
                  aria-label={`Статус заказа ${order.id}`}
                >
                  {ORDER_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {statusLabels[status]}
                    </option>
                  ))}
                </select>
                <span className="order-actions">
                  <code>№ {order.number ?? order.id}</code>
                  <button className="danger-icon" type="button" onClick={() => void deleteOrder(order.id)} aria-label={`Удалить заказ ${order.number ?? order.id}`}>
                    <Trash2 size={16} />
                  </button>
                </span>
              </div>
            </article>
          ))}
        </div>
      )}

      {tab === "users" && (
        <section className="admin-list">
          <label className="search">
            <Search size={18} />
            <input aria-label="Поиск пользователей" placeholder="Имя, username или Telegram ID"
              value={userSearch} onChange={(event) => setUserSearch(event.target.value)} />
          </label>
          <p className="muted">Пользователи с обращениями. История основана на загруженных заявках.</p>
          {[...new Set(requests.map((request) => request.userId))].map((id) => {
            const history = requests.filter((request) => request.userId === id);
            const person = history[0];
            if (!normalizeSearch(`${person.userName} ${person.username} ${id}`).includes(normalizeSearch(userSearch))) return null;
            return (
              <article className="admin-row" key={id}>
                <b>{person.userName || "Пользователь"}</b>
                <small>{person.username ? `@${person.username} · ` : ""}ID {id}</small>
                <p className="muted">Обращений: {history.length} · Новых: {history.filter((item) => item.status === "new").length} · Завершено: {history.filter((item) => item.status === "done").length}</p>
                <details>
                  <summary>История обращений</summary>
                  {history.map((item) => <div className="admin-row" key={item.id}>
                    <small>{item.createdAtLabel}</small><p>{item.message}</p><StatusPill status={item.status} />
                  </div>)}
                </details>
              </article>
            );
          })}
          {!requests.length && !loading && <p className="notice">Пользователей с обращениями пока нет.</p>}
        </section>
      )}

      {tab === "requests" && (
        <div className="admin-list">
          {!requests.length && !loading && <p className="notice">Заявок пока нет.</p>}
          {requests.map((request) => (
            <article className="admin-row" key={request.id}>
              <div className="section-title">
                <b>{request.message}</b>
                <StatusPill status={request.status} />
              </div>
              <p className="muted">
                {request.userName}
                {request.username ? ` (@${request.username})` : ""} · {request.createdAtLabel}
              </p>
              {request.contact && <p className="muted">📞 {request.contact}</p>}
              <div className="row-actions">
                <select
                  value={request.status}
                  onChange={(event) => void changeRequest(request.id, event.target.value)}
                  aria-label={`Статус заявки ${request.id}`}
                >
                  {REQUEST_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {statusLabels[status]}
                    </option>
                  ))}
                </select>
                <code>{request.id}</code>
              </div>
            </article>
          ))}
        </div>
      )}

      {tab === "products" && (
        <>
          <form
            className="editor"
            onSubmit={async (event) => {
              event.preventDefault();
              const formEl = event.currentTarget;
              const form = new FormData(formEl);
              setError("");
              try {
                await api.admin.createProduct({
                  name: String(form.get("name")).trim(),
                  brand: String(form.get("brand")).trim(),
                  category: String(form.get("category")),
                  description: String(form.get("description")).trim(),
                  nicotine: Number(form.get("nicotine")),
                  color: String(form.get("color")),
                  price: form.get("price") ? Number(form.get("price")) : null,
                  metrics,
                });
                formEl.reset();
                setMetrics({ strength: 5, sweetness: 5, cold: 5 });
                onCatalogChange();
                haptic("success");
              } catch (err) {
                setError(err instanceof ApiError ? err.message : "Не удалось создать карточку");
                haptic("error");
              }
            }}
          >
            <div className="section-title">
              <h2>Новая карточка</h2>
              <Plus size={20} />
            </div>
            <label>
              Название
              <input name="name" placeholder="Например, NOVA S" required maxLength={80} />
            </label>
            <label>
              Бренд
              <input name="brand" required maxLength={60} />
            </label>
            <label>
              Категория
              <select name="category">
                {categoryIds
                  .filter((id) => !isComingSoon(id))
                  .map((id) => (
                    <option key={id} value={id}>
                      {categories[id]}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Описание
              <textarea
                name="description"
                placeholder="Информация о продукте"
                required
                maxLength={1000}
              />
            </label>
            <div className="form-row">
              <label>
                Никотин, мг/мл
                <input
                  name="nicotine"
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  defaultValue="0"
                  required
                />
              </label>
              <label>
                Цена, ₽
                <input
                  name="price"
                  type="number"
                  min="0"
                  max="1000000"
                  step="1"
                  placeholder="Оставьте пустым для «по запросу»"
                />
              </label>
              <label>
                Цвет макета
                <input name="color" type="color" defaultValue="#baff29" />
              </label>
            </div>
            <h3>Характеристики</h3>
            <Ranges value={metrics} onChange={setMetrics} />
            <button className="primary" type="submit">
              <Plus size={18} /> Добавить карточку
            </button>
          </form>

          <div className="section-title">
            <h2>Каталог</h2>
            <span>Цена редактируется по нажатию</span>
          </div>
          <div className="admin-list">
            {editing && (
              <form
                className="editor"
                onSubmit={async (event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  setError("");
                  try {
                    await api.admin.updateProduct(editing.id, {
                      name: String(form.get("name")).trim(),
                      brand: String(form.get("brand")).trim(),
                      description: String(form.get("description")).trim(),
                      nicotine: Number(form.get("nicotine")),
                      color: String(form.get("color")),
                      price: form.get("price") ? Number(form.get("price")) : null,
                      metrics: editMetrics,
                    });
                    setEditing(null);
                    onCatalogChange();
                    setTab("products");
                    haptic("success");
                  } catch (err) {
                    setError(
                      err instanceof ApiError ? err.message : "Не удалось обновить карточку",
                    );
                    haptic("error");
                  }
                }}
              >
                <div className="section-title">
                  <h2>Редактирование</h2>
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => setEditing(null)}
                    aria-label="Отменить"
                  >
                    <X size={18} />
                  </button>
                </div>
                <label>
                  Название
                  <input
                    name="name"
                    defaultValue={editing.name}
                    required
                    maxLength={80}
                  />
                </label>
                <label>
                  Бренд
                  <input
                    name="brand"
                    defaultValue={editing.brand}
                    required
                    maxLength={60}
                  />
                </label>
                <label>
                  Описание
                  <textarea
                    name="description"
                    defaultValue={editing.description}
                    maxLength={1000}
                  />
                </label>
                <div className="form-row">
                  <label>
                    Никотин, мг/мл
                    <input
                      name="nicotine"
                      type="number"
                      min="0"
                      max="100"
                      step="0.1"
                      defaultValue={editing.nicotine ?? 0}
                    />
                  </label>
                  <label>
                    Цена, ₽
                    <input
                      name="price"
                      type="number"
                      min="0"
                      max="1000000"
                      step="1"
                      defaultValue={editing.price ?? ""}
                      placeholder="Пусто — по запросу"
                    />
                  </label>
                  <label>
                    Цвет макета
                    <input
                      name="color"
                      type="color"
                      defaultValue={editing.color ?? "#baff29"}
                    />
                  </label>
                </div>
                <h3>Характеристики</h3>
                <Ranges value={editMetrics} onChange={setEditMetrics} />
                <button className="primary" type="submit">
                  <Check size={18} /> Сохранить
                </button>
                <button
                  className="ghost"
                  type="button"
                  onClick={async (event) => {
                    const form = new FormData(event.currentTarget.closest("form")!);
                    const priceValue = String(form.get("price") ?? "").trim();
                    const seriesPrefix = editing.name.split(" — ")[0].trim();
                    try {
                      await api.admin.updateProduct(editing.id, {
                        price: priceValue ? Number(priceValue) : null,
                        seriesPrefix,
                      });
                      onCatalogChange();
                      setError("");
                      haptic("success");
                    } catch (err) {
                      setError(err instanceof ApiError ? err.message : "Не удалось применить цену к серии");
                      haptic("error");
                    }
                  }}
                >
                  Применить цену ко всей серии
                </button>
              </form>
            )}
            <div className="product-tools">
              <input
                value={productSearch}
                onChange={(event) => { setProductSearch(event.target.value); setProductPage(1); }}
                placeholder="Найти бренд или модель"
                aria-label="Поиск карточек"
              />
              <select value={productBrand} onChange={(event) => { setProductBrand(event.target.value); setProductPage(1); }} aria-label="Фильтр по бренду">
                <option value="">Все бренды ({products.length})</option>
                {productBrands.map((brand) => <option key={brand} value={brand}>{brand}</option>)}
              </select>
            </div>
            <div className="brand-groups">
              {!filteredProducts.length && <p className="notice">Ничего не найдено.</p>}
              {groupedProducts.map(([brand, brandProducts]) => {
                const isOpen = openBrands.includes(brand) || Boolean(productSearch) || Boolean(productBrand);
                return (
                  <section className="brand-group" key={brand}>
                    <button className="brand-group-head" type="button" onClick={() => setOpenBrands((current) => isOpen ? current.filter((item) => item !== brand) : [...current, brand])}>
                      <span><b>{brand}</b><small>{brandProducts.length} моделей в выдаче</small></span>
                      <ChevronRight size={18} className={isOpen ? "rotated" : ""} />
                    </button>
                    {isOpen && <div className="brand-products">
                      {brandProducts.map((product) => (
                        <button className="list-row" key={product.id} type="button" onClick={() => setEditing(product)}>
                          <span><b>{displayProductName(product.name)}</b><small>{formatPrice(product.price)}</small></span>
                          <ChevronRight size={16} />
                        </button>
                      ))}
                    </div>}
                  </section>
                );
              })}
            </div>
            {visibleProducts.length < filteredProducts.length && <button className="load-more" onClick={() => setProductPage((page) => page + 1)}>Показать ещё</button>}
          </div>
        </>
      )}
    </>
  );
}

// ---------- приложение ----------
export default function App() {
  const [theme, setTheme] = useSaved<"dark" | "light">("smoke-hunter-theme", "dark");
  const [ageConfirmed, setAgeConfirmed] = useSaved<boolean>("smoke-hunter-age-confirmed", false);
  const [ageDeclined, setAgeDeclined] = useState(false);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const color = theme === "light" ? "#f3effa" : "#121018";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
    webApp()?.setHeaderColor?.(color);
    webApp()?.setBackgroundColor?.(color);
  }, [theme]);

  const [catalog, setCatalog] = useState<Product[]>(libraryProducts);
  const [user, setUser] = useState<ApiUser | null>(null);
  const [favorites, setFavorites] = useSaved<string[]>("smoke-hunter-info-favorites-v1", []);
  const [screen, setScreen] = useState<Screen>("catalog");
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category | "">("");
  const [brand, setBrand] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [toast, setToast] = useState("");
  const [sheet, setSheet] = useState<Sheet>(null);

  const [reviews, setReviews] = useState<ReviewRecord[]>([]);
  const [reviewsLoading, setReviewsLoading] = useState(false);
  const [myOrders, setMyOrders] = useState<OrderRecord[]>([]);
  const [metrics, setMetrics] = useState<Metrics>({ strength: 5, sweetness: 5, cold: 5 });
  const [rating, setRating] = useState(5);
  const [reviewSending, setReviewSending] = useState(false);
  const [referral, setReferral] = useState<ReferralInfo | null>(null);
  const [referralLoading, setReferralLoading] = useState(false);
  const [showReferralLink, setShowReferralLink] = useState(false);

  const loadCatalog = async () => {
    try {
      const result = await api.catalog();
      setCatalog(result.products?.length ? result.products : libraryProducts);
    } catch {
      /* Каталог из сборки остаётся доступным без сервера. */
    }
  };

  useEffect(() => {
    void loadCatalog();
    api
      .me()
      .then((result) => setUser(result.user))
      .catch(() => setUser(null));
  }, []);

  useEffect(() => {
    if (!user) {
      setReferral(null);
      return;
    }
    setReferralLoading(true);
    api
      .referral()
      .then((result) => {
        setReferral({
          referralCode: result.referralCode,
          referralLink: result.referralLink,
          availableBonus: result.availableBonus,
          usedBonus: result.usedBonus,
          referredCount: result.referredCount,
          maxBonuses: result.maxBonuses,
          maxDiscount: result.maxDiscount,
        });
      })
      .catch(() => setReferral(null))
      .finally(() => setReferralLoading(false));
  }, [user]);

  useEffect(() => {
    const app = webApp();
    app?.ready();
    app?.expand();
  }, []);

  useEffect(() => {
    const back = webApp()?.BackButton;
    const close = () => {
      if (sheet) {
        setSheet(null);
        return;
      }
      setSelected(null);
      setScreen("catalog");
    };
    if (selected || screen !== "catalog" || sheet) back?.show();
    else back?.hide();
    back?.onClick(close);
    return () => {
      back?.offClick(close);
    };
  }, [selected, screen, sheet]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!selected) {
      setReviews([]);
      return;
    }
    let alive = true;
    setReviewsLoading(true);
    api
      .reviews(selected)
      .then((result) => {
        if (alive) setReviews(result.reviews);
      })
      .catch(() => {
        if (alive) setReviews([]);
      })
      .finally(() => {
        if (alive) setReviewsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selected]);

  useEffect(() => {
    if (!user) {
      setMyOrders([]);
      return;
    }
    api
      .myOrders()
      .then((result) => setMyOrders(result.orders))
      .catch(() => setMyOrders([]));
  }, [screen, user]);

  const products = useMemo(
    () => catalog.filter((product) => !isComingSoon(product.category)),
    [catalog],
  );
  const toggleFavorite = (id: string) =>
    setFavorites((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );

  const active = products.find((product) => product.id === selected) ?? null;
  const inCategory = products.filter(
    (product) =>
      (screen !== "favorites" || favorites.includes(product.id)) &&
      (!category || product.category === category),
  );
  const brandOptions = new Map(
    inCategory.map((product) => [normalizeSearch(product.brand), product.brand]),
  );
  const selectedBrand = brandOptions.has(brand) ? brand : "";
  const terms = normalizeSearch(query).split(" ").filter(Boolean);
  const visible = inCategory.filter(
    (product) =>
      (!selectedBrand || normalizeSearch(product.brand) === selectedBrand) &&
      matchesSearch(product, terms),
  );
  const comingSoon = isComingSoon(category);
  const purchased = active ? myOrders.some((order) => order.productId === active.id) : false;
  const activeReviews = active ? reviews.filter((review) => review.productId === active.id) : [];
  const hasActiveReview = active
    ? reviews.some((review) => review.productId === active.id && review.userId === user?.id)
    : false;

  const navigate = (next: Screen) => {
    setScreen(next);
    setSelected(null);
    setCategory("");
    setBrand("");
    setLimit(pageSize);
    setQuery("");
    window.scrollTo(0, 0);
  };
  const open = (id: string) => {
    setSelected(id);
    setMetrics({ strength: 5, sweetness: 5, cold: 5 });
    setRating(5);
    window.scrollTo(0, 0);
  };

  if (!ageConfirmed || ageDeclined) {
    return (
      <div className="age-gate" role="dialog" aria-modal="true" aria-labelledby="age-gate-title">
        <div className="age-gate-card">
          <div className="age-gate-mark">18+</div>
          <span className="eyebrow">SMOKE HUNTER</span>
          <h1 id="age-gate-title">Вам уже исполнилось 18 лет?</h1>
          {ageDeclined ? (
            <>
              <p>Доступ к приложению доступен только совершеннолетним пользователям.</p>
              <button className="age-gate-secondary" onClick={() => webApp()?.close?.()}>
                Закрыть приложение
              </button>
            </>
          ) : (
            <>
              <div className="age-gate-warning">
                <b>Внимание!</b>
                <p>
                  Согласно Федеральному закону № 15-ФЗ от 23.02.2013 «Об охране здоровья граждан
                  от воздействия окружающего табачного дыма, последствий потребления табака или
                  потребления никотинсодержащей продукции»:
                </p>
                <ul>
                  <li>
                    Запрещена продажа табачных и никотиносодержащих изделий несовершеннолетним
                    (при получении заказов необходим документ, удостоверяющий личность);
                  </li>
                  <li>Запрещена дистанционная продажа никотинсодержащей продукции;</li>
                  <li>
                    Демонстрация табачных и никотиносодержащих изделий производится только по
                    требованию покупателя.
                  </li>
                </ul>
                <p>
                  Нажимая на кнопку «Подтверждаю свой возраст», Вы подтверждаете свое
                  совершеннолетие и выражаете свое требование ознакомиться с продукцией.
                </p>
              </div>
              <p>
                Подтвердите, что вы совершеннолетний пользователь. Вся информация в приложении
                носит информационный характер и не является рекламой.
              </p>
              <div className="age-gate-actions">
                <button
                  className="primary"
                  onClick={() => setAgeConfirmed(true)}
                >
                  Подтверждаю свой возраст
                </button>
                <button className="age-gate-secondary" onClick={() => setAgeDeclined(true)}>
                  Мне нет 18
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="header">
        <a
          href="#"
          className="logo"
          onClick={(event) => {
            event.preventDefault();
            navigate("catalog");
          }}
        >
          <span className="brand-name">
            SMOKE<span>HUNTER</span>
          </span>
        </a>
        <span className="header-tag">18+</span>
        <button
          className="theme-toggle"
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          aria-label={theme === "dark" ? "Включить светлую тему" : "Включить тёмную тему"}
          title={theme === "dark" ? "Светлая тема" : "Тёмная тема"}
        >
          {theme === "dark" ? <Sun size={19} /> : <Moon size={19} />}
        </button>
        <button className="avatar" onClick={() => navigate("profile")} aria-label="Профиль">
          <UserRound size={18} />
        </button>
      </header>

      <main>
        {active ? (
          <>
            <button className="back" onClick={() => setSelected(null)}>
              <ArrowLeft size={16} /> Назад к каталогу
            </button>
            <div className="detail-top">
              <span className="eyebrow">
                {categories[active.category]} · {active.brand}
              </span>
              <button
                className={`icon-button ${favorites.includes(active.id) ? "selected" : ""}`}
                onClick={() => toggleFavorite(active.id)}
                aria-label="В избранное"
              >
                <Heart size={20} />
              </button>
            </div>
            <h1>{displayProductName(active.name)}</h1>
            <Visual product={active} />

            <section className="panel order-cta">
              <div className="section-title">
                <h2>Заказать</h2>
                <ShoppingBag size={18} />
              </div>
              <p className="muted">
                {formatPrice(active.price)
                  ? `Цена: ${formatPrice(active.price)}. Итоговую стоимость и наличие подтвердит менеджер.`
                  : "Цены в мини-аппе не указаны. Оставьте заявку — менеджер свяжется с вами, подтвердит наличие и стоимость."}
              </p>
              <button className="primary" onClick={() => setSheet({ type: "order", product: active, referral })}>
                <ShoppingBag size={18} /> Оформить заказ
              </button>
              <button className="ghost" onClick={() => setSheet({ type: "request" })}>
                <MessageSquare size={16} /> Не нашли нужную позицию?
              </button>
            </section>

            {active.metrics && (
              <div className="panel">
                <div className="section-title">
                  <h2>Характеристики</h2>
                  <SlidersHorizontal size={18} />
                </div>
                <Bars value={active.metrics} />
                {active.nicotine !== undefined && (
                  <div className="nicotine">
                    Никотин <b>{active.nicotine} мг/мл</b>
                  </div>
                )}
              </div>
            )}
            <p className="description">{displayProductDescription(active)}</p>

            <div className="section-title">
              <h2>Отзывы</h2>
              <span>{activeReviews.length}</span>
            </div>
            {reviewsLoading && <p className="muted">Загружаем отзывы…</p>}
            {activeReviews.map((review) => (
              <article className="review" key={review.id}>
                <div className="section-title">
                  <b>
                    {review.author}{" "}
                    {review.username && <span className="verified">@{review.username}</span>}
                  </b>
                  <span className="stars">{"★".repeat(review.rating)}</span>
                </div>
                <p>{review.text}</p>
                {review.metrics && <Bars value={review.metrics} />}
              </article>
            ))}

            {purchased ? (
              hasActiveReview ? (
                <p className="notice">
                  <Check size={18} /> Ваш отзыв опубликован.
                </p>
              ) : (
                <form
                  className="editor"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    if (reviewSending) return;
                    const text = String(new FormData(event.currentTarget).get("review")).trim();
                    setReviewSending(true);
                    try {
                      await api.createReview({
                        productId: active.id,
                        rating,
                        text,
                        metrics,
                      });
                      setToast("Отзыв опубликован");
                      haptic("success");
                      const refreshed = await api.reviews(active.id);
                      setReviews(refreshed.reviews);
                    } catch (err) {
                      setToast(err instanceof ApiError ? err.message : "Не удалось отправить отзыв");
                      haptic("error");
                    } finally {
                      setReviewSending(false);
                    }
                  }}
                >
                  <h2>Ваше впечатление</h2>
                  <p className="muted">Заказ подтверждён. Оцените характеристики по своим ощущениям.</p>
                  <div className="rating" role="group" aria-label="Общая оценка">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        aria-label={`${n} из 5`}
                        aria-pressed={rating === n}
                        onClick={() => setRating(n)}
                      >
                        <Star fill={n <= rating ? "currentColor" : "none"} size={28} />
                      </button>
                    ))}
                  </div>
                  <Ranges value={metrics} onChange={setMetrics} />
                  <label>
                    Отзыв
                    <textarea
                      name="review"
                      required
                      minLength={3}
                      maxLength={1000}
                      placeholder="Поделитесь впечатлениями…"
                    />
                  </label>
                  <button className="primary" disabled={reviewSending}>
                    {reviewSending ? "Отправляем…" : "Опубликовать отзыв"}
                  </button>
                </form>
              )
            ) : (
              <div className="notice">
                <ShieldCheck size={24} />
                <div>
                  <b>Отзывы только после покупки</b>
                  <p>Оставьте отзыв, когда менеджер подтвердит ваш заказ по этой позиции.</p>
                </div>
              </div>
            )}
          </>
        ) : screen === "admin" ? (
          user?.isAdmin ? (
            <AdminPanel onCatalogChange={() => void loadCatalog()} />
          ) : (
            <>
              <span className="eyebrow">УПРАВЛЕНИЕ</span>
              <h1>
                Доступ закрыт<span className="dot">.</span>
              </h1>
              <div className="notice">
                <ShieldCheck size={24} />
                <div>
                  <b>Только для администраторов</b>
                  <p>
                    Раздел доступен аккаунтам с правами администратора. Ваш Telegram ID:{" "}
                    {user?.id ?? "не определён"}.
                  </p>
                </div>
              </div>
            </>
          )
        ) : screen === "profile" ? (
          <>
            <span className="eyebrow">ЛИЧНОЕ ПРОСТРАНСТВО</span>
            <h1>
              Мой профиль<span className="dot">.</span>
            </h1>
            <div className="profile-card">
              <div className="profile-avatar">
                <UserRound size={30} />
              </div>
              <h2>{user?.name ?? "Гость"}</h2>
              <p className="muted">
                {user?.username ? `@${user.username} · ` : ""}
                {user ? `ID ${user.id}` : "Откройте мини-апп в Telegram, чтобы видеть заказы"}
              </p>
            </div>

            <button className="list-row" onClick={() => setSheet({ type: "request" })}>
              <MessageSquare size={22} />
              <span>
                <b>Не нашли позицию</b>
                <small>Отправить запрос менеджеру</small>
              </span>
              <ChevronRight size={18} />
            </button>

            {user?.isAdmin && (
              <button className="list-row" onClick={() => navigate("admin")}>
                <Settings2 size={22} />
                <span>
                  <b>Админ-панель</b>
                  <small>Заказы, заявки, карточки</small>
                </span>
                <ChevronRight size={18} />
              </button>
            )}

            {/* Реферальная система */}
            {referral && (
              <section className="panel referral-panel">
                <div className="section-title">
                  <h2>Реферальная программа</h2>
                  <Gift size={18} />
                </div>
                <p className="muted">
                  Пригласите друга — получите <b>100 ₽</b> на следующий заказ после его первой покупки.
                  Максимум <b>{referral.maxDiscount} ₽</b> за раз ({referral.maxBonuses} бонусов).
                </p>
                
                <div className="referral-stats">
                  <div className="referral-stat">
                    <span className="referral-stat-value">{referral.referredCount}</span>
                    <span className="referral-stat-label">Приглашено</span>
                  </div>
                  <div className="referral-stat">
                    <span className="referral-stat-value">{referral.availableBonus} ₽</span>
                    <span className="referral-stat-label">Доступно</span>
                  </div>
                  <div className="referral-stat">
                    <span className="referral-stat-value">{referral.usedBonus} ₽</span>
                    <span className="referral-stat-label">Использовано</span>
                  </div>
                </div>

                {referral.referralLink && (
                  <div className="referral-link">
                    <input
                      type="text"
                      readOnly
                      value={referral.referralLink}
                      className={showReferralLink ? "visible" : ""}
                    />
                    <div className="referral-link-actions">
                      <button
                        className="primary"
                        onClick={() => {
                          setShowReferralLink(true);
                          if (!referral.referralLink) return;
                          navigator.clipboard.writeText(referral.referralLink).then(() => {
                            setToast("Ссылка скопирована");
                            setTimeout(() => setShowReferralLink(false), 2000);
                          });
                        }}
                      >
                        <Copy size={16} /> {showReferralLink ? "Скопировано!" : "Копировать ссылку"}
                      </button>
                      <button
                        className="ghost"
                        onClick={() => setShowReferralLink(!showReferralLink)}
                      >
                        <ExternalLink size={16} /> Открыть
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}

            <div className="section-title">
              <h2>Мои заказы</h2>
              <span>{myOrders.length.toString().padStart(2, "0")}</span>
            </div>
            {myOrders.length ? (
              myOrders.map((order) => (
                <article className="list-row static" key={order.id}>
                  <Clock size={20} />
                  <span>
                    <b>{order.productName}</b>
                    <small>
                      Заказ № {order.number ?? order.id} · {order.quantity} шт. · {order.createdAtLabel}
                    </small>
                  </span>
                  <StatusPill status={order.status} />
                </article>
              ))
            ) : (
              <p className="notice">
                <ShoppingBag size={22} />
                <div>
                  <b>Заказов пока нет</b>
                  <p>Выберите позицию в каталоге и оформите заказ.</p>
                </div>
              </p>
            )}
          </>
        ) : (
          <>
            <section className="intro">
              <span className="eyebrow">SMOKE HUNTER / КОЛЛЕКЦИЯ</span>
              <h1>{screen === "favorites" ? "Избранное" : "Каталог"}</h1>
              <p>
                {screen === "favorites"
                  ? "Сохранённые карточки"
                  : "Характеристики и отзывы владельцев"}
              </p>
            </section>

            <div className="request-banner">
              <Sparkles size={20} />
              <div>
                <b>Цены и наличие — по запросу</b>
                <p>Оставьте заявку, менеджер свяжется с вами и подтвердит заказ.</p>
              </div>
            </div>

            <div className="channel-banner">
              <div className="channel-banner-icon">📣</div>
              <div>
                <b>Подпишитесь на наш Telegram-канал</b>
                <p>Новости, обновления ассортимента и новинки — чтобы ничего не пропустить.</p>
              </div>
              <a
                className="channel-banner-link"
                href="https://t.me/smokehunter77"
                target="_blank"
                rel="noreferrer"
                aria-label="Открыть Telegram-канал SMOKE HUNTER"
              >
                <ExternalLink size={17} />
              </a>
            </div>

            <div className="search">
              <Search size={18} />
              <input
                aria-label="Поиск по названию, модели или бренду"
                placeholder="Название, модель или бренд"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setLimit(pageSize);
                }}
              />
              {query && (
                <button
                  aria-label="Очистить поиск"
                  onClick={() => {
                    setQuery("");
                    setLimit(pageSize);
                  }}
                >
                  <X size={16} />
                </button>
              )}
            </div>

            <div className="filters" role="group" aria-label="Категории">
              {(["", ...categoryIds] as const).map((c) => (
                <button
                  key={c}
                  className={category === c ? "active" : ""}
                  aria-pressed={category === c}
                  onClick={() => {
                    if (category === c) return;
                    setCategory(c);
                    setBrand("");
                    setLimit(pageSize);
                  }}
                >
                  {c ? categories[c] : "Все"}
                </button>
              ))}
            </div>

            {comingSoon ? (
              <section className="panel coming-soon" aria-label="Раздел скоро появится">
                <h2>Скоро</h2>
                <p>Раздел «{categories[category as Category]}» готовится к открытию.</p>
                <button className="primary" onClick={() => setSheet({ type: "request" })}>
                  <MessageSquare size={18} /> Оставить заявку
                </button>
              </section>
            ) : (
              <>
                <label className="brand-filter">
                  Бренд
                  <select
                    value={selectedBrand}
                    onChange={(event) => {
                      setBrand(event.target.value);
                      setLimit(pageSize);
                    }}
                  >
                    <option value="">Все бренды</option>
                    {[...brandOptions]
                      .sort((a, b) => a[1].localeCompare(b[1], "ru"))
                      .map(([id, name]) => (
                        <option key={id} value={id}>
                          {displayProductName(name)}
                        </option>
                      ))}
                  </select>
                </label>

                <div className="section-title">
                  <h2>{screen === "favorites" ? "Сохранённые карточки" : "Карточки"}</h2>
                  <span aria-live="polite">Найдено {visible.length}</span>
                </div>

                <section className="product-grid">
                  {visible.slice(0, limit).map((product) => (
                    <article className="product-card" key={product.id}>
                      <div className="card-top">
                        <span>
                          {categories[product.category]} · {product.brand}
                        </span>
                        <button
                          className={`icon-button ${favorites.includes(product.id) ? "selected" : ""}`}
                          onClick={() => toggleFavorite(product.id)}
                          aria-label={`${favorites.includes(product.id) ? "Удалить" : "Добавить"} ${product.name} ${favorites.includes(product.id) ? "из избранного" : "в избранное"}`}
                        >
                          <Heart
                            size={17}
                            fill={favorites.includes(product.id) ? "currentColor" : "none"}
                          />
                        </button>
                      </div>
                      <button
                        className="product-open"
                        onClick={() => open(product.id)}
                        aria-label={`Открыть ${product.name}`}
                      >
                        <Visual product={product} />
                        <h2>{displayProductName(product.name)}</h2>
                      </button>
                      {formatPrice(product.price) && (
                        <div className="price-tag">
                          <b>{formatPrice(product.price)}</b>
                        </div>
                      )}
                      {product.metrics && <Bars value={product.metrics} />}
                      {product.nicotine !== undefined && product.nicotine > 0 && (
                        <div className="nicotine">
                          <span>Никотин</span>
                          <b>{product.nicotine} мг/мл</b>
                        </div>
                      )}
                      <button
                        className="card-order"
                        onClick={() => setSheet({ type: "order", product, referral })}
                      >
                        <ShoppingBag size={15} /> Заказать
                      </button>
                    </article>
                  ))}
                </section>

                {limit < visible.length && (
                  <button
                    className="load-more"
                    onClick={() => setLimit((current) => current + pageSize)}
                  >
                    Показать ещё
                  </button>
                )}

                {!visible.length && (
                  <div className="empty">
                    <Search size={28} />
                    <h2>Пока ничего нет</h2>
                    <p>
                      {query || category || brand
                        ? "Измените запрос или сбросьте фильтры."
                        : "Сохранённые карточки появятся здесь."}
                    </p>
                    {(query || category || brand) && (
                      <button
                        className="load-more"
                        onClick={() => {
                          setQuery("");
                          setCategory("");
                          setBrand("");
                          setLimit(pageSize);
                        }}
                      >
                        Сбросить фильтры
                      </button>
                    )}
                  </div>
                )}

                <div className="not-found">
                  <div>
                    <b>Не нашли нужную позицию?</b>
                    <p className="muted">Опишите запрос — менеджер подберёт наличие.</p>
                  </div>
                  <button className="primary" onClick={() => setSheet({ type: "request" })}>
                    <Send size={16} /> Отправить запрос
                  </button>
                </div>
              </>
            )}

            <p className="footnote">
              18+ · Информационный каталог
              <br />
              Цены и наличие подтверждает менеджер
            </p>
          </>
        )}
      </main>

      <nav className="bottom-nav" aria-label="Основная навигация">
        {(
          [
            { id: "catalog", label: "Каталог", icon: LayoutGrid },
            { id: "favorites", label: "Избранное", icon: Heart },
            { id: "profile", label: "Профиль", icon: UserRound },
            ...(user?.isAdmin
              ? [{ id: "admin", label: "Управление", icon: Settings2 }]
              : []),
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            className={screen === item.id ? "active" : ""}
            onClick={() => navigate(item.id as Screen)}
            aria-current={screen === item.id ? "page" : undefined}
          >
            <item.icon size={21} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      {sheet?.type === "order" && (
        <OrderSheet product={sheet.product} onClose={() => setSheet(null)} referral={sheet.referral ?? referral} />
      )}
      {sheet?.type === "request" && <RequestSheet onClose={() => setSheet(null)} />}

      {toast && (
        <div className="toast" role="status">
          <Check size={18} />
          {toast}
        </div>
      )}

      {!inTelegram() && (
        <div className="browser-hint">
          <AlertCircle size={16} /> Откройте мини-апп через бота @smokehunter77_bot — так
          оформление заказа работает корректно.
        </div>
      )}
    </div>
  );
}
