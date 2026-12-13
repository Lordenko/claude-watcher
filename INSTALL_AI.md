# Інструкція для ШІ-агента: встановлення Claude Watcher

Цей файл написано для ШІ-агента (Claude Code чи іншого), якого користувач попросив встановити Claude Watcher на свій комп'ютер. Виконуй кроки по черзі. Там, де написано **«спитай користувача»**, зупинись і спитай; не вигадуй значень.

## Що це

Claude Watcher — локальний сервіс на Node.js + TypeScript. Він читає файли Claude Code з `~/.claude`, приймає події від хуків Claude Code і показує всі сесії у веб-панелі та/або Telegram-боті. Звідти можна дозволяти дії, відповідати на запитання Claude й писати йому нові повідомлення.

Компоненти:
- **сервер** (`dist/src/main.js`) — завжди приймає хуки на `http://127.0.0.1:4317`; веб-панель і бот вмикаються змінною `ENABLE`;
- **хуки й статус-рядок** у `~/.claude/settings.json` — тонкий клієнт (`hook.sh` на curl для Linux і macOS, `hook.js` на Node для Windows), що пересилає події серверу;
- **токен** `~/.claude/monitor/token` — спільний секрет сервера й клієнтів. Ніколи не виводь його вміст у чат і нікуди не надсилай.

## Крок 0. З'ясуй обставини

1. ОС і дистрибутив: `uname -a`, `cat /etc/os-release` (Linux), `sw_vers` (macOS). На Windows — PowerShell.
2. Чи встановлено Claude Code і де його налаштування: каталог `~/.claude` (або `$CLAUDE_CONFIG_DIR`). Якщо каталогу немає, попроси користувача спершу хоча б раз запустити Claude Code.
3. **Спитай користувача:**
   - що вмикати: веб-панель, Telegram-бот чи обидва (`ENABLE=web`, `ENABLE=telegram`, `ENABLE=web,telegram`);
   - як запускати: **Docker** (лише Linux) чи **напряму через Node** (будь-яка ОС);
   - чи можна змінити глобальний `~/.claude/settings.json` (додаються хуки й статус-рядок; перед зміною робиться резервна копія). Без хуків панель працює лише на перегляд.

## Крок 1. Залежності

| ОС | Команда |
|---|---|
| Arch Linux | `sudo pacman -S --needed nodejs npm git curl` |
| Arch + Docker | `sudo pacman -S --needed docker docker-compose docker-buildx git` → `sudo systemctl enable --now docker` → `sudo usermod -aG docker "$USER"` (потрібен перелогін) |
| Debian/Ubuntu | `sudo apt install -y nodejs npm git curl` (потрібен Node ≥ 20: перевір `node -v`; якщо старіший — NodeSource або `nvm`) |
| macOS | `brew install node git` |
| Windows | `winget install OpenJS.NodeJS.LTS Git.Git` |

Перевір: `node -v` має бути **20 або новіше**. Для Docker-варіанту Node на хості не потрібен.

## Крок 2. Код

```bash
git clone https://github.com/Lordenko/claude-watcher.git ~/claude-watcher
cd ~/claude-watcher
cp .env.example .env
```

## Крок 3. Налаштування `.env`

Відредагуй `~/claude-watcher/.env`:
- `ENABLE` — те, що обрав користувач.
- Для Telegram:
  1. **Спитай користувача** токен бота. Якщо бота ще немає: хай напише [@BotFather](https://t.me/BotFather) команду `/newbot` і передасть токен. Запиши його в `TELEGRAM_BOT_TOKEN`. Не повторюй токен у відповідях.
  2. `TELEGRAM_ALLOWED_IDS` — Telegram ID користувача. Якщо він його не знає: запусти сервіс (крок 4), хай напише боту `/start`, бот відповість його ID; запиши його й перезапусти сервіс.
- Docker: `UID` і `GID` — результат `id -u` і `id -g`.
- Решту залиш за замовчуванням, якщо користувач не просить інакше.

## Крок 4а. Запуск через Docker (Linux)

```bash
cd ~/claude-watcher
docker compose up -d --build
docker compose logs --tail=20
```

Контейнер використовує мережу й PID-простір хоста (`network_mode: host`, `pid: host`): хуки на хості звертаються до `127.0.0.1:4317`, а сервер має бачити процеси Claude Code. На macOS і Windows Docker так не вміє — там використовуй крок 4б.

Встановлення хуків (з контейнера, шляхи пишуться для хоста; потрібен `curl` на хості):

```bash
docker compose run --rm watcher node dist/src/cli/setup.js install --runtime sh
```

## Крок 4б. Запуск напряму (будь-яка ОС)

```bash
cd ~/claude-watcher
npm ci
npm run build
npm run hooks:install
```

Постійний запуск:
- **Linux (systemd):**
  ```bash
  mkdir -p ~/.config/systemd/user
  cp deploy/claude-watcher.service ~/.config/systemd/user/
  systemctl --user daemon-reload
  systemctl --user enable --now claude-watcher
  loginctl enable-linger "$USER"   # щоб працював і без входу в систему (за бажанням користувача)
  ```
- **macOS / Windows:** запусти `npm start` у фоновому терміналі або налаштуй автозапуск (launchd / Планувальник завдань), якщо користувач цього хоче.

## Крок 5. Перевірка

1. `curl -s -H "Host: 127.0.0.1:4317" http://127.0.0.1:4317/healthz` → `{"ok":true,...}`.
2. Хук-клієнт дістається сервера (Linux/macOS):
   ```bash
   echo '{"session_id":"install-check","hook_event_name":"SessionStart","cwd":"/tmp"}' | ~/.claude/monitor/hook.sh hook && echo ok
   ```
   На Windows: `echo {"session_id":"install-check","hook_event_name":"SessionStart"} | node %USERPROFILE%\.claude\monitor\hook.js hook`.
3. Веб (якщо ввімкнено): відкрий `http://127.0.0.1:4317` — у списку з'явиться сесія `install-check` (зникне за 15 хв).
4. Telegram (якщо ввімкнено): хай користувач напише боту `/sessions`.
5. `npm test` (лише варіант 4б) — усі тести мають пройти.

## Крок 6. Розкажи користувачеві

- адресу панелі `http://127.0.0.1:4317` і 3D-вигляду `/3d`;
- що для відповідей з панелі чи бота сесії потрібне **керування** (кнопка «Керувати з панелі» / «Керувати з Telegram» або `CONTROL_DEFAULT=true`), і що в цьому режимі Claude чекає відповіді в панелі/боті, а не в самій сесії;
- як вимкнути хуки: `npm run hooks:uninstall` (або в Docker: `docker compose run --rm watcher node dist/src/cli/setup.js uninstall`);
- резервні копії налаштувань лежать у `~/.claude/monitor/`.

## Типові проблеми

| Симптом | Причина й рішення |
|---|---|
| `EADDRINUSE :4317` | порт зайнятий; зміни `PORT` у `.env` і повтори встановлення хуків: воно запише нову адресу в `~/.claude/monitor/url` |
| У панелі немає сесій | неправильний `CLAUDE_CONFIG_DIR`, або в Docker змонтовано не той `~/.claude` |
| Сесії «працюють», хоча закриті (Docker) | контейнер без `pid: host` |
| Хуки нічого не роблять | сервер не запущений, або в Docker немає `network_mode: host`; перевір крок 5.2 |
| `permission denied` на `~/.claude/monitor` (Docker) | неправильні `UID`/`GID` у `.env` |
| Бот мовчить | порожній `TELEGRAM_ALLOWED_IDS` або чужий ID; дивись `docker compose logs` / `journalctl --user -u claude-watcher` |
