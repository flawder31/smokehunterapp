// Long-polling Telegram bot: /start sends a welcome card with Mini App button.
// Run with: pnpm bot
import { config } from "../server/config.mjs";
import { callTelegram, sendMessage } from "../server/telegram.mjs";
import fs from "node:fs/promises";
import path from "node:path";

const POLL_TIMEOUT = 50;
let stopping = false;

function replyKeyboard() {
  return {
    keyboard: [
      [{ text: "🔵 ОТКРЫТЬ КАТАЛОГ", web_app: { url: config.publicUrl } }],
    ],
    resize_keyboard: true,
    is_persistent: true,
    one_time_keyboard: false,
  };
}

function inlineKeyboard() {
  return {
    inline_keyboard: [
      [{ text: "🔵 ОТКРЫТЬ КАТАЛОГ", web_app: { url: config.publicUrl } }],
    ],
  };
}

async function sendWelcomeAnimation(chatId, caption) {
  const file = path.join(config.root, "public", "welcome.gif");
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("caption", caption);
  form.append("parse_mode", "HTML");
  form.append("animation", new Blob([await fs.readFile(file)], { type: "image/gif" }), "welcome.gif");
  const response = await fetch(`https://api.telegram.org/bot${config.botToken}/sendAnimation`, {
    method: "POST",
    body: form,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(data.description ?? `Telegram sendAnimation failed: ${response.status}`);
}

async function welcome(chatId, firstName = "") {
  const name = firstName ? `, ${String(firstName).replace(/[<>]/g, "")}` : "";
  const caption =
    `🚬 <b>SMOKE HUNTER</b>${name}!\n\n` +
      "Каталог электронных сигарет и картриджей в одном месте.\n" +
      "Выберите нужную позицию в приложении и отправьте заявку менеджеру.\n\n" +
      "<i>Цены и наличие подтверждает менеджер. Только 18+.</i>\n\n" +
      "<i>Вся информация в приложении носит информационный характер и не является рекламой. " +
      "Мы не реализуем никотиносодержащую продукцию и устройства для её потребления дистанционно.</i>";
  try {
    await sendWelcomeAnimation(chatId, caption);
    // Отдельное сообщение гарантирует отображение ссылки и постоянной клавиатуры.
    await sendMessage(
      chatId,
      "📣 <b>Подпишитесь на наш Telegram-канал</b>\n" +
        "<a href=\"https://t.me/smokehunter77\">Новости, новинки и обновления ассортимента</a>\n\n" +
        "Откройте приложение кнопкой прямо в сообщении:",
      {
        reply_markup: inlineKeyboard(),
      },
    );
    return sendMessage(chatId, "Или используйте постоянную кнопку внизу:", {
      reply_markup: replyKeyboard(),
    });
  } catch (error) {
    console.error(`[bot] GIF не отправлен: ${error.message}`);
    await sendMessage(
      chatId,
      `${caption}\n\n📣 <b>Подпишитесь на наш Telegram-канал</b>\n` +
        `<a href="https://t.me/smokehunter77">Новости, новинки и обновления ассортимента</a>`,
      { reply_markup: inlineKeyboard() },
    );
    return sendMessage(chatId, "Или используйте постоянную кнопку внизу:", {
      reply_markup: replyKeyboard(),
    });
  }
}

async function handleUpdate(update) {
  if (update.message) {
    const text = String(update.message.text ?? "");
    if (/^\/(start|catalog)(?:@\w+)?(?:\s|$)/i.test(text)) {
      await welcome(update.message.chat.id, update.message.from?.first_name);
    }
    return;
  }
}

async function main() {
  if (!config.botToken) throw new Error("BOT_TOKEN не задан в .env");
  if (!config.publicUrl) throw new Error("PUBLIC_URL не задан в .env");
  const me = await callTelegram("getMe");
  await callTelegram("deleteWebhook", { drop_pending_updates: false });
  await callTelegram("setChatMenuButton", {
    menu_button: { type: "web_app", text: "Открыть каталог", web_app: { url: config.publicUrl } },
  });
  console.log(`[bot] @${me.username} запущен; Mini App: ${config.publicUrl}`);

  let offset = 0;
  while (!stopping) {
    try {
      const updates = await callTelegram("getUpdates", {
        offset,
        timeout: POLL_TIMEOUT,
        allowed_updates: ["message", "callback_query"],
      });
      for (const update of updates) {
        offset = update.update_id + 1;
        try { await handleUpdate(update); }
        catch (error) { console.error(`[bot] update ${update.update_id}: ${error.message}`); }
      }
    } catch (error) {
      console.error(`[bot] polling: ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

process.once("SIGTERM", () => { stopping = true; });
process.once("SIGINT", () => { stopping = true; });
main().catch((error) => { console.error(`[bot] ${error.message}`); process.exit(1); });
