// Настройка бота под мини-апп: кнопка меню, удаление webhook, команды.
// Запуск: node scripts/setup-bot.mjs
import { config, assertConfig } from "../server/config.mjs";
import { callTelegram } from "../server/telegram.mjs";

async function main() {
  assertConfig();
  if (!config.botToken) {
    console.error("BOT_TOKEN не задан в .env — заполните .env по образцу .env.example");
    process.exit(1);
  }
  if (!config.publicUrl) {
    console.error("PUBLIC_URL не задан в .env (например https://smokehunter.duckdns.org)");
    process.exit(1);
  }

  const me = await callTelegram("getMe");
  console.log(`Бот: @${me.username} (${me.first_name})`);

  await callTelegram("deleteWebhook", { drop_pending_updates: false });
  console.log("Webhook удалён (бот работает через Bot API с сервера)");

  await callTelegram("setChatMenuButton", {
    menu_button: { type: "web_app", text: "Открыть каталог", web_app: { url: config.publicUrl } },
  });
  console.log(`Кнопка меню → ${config.publicUrl}`);

  await callTelegram("setMyCommands", {
    commands: [
      { command: "start", description: "Открыть каталог SMOKE HUNTER" },
      { command: "catalog", description: "Каталог и наличие" },
      { command: "request", description: "Не нашли позицию — оставить заявку" },
    ],
  });
  console.log("Команды бота обновлены");

  await callTelegram("setChatDescription", {
    chat_id: me.id,
    description:
      "SMOKE HUNTER — каталог и заказы. Цены и наличие уточнит менеджер после заявки. 18+",
  }).catch(() => console.log("Описание бота изменить не удалось (не критично)"));

  console.log("Готово. Откройте бота в Telegram и нажмите кнопку меню.");
}

main().catch((error) => {
  console.error(`Ошибка: ${error.message}`);
  process.exit(1);
});