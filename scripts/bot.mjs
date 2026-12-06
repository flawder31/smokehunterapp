// Long-polling Telegram bot: /start sends a welcome card with Mini App button.
// Run with: pnpm bot
import { config } from "../server/config.mjs";
import { callTelegram, sendMessage } from "../server/telegram.mjs";

const POLL_TIMEOUT = 50;
let stopping = false;

function keyboard() {
  return {
    inline_keyboard: [
      [{ text: "🛍 Открыть каталог", web_app: { url: config.publicUrl } }],
      [{ text: "🔎 Не нашли позицию", callback_data: "request" }],
    ],
  };
}

async function welcome(chatId, firstName = "") {
  const name = firstName ? `, ${String(firstName).replace(/[<>]/g, "")}` : "";
  return sendMessage(
    chatId,
    `🚬 <b>SMOKE HUNTER</b>${name}!\n\n` +
      "Каталог электронных сигарет и картриджей в одном месте.\n" +
      "Выберите нужную позицию в приложении и отправьте заявку менеджеру.\n\n" +
      "<i>Цены и наличие подтверждает менеджер. Только 18+.</i>",
    { reply_markup: keyboard() },
  );
}

async function handleUpdate(update) {
  if (update.message) {
    const text = String(update.message.text ?? "");
    if (/^\/(start|catalog)(?:@\w+)?(?:\s|$)/i.test(text)) {
      await welcome(update.message.chat.id, update.message.from?.first_name);
    }
    return;
  }
  if (update.callback_query?.data === "request") {
    await callTelegram("answerCallbackQuery", {
      callback_query_id: update.callback_query.id,
      text: "Откройте каталог и нажмите «Отправить запрос».",
      show_alert: false,
    });
    if (update.callback_query.message) {
      await welcome(
        update.callback_query.message.chat.id,
        update.callback_query.from?.first_name,
      );
    }
  }
}

async function main() {
  if (!config.botToken) throw new Error("BOT_TOKEN не задан в .env");
  if (!config.publicUrl) throw new Error("PUBLIC_URL не задан в .env");
  const me = await callTelegram("getMe");
  await callTelegram("deleteWebhook", { drop_pending_updates: false });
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
