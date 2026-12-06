# Деплой SMOKE HUNTER на VPS (бесплатный домен + HTTPS)

Этот гайд доводит проект до состояния «работает и продаёт»: мини-апп открывается из бота,
заказ с любой карточки приходит администраторам в Telegram, заявки «не нашли позицию» тоже
приходят в бот, отзывы и карточки сохраняются на сервере.

Проверено на: Ubuntu 22.04 / 24.04, Node.js 22 LTS, Nginx, Certbot.

---

## 0. Что уже работает из коробки

| Что | Где |
| --- | --- |
| Каталог 797 позиций, поиск, фильтры, избранное | `src/App.tsx`, `src/catalog.ts` |
| Заказ по каждой карточке | кнопка «Заказать» в карточке и в деталях |
| Уведомление админам в Telegram | `server/telegram.mjs` |
| Заявка «не нашли позицию» | кнопка в каталоге, профиле и в разделе «Скоро» |
| Приветственная карточка бота | `scripts/bot.mjs`, команда `/start` |
| Админ-панель (заказы, заявки, создание карточек) | только для `ADMIN_IDS` |
| Отзывы только после заказа | `POST /api/reviews` |
| Цены не показываются | баннер «Цены и наличие — по запросу» |
| Жевательный табак и жидкости | плашка «Скоро», карточек нет |

Цены в мини-аппе не хранятся вообще — менеджер называет стоимость после заявки.

### Бот с кнопкой открытия приложения

Для ответа на `/start` используется отдельный long-polling сервис. После обновления проекта:

```bash
sudo cp deploy/smokehunter-bot.service /etc/systemd/system/smokehunter-bot.service
sudo systemctl daemon-reload
sudo systemctl enable --now smokehunter-bot
sudo systemctl status smokehunter-bot --no-pager
```

В `.env` должны быть заполнены `BOT_TOKEN` (новый токен из BotFather) и
`PUBLIC_URL=https://smokehunter.gleeze.com`. Логи: `sudo journalctl -u smokehunter-bot -f`.

---

## 1. Бесплатный домен

Telegram открывает мини-апп только по HTTPS, поэтому домен нужен.

### Вариант A. DuckDNS (рекомендую)

1. Откройте <https://www.duckdns.org> и войдите через GitHub/Google.
2. В поле `subdomain` впишите, например, `smokehunter` → кнопка **add domain**.
3. В строке `current ip` уже будет IP вашего VPS (если нет — впишите вручную).
4. Скопируйте `token` — он понадобится для автообновления IP.

Получится адрес `https://smokehunter.gleeze.com`.

Автообновление IP (если VPS меняет адрес):

```bash
echo "*/5 * * * * curl -s 'https://www.duckdns.org/update?domains=smokehunter&token=ВАШ_TOKEN&ip='" | crontab -
```

### Вариант B. sslip.io (без регистрации)

Адрес вида `smokehunter.123.45.67.89.sslip.io` работает сразу, ничего настраивать не нужно.
Минус — длинный адрес и лимиты Let's Encrypt. Годится, чтобы проверить, что всё работает.

---

## 2. Подготовка VPS

```bash
sudo apt update
sudo apt install -y curl git nginx certbot python3-certbot-nginx
```

Node.js 22 LTS:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v   # должно быть v22.x
```

pnpm:

```bash
sudo npm i -g pnpm
pnpm -v
```

Пользователь для сервиса:

```bash
sudo adduser --system --group --home /opt/smokehunter smokehunter
```

---

## 3. Код на сервер

Залейте папку проекта в `/opt/smokehunter` (git clone, scp или rsync):

```bash
sudo mkdir -p /opt/smokehunter
sudo chown smokehunter:smokehunter /opt/smokehunter
# внутри /opt/smokehunter
sudo -u smokehunter pnpm install --frozen-lockfile
sudo -u smokehunter pnpm build
```

После сборки появится `dist/` — его раздаёт Node-сервер, Nginx нужен только для HTTPS.

---

## 4. Файл `.env`

```bash
sudo -u smokehunter cp .env.example .env
sudo -u smokehunter nano .env
```

Минимальный набор:

```ini
BOT_TOKEN=токен_от_BotFather
PUBLIC_URL=https://smokehunter.gleeze.com
ADMIN_IDS=929215143,8304308921
PORT=3000
DATA_DIR=data
TRUST_PROXY=1
```

- `ADMIN_IDS` — Telegram ID тех, кому приходят заказы. Сейчас: `929215143` (flawderr) и
  `8304308921` (@jasonluddd).
- `PUBLIC_URL` — ровно тот адрес, что ввёл в BotFather, без слэша в конце.
- `TRUST_PROXY=1` — обязательно, если запросы идут через Nginx.

Файл `.env` не коммитится (он в `.gitignore`).

---

## 5. systemd-сервис

```bash
sudo cp deploy/smokehunter.service /etc/systemd/system/smokehunter.service
sudo systemctl daemon-reload
sudo systemctl enable --now smokehunter
sudo systemctl status smokehunter --no-pager
```

Логи:

```bash
journalctl -u smokehunter -f
# или
tail -f /var/log/smokehunter.log
```

Проверка без домена:

```bash
curl -s http://127.0.0.1:3000/api/health
# {"ok":true,"status":"up",...}
```

---

## 6. Nginx + бесплатный SSL

```bash
sudo cp deploy/nginx.conf.example /etc/nginx/sites-available/smokehunter
sudo nano /etc/nginx/sites-available/smokehunter   # заменить домен
sudo ln -s /etc/nginx/sites-available/smokehunter /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

Сертификат Let's Encrypt (бесплатно, автопродление):

```bash
sudo certbot --nginx -d smokehunter.gleeze.com --agree-tos -m ваш@email --redirect
sudo systemctl reload nginx
```

Проверка: `https://smokehunter.gleeze.com/api/health` должен вернуть JSON.

---

## 7. Подключение бота

### 7.1. Кнопка меню (главный способ)

```bash
cd /opt/smokehunter
sudo -u smokehunter pnpm setup-bot
```

Скрипт удалит webhook, поставит кнопку меню на `PUBLIC_URL` и добавит команды
`/start`, `/catalog`, `/request`.

Можно и вручную через @BotFather:

1. `/mybots` → `@smokehunter77_bot` → **Bot Settings** → **Menu Button**.
2. Выберите **Edit menu button URL** → `https://smokehunter.gleeze.com`.
3. В **Description** и **About** укажите, что цены и наличие подтверждает менеджер.

### 7.2. Мини-апп в BotFather (по желанию)

Чтобы в профиле бота появилась кнопка **Open App**:

1. @BotFather → `/newapp`.
2. Выберите `@smokehunter77_bot`.
3. Title: `SMOKE HUNTER`, Short name: `smokehunter`.
4. Description: «Каталог и заказы. Цены и наличие подтвердит менеджер. 18+».
5. Photo — логотип.
6. Web App URL: `https://smokehunter.gleeze.com`.

После смены домена повторите 7.1 и обновите URL в 7.2.

### 7.3. Важно: админы должны запустить бота

Telegram не даёт боту писать первым. Каждый администратор из `ADMIN_IDS` должен один раз
нажать **Start** в `@smokehunter77_bot`. Иначе заказ сохранится, но сообщение не уйдёт
(в логе будет `bot can't initiate conversation with a user`).

---

## 8. Как «перекидываются» заказы и заявки

Схема:

```
Пользователь → кнопка «Заказать» → POST /api/orders
   → сервер проверяет подпись Telegram initData (HMAC-SHA256)
   → сохраняет заказ в data/db.json
   → sendMessage каждому ID из ADMIN_IDS (очередь с повторами при 429)
   → админам приходит плашка «🛒 НОВЫЙ ЗАКАЗ»
```

Заявка «не нашли позицию» работает так же: `POST /api/requests` → плашка «📝 НОВАЯ ЗАЯВКА».

**Как настроить получателей:**

1. Узнать Telegram ID менеджера: пусть напишет `@userinfobot`, либо возьмите ID из карточки
   заказа (поле `Telegram ID`).
2. Вписать ID в `ADMIN_IDS` через запятую.
3. `sudo systemctl restart smokehunter`.
4. Попросить менеджера нажать **Start** у бота.

**Как проверить доставку:**

```bash
# тестовое сообщение от имени сервера
node -e "import('./server/telegram.mjs').then(m=>m.notifyAdmins('Проверка связи SMOKE HUNTER'))"
journalctl -u smokehunter -n 50 --no-pager
```

**Что приходит админам:** номер заказа, позиция, количество, имя и @username клиента,
Telegram ID, контакт, комментарий, время (МСК), кнопка «Открыть мини-апп».

---

## 9. Приёмка после деплоя

```bash
TEST_URL=https://smokehunter.gleeze.com pnpm smoke
```

Ожидаемый вывод — `ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ`. Тест создаёт тестовый заказ/заявку/отзыв
(админам уйдёт уведомление — это нормально), проверяет права и статику.

Ручная проверка:

1. Открыть бота → кнопка меню → каталог грузится.
2. Любая карточка → «Заказать» → 1 шт. → «Отправить заказ».
3. Админам пришла плашка с username и позицией.
4. «Не нашли нужную позицию?» → заявка пришла админам.
5. Профиль → «Мои заказы» → заказ виден.
6. У админа появился раздел «Управление» → статусы меняются.

---

## 10. Обслуживание

Обновление кода:

```bash
cd /opt/smokehunter
sudo -u smokehunter git pull
sudo -u smokehunter pnpm install --frozen-lockfile
sudo -u smokehunter pnpm build
sudo systemctl restart smokehunter
```

Бэкап заказов (cron, каждый день в 3:00):

```bash
echo '0 3 * * * tar czf /root/smokehunter-$(date +\%F).tgz -C /opt/smokehunter data' | sudo crontab -
```

Посмотреть заказы без панели:

```bash
cat /opt/smokehunter/data/db.json | jq '.orders | length'
```

Смена домена: обновите `PUBLIC_URL` в `.env`, перезапустите сервис, повторите `pnpm setup-bot`
и шаг 7.2, затем `certbot --nginx -d новый-домен`.

---

## 11. Частые проблемы

| Симптом | Причина и решение |
| --- | --- |
| `401 initData отсутствует` | мини-апп открыт не из бота. Открывайте только через кнопку меню |
| `401 подпись initData недействительна` | `BOT_TOKEN` в `.env` не совпадает с токеном бота |
| `403 Недостаточно прав` | ID не в `ADMIN_IDS`, либо не перезапущен сервис |
| Заказ есть, сообщения нет | админ не нажал Start у бота / неверный `ADMIN_IDS` |
| `429 Слишком много запросов` | сработал лимит (5 заказов / 10 минут). Лимиты в `.env` |
| Мини-апп не открывается | `PUBLIC_URL` без `https`, домен не резолвится, сертификат не выпущен |
| `404 Файл не найден. Соберите проект` | не выполнен `pnpm build` |
| Порт занят | `ss -lntp | grep 3000`, смените `PORT` и в Nginx |

---

## 12. Безопасность

- Токен бота — это полный доступ к боту. Если он попал в чат/скриншот, отзовите его:
  @BotFather → `/mybots` → бот → **API Token** → **Revoke current token**, затем обновите
  `BOT_TOKEN` в `.env` и перезапустите сервис.
- `.env` не должен попадать в git (уже в `.gitignore`).
- Сервер слушает `0.0.0.0:3000`; закрывайте порт 3000 в firewall, чтобы ходить только через
  Nginx: `sudo ufw allow 22,80,443/tcp && sudo ufw enable`.
- Все запросы от клиента проверяются по подписи Telegram, клиентские `user_id` не доверяются.
- Отзыв принимается только при наличии заказа этого пользователя на эту позицию.
