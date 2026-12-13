# Claude Watcher

Локальний сервіс, який у реальному часі показує всі сесії Claude Code на твоєму комп'ютері: що робить кожен агент і субагент, якими моделями й з яким effort. Веб-панель і Telegram-бот дають дозволяти дії, відповідати на запитання Claude й писати йому нові повідомлення.

Працює на звичайній підписці Claude: сервіс лише читає локальні файли Claude Code й не звертається до API Anthropic, тож кредитів не витрачає.

> Хочеш, щоб усе встановив ШІ-агент? Дай йому файл [INSTALL_AI.md](INSTALL_AI.md).

## Можливості

- **Веб-панель (2D):** сесії за станом («Чекає дозволу», «Ставить запитання», «Чекає на тебе», «Працює», «Нещодавні»), що зараз робить кожен агент і субагент, частка моделей у сесії, журнал дій із повною командою й результатом, відповіді, дозволи, запитання, ліміти плану (5 год і тиждень). Працює й на телефоні.
- **3D-вигляд:** сесії як планети в скупченнях за станом, субагенти як супутники, камера сама кадрує сцену, тур по активних сесіях.
- **Telegram-бот:** пише, коли Claude просить дозвіл, ставить запитання або завершив роботу. Дозволяти й обирати відповідь можна кнопками, а новий запит — reply'єм на повідомлення.
- **Перемикач `ENABLE`:** `ENABLE=web`, `ENABLE=telegram` або `ENABLE=web,telegram`.
- **Docker** для Linux і systemd-сервіс для запуску без Docker. Перевірено на Arch Linux.

## Швидкий старт

### Напряму (Linux, macOS, Windows; потрібен Node.js ≥ 20)

```bash
git clone https://github.com/Lordenko/claude-watcher.git ~/claude-watcher
cd ~/claude-watcher
cp .env.example .env        # відредагуй ENABLE і, для бота, TELEGRAM_*
npm ci
npm run build
npm run hooks:install       # хуки й статус-рядок у ~/.claude/settings.json (з резервною копією)
npm start                   # читає .env сам
```

Панель: http://127.0.0.1:4317 · 3D: http://127.0.0.1:4317/3d

### Docker (Linux)

```bash
git clone https://github.com/Lordenko/claude-watcher.git ~/claude-watcher
cd ~/claude-watcher
cp .env.example .env        # ENABLE, TELEGRAM_*, а також UID і GID з `id -u` / `id -g`
docker compose up -d --build
docker compose run --rm watcher node dist/src/cli/setup.js install --runtime sh
```

Контейнер працює в мережі й PID-просторі хоста (`network_mode: host`, `pid: host`): хуки на хості звертаються до `127.0.0.1:4317`, а сервер має бачити процеси Claude Code, щоб відрізняти живі сесії від закритих. Docker Desktop на macOS і Windows так не вміє, тому там запускай напряму. Хуки з Docker використовують клієнт `hook.sh` на `curl`, тож Node на хості не потрібен.

### Arch Linux

```bash
sudo pacman -S --needed nodejs npm git curl                         # напряму
sudo pacman -S --needed docker docker-compose docker-buildx git     # або Docker
sudo systemctl enable --now docker && sudo usermod -aG docker "$USER"
```

Постійний запуск без Docker через systemd (для користувача):

```bash
mkdir -p ~/.config/systemd/user
cp deploy/claude-watcher.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now claude-watcher
journalctl --user -u claude-watcher -f       # журнал
```

Сервіс очікує проєкт у `~/claude-watcher` і налаштування в `~/claude-watcher/.env`.

## Telegram-бот

1. Напиши [@BotFather](https://t.me/BotFather) `/newbot` і скопіюй токен у `TELEGRAM_BOT_TOKEN`.
2. Увімкни бота: `ENABLE=web,telegram` (або лише `telegram`) і запусти сервіс.
3. Напиши боту `/start`: він відповість твоїм Telegram ID. Запиши його в `TELEGRAM_ALLOWED_IDS` і перезапусти сервіс. Решті людей бот відповідає лише «Доступ заборонено».

Що вміє бот:

| Подія в Claude Code | Повідомлення | Що можна зробити |
|---|---|---|
| Просить дозвіл (`PermissionRequest`) | 🔐 команда чи файл | «✅ Дозволити» / «⛔ Відхилити» |
| Ставить запитання (`AskUserQuestion`) | ❓ запитання з варіантами | кнопки варіантів (кілька, якщо можна), reply — свій варіант |
| Завершив хід (`Stop`) | ✅ останнє повідомлення Claude | reply — нове завдання для цієї сесії |
| `/sessions` | список запущених сесій | увімкнути чи вимкнути керування для сесії |

**Керування.** Щоб відповідати з бота чи панелі, сесії потрібне керування: кнопка «🎛 Керувати з Telegram» у боті, «Керувати з панелі» у вебі або `CONTROL_DEFAULT=true` для всіх сесій. Тоді Claude чекає відповіді в боті чи панелі (дозвіл до 2 хв, запитання до 3 хв, нове повідомлення після ходу до 10 хв; налаштовується в `.env`), а потім повертається до звичайного запиту в самій сесії. Очікування після ходу закінчується й раніше, щойно в Claude з'являється своя робота: завершилось фонове завдання, написав субагент або ти набрав повідомлення в самій сесії. Тоді Claude одразу продовжує, а повідомлення в боті про це каже. Без керування бот лише повідомляє, а відповісти можна в самій сесії. Reply у цьому режимі стає в чергу й дійде після наступного ходу Claude.

`TELEGRAM_DONE_MIN_SECONDS` прибирає сповіщення про короткі ходи, `TELEGRAM_NOTIFY_DONE=false` вимикає їх зовсім (сповіщення «чекає твоєї відповіді» лишаються).

### Чи можна захостити бота безкоштовно на серверах Telegram?

У Telegram з'явився [Serverless](https://core.telegram.org/bots/serverless): код бота виконується в їхніх V8-пісочницях із вбудованою базою, деплой через `npx tgcloud push`. **Для цього бота він не підходить.** Боту потрібні файли й хуки Claude Code на твоєму комп'ютері, а Serverless-функція не може достукатися до комп'ютера за NAT і не приймає вхідних запитів ззовні, окрім самого Telegram. Документація також не вказує ні ціни, ні безкоштовних лімітів.

Хостинг тут і не потрібен: бот працює через long polling, тобто сам ходить до Telegram по оновлення. Йому не потрібні ні публічна адреса, ні відкритий порт, ні сервер. Він безкоштовно працює на тому ж комп'ютері, де Claude Code, разом із веб-панеллю.

## Хуки

`npm run hooks:install` (або Docker-варіант вище):

1. копіює клієнт у `~/.claude/monitor/` (`hook.sh` на curl для Linux і macOS, `hook.js` на Node для Windows; `--runtime sh|node` обирає вручну) і записує туди адресу сервера;
2. робить резервну копію `~/.claude/settings.json` у `~/.claude/monitor/`;
3. додає хуки на 13 подій, окремий хук для запитань Claude і статус-рядок із лімітами плану. Твої власні хуки не змінюються; власний `statusLine` теж лишається, якщо він є.

Активні сесії підхоплюють зміни автоматично. Якщо сервер не запущений, клієнт завершується за частку секунди й нічого не змінює. Після зміни `PORT` повтори встановлення.

Видалити: `npm run hooks:uninstall`.

**Ліміти плану.** Claude Code передає ліміти (`rate_limits.five_hour`, `rate_limits.seven_day`) лише статус-рядку, а той працює в терміналі й IDE. Сесії застосунку Claude статус-рядок не запускають; для них ліміти можна передати вручну: `npm run limits < usage.json` (формат картки використання застосунку: `{ "plan": "Max", "windows": [{ "label": "5-hour limit", "percentUsed": 41, "resetsAt": "…" }] }`).

## Налаштування (`.env`)

| Змінна | За замовчуванням | Що робить |
|---|---|---|
| `ENABLE` | `web` | що запускати: `web`, `telegram` або обидва через кому |
| `TELEGRAM_BOT_TOKEN` | | токен від @BotFather |
| `TELEGRAM_ALLOWED_IDS` | | Telegram ID, яким можна користуватися ботом, через кому |
| `TELEGRAM_NOTIFY_DONE` | `true` | повідомляти про завершений хід |
| `TELEGRAM_DONE_MIN_SECONDS` | `0` | не повідомляти про ходи, коротші за стільки секунд |
| `CONTROL_DEFAULT` | `false` | керування з панелі/бота для всіх сесій одразу |
| `REPLY_WAIT_MINUTES` | `10` | скільки Claude чекає нового повідомлення після ходу |
| `PERMISSION_WAIT_MINUTES` | `2` | скільки чекає рішення про дозвіл |
| `QUESTION_WAIT_MINUTES` | `3` | скільки чекає відповіді на запитання |
| `HOST` / `PORT` | `127.0.0.1` / `4317` | адреса сервера |
| `ALLOWED_HOSTS` | | додаткові значення `Host`, наприклад `mypc.lan:4317` (для доступу з мережі) |
| `RECENT_MINUTES` | `15` | скільки закрита сесія лишається в списку |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | каталог Claude Code |
| `UID` / `GID` | `1000` | лише Docker: від якого користувача працює контейнер |

## Телефон

Сторінки підлаштовуються під екран телефона. Сервер слухає лише `127.0.0.1`, тож щоб відкрити панель із телефона:

- **USB (Android):** `adb reverse tcp:4317 tcp:4317`, потім на телефоні `http://localhost:4317`;
- **SSH-тунель або VPN** (наприклад Tailscale): `ssh -L 4317:127.0.0.1:4317 user@pc`;
- **локальна мережа:** `HOST=0.0.0.0` і `ALLOWED_HOSTS=<ip-комп'ютера>:4317`. Тоді панель (а з нею й керування сесіями) відкрита для всіх у цій мережі, тож роби так лише в домашній мережі, якій довіряєш.

На телефоні зручніше працювати через Telegram-бота.

## Як це працює

```
~/.claude/sessions/*.json   ─┐
~/.claude/projects/**.jsonl ─┤                 ┌─► веб (SSE)       ENABLE=web
хуки Claude Code ──► hook.sh ┴─► Claude Watcher ┤
(curl / node)                     (Node + TS)   └─► Telegram-бот    ENABLE=telegram
```

- **Реєстр** `~/.claude/sessions/<pid>.json`: запущені процеси Claude Code зі статусом.
- **Транскрипти** `~/.claude/projects/<проєкт>/<сесія>.jsonl` і `<сесія>/subagents/agent-*.jsonl`: моделі, effort, дії, субагенти. Сервер дочитує лише нові рядки.
- **Хуки:** клієнт пересилає JSON події на `POST /hook`. Для `Stop`, `PermissionRequest` і запитань сервер може притримати відповідь, поки ти не відповиш у панелі чи боті, і повертає Claude Code рішення (`decision: "block"`, `hookSpecificOutput.decision`, `updatedInput.answers`). Поки `Stop` притриманий, Claude Code не обробляє власну чергу, тому сервер стежить за транскриптом сесії й відпускає хук, щойно там з'являється запис `queue-operation` (`enqueue`).

Код:

| Шлях | Що це |
|---|---|
| `src/core/` | читання файлів Claude Code (`monitor.ts`, `agent.ts`) і стан із хуків, відповіді, дозволи, ліміти (`control.ts`) |
| `src/http/server.ts` | HTTP: хуки, API й SSE для вебу, статика |
| `src/telegram/bot.ts` | Telegram-бот (grammY) |
| `src/cli/` | встановлення хуків, передача лімітів |
| `clients/` | клієнти хуків: `hook.sh` (curl) і `hook.ts` (Node) |
| `web/` | 2D-панель і 3D-вигляд (Vite, three.js) |
| `test/` | тести (`node:test`) |
| `deploy/` | systemd-сервіс |

## Безпека

- Сервер слухає `127.0.0.1` і відхиляє запити з чужим `Host` чи `Origin` (захист від DNS rebinding і запитів з інших сайтів).
- Усе, що змінює стан (хуки, відповіді, дозволи), потребує токена з `~/.claude/monitor/token`. Він створюється автоматично; не публікуй його.
- Бот відповідає лише Telegram ID з `TELEGRAM_ALLOWED_IDS`.
- Тексти з транскриптів вставляються на сторінку як текст, а не як HTML.

## Розробка

```bash
npm ci
npm run dev        # сервер з автоперезапуском (tsx)
npm run dev:web    # Vite для вебу з проксі на сервер
npm run typecheck
npm test
npm run build
```

## Обмеження

- Формат файлів Claude Code внутрішній і не документований. Після оновлення Claude Code може знадобитися підправити `src/core/`.
- Хмарні сесії (claude.ai/code) не видно: їхніх файлів немає на твоєму комп'ютері.
- Історія дій зберігається в пам'яті сервера лише за останню годину (до 400 дій на агента).
