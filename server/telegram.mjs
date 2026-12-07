// Отправка сообщений в Telegram через Bot API.
// Очередь с повторами: заказы не теряются при 429/сетевых сбоях.
import { config } from "./config.mjs";

const API_BASE = "https://api.telegram.org";
const queue = [];
let draining = false;

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function callTelegram(method, payload, { attempts = 3 } = {}) {
  if (!config.botToken) throw new Error("BOT_TOKEN не задан");
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(`${API_BASE}/bot${config.botToken}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.ok) return data.result;
      lastError = new Error(
        `Telegram ${method} failed: ${response.status} ${data.description ?? ""}`.trim(),
      );
      // 429 — ждём retry_after, 5xx — небольшой backoff.
      const retryAfter = Number(data?.parameters?.retry_after);
      if (response.status === 429 && Number.isFinite(retryAfter)) {
        await sleep(Math.min(retryAfter, 30) * 1000);
        continue;
      }
      if (response.status >= 500 || response.status === 429) {
        await sleep(500 * attempt);
        continue;
      }
      break;
    } catch (error) {
      lastError = error;
      await sleep(500 * attempt);
    }
  }
  throw lastError ?? new Error(`Telegram ${method} failed`);
}

export function enqueueTelegram(task) {
  queue.push(task);
  void drain();
}

async function drain() {
  if (draining) return;
  draining = true;
  while (queue.length) {
    const task = queue.shift();
    try {
      await task();
    } catch (error) {
      console.error(`[telegram] ${error.message}`);
    }
  }
  draining = false;
}

export function sendMessage(chatId, text, extra = {}) {
  return callTelegram("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...extra,
  });
}

export function notifyAdmins(text, extra = {}) {
  if (!config.botToken) return Promise.resolve([]);
  return Promise.allSettled(
    config.adminIds.map((chatId) => sendMessage(chatId, text, extra)),
  );
}

function webAppKeyboard() {
  if (!config.publicUrl) return undefined;
  return {
    inline_keyboard: [
      [{ text: "🛍 Открыть мини-апп", web_app: { url: config.publicUrl } }],
    ],
  };
}

function footer(order) {
  const lines = [`<i>Заказ ${escapeHtml(order.id)} · ${escapeHtml(order.createdAtLabel)}</i>`];
  return lines.join("\n");
}

export function formatOrderCard(order) {
  const position = `${escapeHtml(order.productName)}`;
  const username = order.username ? `@${escapeHtml(order.username)}` : "без username";
  const rows = [
    `🛒 <b>НОВЫЙ ЗАКАЗ</b>  <code>${escapeHtml(order.id)}</code>`,
    "<blockquote>",
    `Позиция: <b>${position}</b>`,
    `Количество: <b>${order.quantity}</b> шт.`,
    `Клиент: <b>${escapeHtml(order.userName || "—")}</b> (${username})`,
    `Telegram ID: <code>${escapeHtml(order.userId)}</code>`,
  ];
  if (order.contact) rows.push(`Контакт: ${escapeHtml(order.contact)}`);
  if (order.comment) rows.push(`Комментарий: ${escapeHtml(order.comment)}`);
  if (order.referralDiscount > 0) rows.push(`🎁 Реферальная скидка: <b>${order.referralDiscount} ₽</b> (код: ${escapeHtml(order.referralCode || "—")})`);
  rows.push("</blockquote>");
  rows.push(footer(order));
  return rows.join("\n");
}

export function formatRequestCard(request) {
  const username = request.username ? `@${escapeHtml(request.username)}` : "без username";
  const rows = [
    `📝 <b>НОВАЯ ЗАЯВКА</b>  <code>${escapeHtml(request.id)}</code>`,
    "<blockquote>",
    `Ищет: <b>${escapeHtml(request.message)}</b>`,
    `Клиент: <b>${escapeHtml(request.userName || "—")}</b> (${username})`,
    `Telegram ID: <code>${escapeHtml(request.userId)}</code>`,
  ];
  if (request.contact) rows.push(`Контакт: ${escapeHtml(request.contact)}`);
  rows.push("</blockquote>");
  rows.push(`<i>Заявка ${escapeHtml(request.id)} · ${escapeHtml(request.createdAtLabel)}</i>`);
  return rows.join("\n");
}

export function orderKeyboard() {
  return webAppKeyboard();
}

export function requestKeyboard() {
  return webAppKeyboard();
}