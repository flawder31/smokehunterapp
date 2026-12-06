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
  Droplet,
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
  UserRound,
  X,
} from "lucide-react";
import {
  categories,
  categoryIds,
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
  type ApiUser,
  type OrderRecord,
  type ReviewRecord,
} from "./api";
import { haptic, inTelegram, webApp } from "./telegram";

type Screen = "catalog" | "favorites" | "profile" | "admin";
type Sheet = { type: "order"; product: Product } | { type: "request" } | null;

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

function formatPrice(price?: number | null) {
  if (price === undefined || price === null) return null;
  return `${price.toLocaleString("ru-RU")} ₽`;
}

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
            <