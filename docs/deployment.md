# Запуск и эксплуатация

Сверено **3 декабря 2026 года** с [package.json](../package.json), [dev-web.sh](../dev-web.sh), [update.sh](../update.sh), [Compose](../docker-compose.yml), [prod override](../docker-compose.prod.yml), [dev override](../docker-compose.dev.yml), [Dockerfile.web](../Dockerfile.web), [Dockerfile.worker](../Dockerfile.worker), [CI](../.github/workflows/ci.yml) и [GHCR Publish](../.github/workflows/docker-publish.yml).

## Среды проекта и изоляция Telegram-авторизации (`AuthKeyDuplicated`)

```mermaid
flowchart TB
    subgraph LocalEnv["1. Локальная среда разработки (Windows C:\TgMon / WSL)"]
        DevCompose["docker-compose.yml + docker-compose.dev.yml (Hot Reload)"]
        LocalWeb["tgmon-web (:4000, npm run dev)"]
        LocalWorker["tgmon-worker (:4001, WORKER_LOCAL_MODE=true)"]
        LocalDB[("tgmon-postgres (127.0.0.1:5432)")]
        LocalSession["Локальный .env: TG_SESSION_LOCAL (устройство TgMon Local Dev)"]

        DevCompose --> LocalWeb
        DevCompose --> LocalWorker
        DevCompose --> LocalDB
        LocalSession --> LocalWorker
    end

    subgraph ProdEnv["2. Боевой сервер OVH (ovh-vps, /opt/tgmon, tgmons.online)"]
        Nginx["Nginx Reverse Proxy (HTTPS + Let's Encrypt)"]
        ProdCompose["docker-compose.yml + docker-compose.prod.yml"]
        ProdWeb["tgmon-web (:4000, production build)"]
        ProdWorker["tgmon-worker (:4001, полный cron + дайджесты)"]
        ProdDB[("postgres:5432 (только сеть Compose)")]
        ProdSession["Серверный .env: TG_SESSION (устройство TgMon Server Worker)"]

        Nginx --> ProdWeb
        ProdCompose --> ProdWeb
        ProdCompose --> ProdWorker
        ProdCompose --> ProdDB
        ProdSession --> ProdWorker
    end

    subgraph GitHubCI["3. GitHub (liquidsyntes/tg_mons, origin/main)"]
        CI["GitHub Actions CI (prisma generate, tsc, eslint, vitest, next build)"]
        GHCR["GHCR Publish (docker-publish.yml: образы web и worker на main и v*)"]
    end

    TGCloud["Серверы Telegram MTProto"]

    LocalWorker -->|"Свой независимый auth_key"| TGCloud
    ProdWorker -->|"Свой независимый auth_key"| TGCloud
    LocalEnv -->|"git push origin main (без секретов)"| GitHubCI
    GitHubCI -->|"git pull --ff-only (update.sh)"| ProdEnv
```

Проект эксплуатируется в **трёх чётко разделённых средах**, которые нельзя смешивать:

| Среда | Где находится | Как запускается | Какая MTProto-сессия используется | Как отображается в Telegram («Устройства») |
| --- | --- | --- | --- | --- |
| **1. Локальная разработка** | Windows (`C:\TgMon`) / WSL (`/mnt/c/TgMon`) | В Docker с Hot Reload: `docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d` (или `bash dev-web.sh`) – контейнеры `tgmon-postgres` + `tgmon-web` + `tgmon-worker` | Только **`TG_SESSION_LOCAL`** (`WORKER_LOCAL_MODE=true`) | `TgMon Local Dev` |
| **2. Боевой сервер (Production)** | VPS OVH (`ovh-vps`, `/opt/tgmon`, домен `tgmons.online`) | Полный Docker-стек (`postgres` + `web` + `worker`) + Nginx + HTTPS, деплой через `bash update.sh` | Только **`TG_SESSION`** (`docker-compose.prod.yml`) | `TgMon Server Worker` |
| **3. GitHub** | `origin/main` (`liquidsyntes/tg_mons`, публичный репозиторий) | CI (`ci.yml`: `tsc`, `eslint`, `vitest`, `build`) и публикация образов в GHCR (`docker-publish.yml`) | Секреты и строки сессий в git **никогда не хранятся** | – |

### Почему разделены `TG_SESSION` и `TG_SESSION_LOCAL`

В протоколе Telegram MTProto один аккаунт (номер телефона и пара `TG_API_ID` / `TG_API_HASH`) может иметь сколько угодно параллельных активных сессий - так же, как одновременно работают Telegram на телефоне и ноутбуке. Однако если **одна и та же строка сессии (`auth_key`)** будет одновременно запущена с двух разных IP-адресов (например, на сервере OVH и на локальном ПК), Telegram немедленно выбросит ошибку **`AuthKeyDuplicated`** и принудительно сбросит авторизацию везде.

Поэтому действует жёсткое правило:
1. **Серверная сессия (`TG_SESSION`)** живёт **только на сервере OVH** (в `/opt/tgmon/.env`). Никогда не копируйте её на локальную машину.
2. **Локальная сессия (`TG_SESSION_LOCAL`)** создаётся отдельно один раз на локальной машине командой `npm run auth:local` или `npm run auth:local:qr` и хранится только в локальном `.env`.
3. В коде [src/worker/client.ts](../src/worker/client.ts) при запуске в локальном режиме (`npm run worker:local`, флаг `--local` или `WORKER_LOCAL_MODE=true`) воркер **игнорирует `TG_SESSION`** и требует именно `TG_SESSION_LOCAL`. Даже если в локальном `.env` случайно осталась строка `TG_SESSION`, локальный воркер к ней не прикоснётся.

---

## Требования и подготовка

- Node.js 22 и npm - версия Node совпадает с Docker и CI.
- PostgreSQL 15+ с расширением `pg_trgm`. SQLite не поддерживается.
- Для сбора - Telegram `TG_API_ID` / `TG_API_HASH` и MTProto-сессия (`TG_SESSION_LOCAL` локально, `TG_SESSION` на сервере).
- Все команды выполняются из корня проекта (`C:\TgMon` в Windows или `/mnt/c/TgMon` в WSL). Prisma Client генерируется под целевую ОС.

```bash
npm ci
cp .env.example .env
```

### Как пройти авторизацию MTProto локально (`TG_SESSION_LOCAL`)

Для локальной машины предусмотрены два способа выпустить изолированную сессию `TG_SESSION_LOCAL`:

1. **Через QR-код в браузере (рекомендуемый, без SMS и кодов подтверждения)**:
   ```bash
   npm run auth:local:qr
   ```
   - Скрипт поднимет временную локальную страницу **`http://localhost:4099`** с графическим QR-кодом (обновляется автоматически каждые 30 секунд).
   - Откройте `http://localhost:4099` в браузере на ПК.
   - На телефоне откройте **Telegram → Настройки → Устройства → Подключить устройство** и наведите камеру телефона на QR-код на мониторе.
   - **Важный нюанс**: не пытайтесь открывать сырую ссылку `tg://login?token=...` прямым кликом в браузере или терминале - Telegram специально блокирует прямые клики по `tg://login` защитной заглушкой *«Ваша версия Telegram устарела»*. Авторизация проходит именно при сканировании картинки QR-кода камерой из мобильного приложения.
   - Если на аккаунте включён облачный пароль 2FA, введите его прямо в появившееся поле на странице `http://localhost:4099` (или в терминале).
   - После успеха сессия автоматически запишется в `.env` в переменную `TG_SESSION_LOCAL`.

2. **Через телефон и код подтверждения в терминале**:
   ```bash
   npm run auth:local
   ```
   Запросит номер телефона, код из Telegram и пароль 2FA (если включён), после чего сохранит `TG_SESSION_LOCAL` в `.env`.

Для генерации серверной переменной `TG_SESSION` используются `npm run auth` либо неинтерактивные серверные скрипты в `scripts/auth/` (`qr-auth.ts`, `auth-file.ts`).

## Переменные окружения

| Переменная | Потребитель | Default / смысл |
| --- | --- | --- |
| DATABASE_URL | Prisma, web, worker | Для Prisma CLI на хосте задаётся в `.env` с адресом `127.0.0.1:5432/tgmon`. Для web и worker Compose формирует URL с адресом `postgres:5432/tgmon` и паролем из `POSTGRES_PASSWORD` |
| POSTGRES_PASSWORD | postgres, web, worker | В базовом и dev Compose при пустой или отсутствующей переменной используется `password`. В production непустое значение обязательно |
| TG_API_ID, TG_API_HASH | auth, MTProto | Ключи приложения Telegram (`my.telegram.org`) |
| TG_PHONE | auth | Телефон; при отсутствии CLI запросит его |
| TG_SESSION | серверный worker и `npm run auth` | Серверная MTProto-сессия (`TgMon Server Worker`); локально не используется |
| TG_SESSION_LOCAL | локальный worker (`worker:local`) и `auth:local` | Изолированная локальная MTProto-сессия (`TgMon Local Dev`), исключающая `AuthKeyDuplicated` |
| WORKER_LOCAL_MODE | worker | При `true` (или флаге `--local`) использует строго `TG_SESSION_LOCAL`; сам по себе cron не отключает |
| WORKER_DISABLE_CRON | worker | При `true` отключает расписания cron и `COLLECT_ON_STARTUP`, оставляя только внутренний API (`:4001`) для запросов из UI |
| COLLECT_API_TOKEN | вход Web UI (мастер-ключ), подпись cookie сессий, Bearer для worker, шифрование ключа OpenRouter | Сильный случайный секрет. Без него вход и защищённые маршруты недоступны. Перед заменой см. [AI и настройки](#ai-и-настройки) |
| COLLECT_CRON | worker | `0 * * * *`; невалидное значение заменяется этим default с логом |
| COLLECT_ON_STARTUP | worker | Запуск только если значение строго `true`; при `WORKER_DISABLE_CRON=true` или `--no-cron` не выполняется |
| DEMOGRAPHICS_CRON | worker | `0 3 * * 0`; при невалидном значении weekly fallback |
| EVENTS_SCAN_CRON | worker | Необязательное UTC-расписание сканера событий, например `30 */6 * * *`; пустое значение отключает фоновый запуск. Локальный режим и WORKER_DISABLE_CRON также отключают его |
| WEB_INTERNAL_URL | worker | Адрес web для сброса кэша; в Compose `http://web:4000`, локально `http://localhost:4000` |
| WORKER_INTERNAL_URL | web | Адрес закрытого API worker; в Compose `http://worker:4001`, локально `http://localhost:4001` |
| WORKER_INTERNAL_HOST, WORKER_INTERNAL_PORT | worker | По умолчанию `127.0.0.1:4001`; Compose привязывает `0.0.0.0:4001` только внутри своей сети |
| TELEGRAM_REQUEST_TIMEOUT_MS | fetcher в worker и CLI-утилитах | 30000 мс |
| CHANNEL_MAX_CONSECUTIVE_ERRORS | retry-policy | 10; отключение при достижении порога |
| TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID | worker, web (`TELEGRAM_BOT_TOKEN`) | Worker: уведомления AlertRule, дайджесты, автоотключение и интерактивные команды бота; Web (`TELEGRAM_BOT_TOKEN`): проверка Bot API и отправка личного превью черновиков строго в приватный чат пользователя без использования `TELEGRAM_CHAT_ID` |
| TELEGRAM_BOT_POLLING_ENABLED | worker | Поллинг команд через `getUpdates` требует `TELEGRAM_BOT_TOKEN` и включённого cron. Локально включается только значением `true`, в production отключается только значением `false` |
| TELEGRAM_LOGIN_CLIENT_ID, TELEGRAM_LOGIN_CLIENT_SECRET | web | OIDC Client ID и Secret из BotFather > Login Widget; это отдельные значения, не токен бота |
| TELEGRAM_LOGIN_REDIRECT_URI | web | Точный HTTPS callback, зарегистрированный в BotFather, например `https://tgmons.online/api/auth/telegram/callback` |
| OPENROUTER_API_KEY | web AI/scanner | Общий резервный ключ для генеративных отчётов и сканера событий (включая Jev); также задаётся администратором через `/settings` |
| APP_TIMEZONE | web | IANA-часовой пояс тепловых карт, почасового распределения и рекомендации публикации; по умолчанию `Europe/Moscow` |
| APP_COMMIT_SHA | web | SHA исходного коммита для подписи версии в шапке. `update.sh` выставляет его после `git pull`; локальный dev читает `.git/HEAD` без этой переменной |
| HEALTH_STUCK_THRESHOLD_MINUTES | web health, запуск и восстановление SyncJob в worker | 120 минут без обновления прогресса |
| HEALTH_STALE_THRESHOLD_MINUTES | web health и восстановление worker при холодном старте | 720; Compose передаёт обоим сервисам одинаковое значение |
| MY_CHANNEL_USERNAME | Никем не читается | Сохранён в примере, но не назначает «Мой канал» |

### Подключение к PostgreSQL

Базовый Compose с dev override или без него публикует порт БД только на `127.0.0.1:5432`. В production используйте базовый файл вместе с `docker-compose.prod.yml`. Этот override полностью отключает публикацию порта БД на хосте.

Compose подставляет пароль в URL без кодирования. Выбирайте длинный случайный пароль из символов `A-Z`, `a-z`, `0-9`, `-`, `.`, `_`, `~`. Для локальных миграций укажите тот же пароль в `DATABASE_URL` на хосте. При существующем томе `postgres_data` изменение `POSTGRES_PASSWORD` не меняет пароль роли PostgreSQL. Используйте действующий пароль этой роли.

Если в WSL есть отдельный PostgreSQL, перед миграциями с хоста убедитесь, что порт занимает нужная БД. Команда `docker compose -f docker-compose.yml -f docker-compose.dev.yml port postgres 5432` должна вывести `127.0.0.1:5432`. Сам по себе успешный `pg_isready` не отличает локальный кластер WSL от контейнера.

---

## Режим 1: Локальный Docker-стек (`dev-web.sh`)

Штатный локальный запуск использует `docker-compose.yml` вместе с `docker-compose.dev.yml`: PostgreSQL, web с Hot Reload и worker с `TG_SESSION_LOCAL`. `docker-compose.dev.yml` собирает стадию `target: dev` в multi-stage [Dockerfile.web](../Dockerfile.web) и [Dockerfile.worker](../Dockerfile.worker) (со всеми `devDependencies` для `tsc`, `eslint` и `vitest`), тогда как целевая production-стадия по умолчанию (`runner`) запускает процессы под непривилегированным пользователем `USER node` без `devDependencies` и со встроенным `HEALTHCHECK` (`GET /api/health?scope=web` для `web` и `GET http://127.0.0.1:4001/health` на внутреннем API `worker`). Перед первым запуском соберите образы:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

При повторном запуске можно использовать `bash dev-web.sh`. Скрипт пытается остановить локальный PostgreSQL в WSL, если порт 5432 занят, предупреждает об отсутствии `TG_SESSION_LOCAL`, выполняет `docker compose ... up -d` **без `--build`** и запускает `npx prisma migrate deploy` на хосте. Для последней команды `DATABASE_URL` из локального `.env` должен указывать на доступный с хоста PostgreSQL. Скрипт не проверяет успешность сбора Telegram-данных.

Dev Compose запускает worker с `--local` и `WORKER_LOCAL_MODE=true`, поэтому он использует только `TG_SESSION_LOCAL`. При отсутствии сессии контейнер всё равно стартует, но MTProto-сбор не сможет авторизоваться. `WORKER_DISABLE_CRON` в dev Compose по умолчанию `false`: расписания основного сбора, демографии и рекламного охвата остаются включёнными; дайджест и автоматическое сканирование событий в локальном режиме не планируются. Для режима только по запросу задайте `WORKER_DISABLE_CRON=true`.

Dev Compose по умолчанию передаёт worker `TELEGRAM_BOT_POLLING_ENABLED=false`, даже если токен нужен web для отправки превью. Для [отладки команд](#интерактивные-команды-telegram-бота) используйте отдельного бота и явно задайте `TELEGRAM_BOT_POLLING_ENABLED=true`. После изменения переменных примените конфигурацию командой `docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --no-deps worker`.

Если PostgreSQL уже запущен и нужен ручной запуск Node.js без Docker, доступна команда `npm run dev:local`: она запускает web и `worker:local` с `--local --no-cron`. Этот вариант требует корректного `DATABASE_URL`, локальной сессии для MTProto-операций и свободных портов 4000/4001.

---

## Режим 2: Production-развёртывание на сервере OVH (`update.sh` и полный Docker Compose)

На боевом сервере (`ovh-vps`, каталог `/opt/tgmon`, домен `tgmons.online`) работает полный стек в Docker (`postgres` + `web` + `worker`) с обратным прокси Nginx и сертификатами Let's Encrypt (`issue-cert.sh`).

### Штатное обновление сервера

На сервере в `/opt/tgmon` обновление выполняется скриптом [update.sh](../update.sh):
```bash
bash update.sh
```

Скрипт передаёт текущий SHA в сборку web-образа. В шапке показываются его первые семь символов (`v. abc1234`). При ручной сборке образа без `update.sh` передайте `APP_COMMIT_SHA` из того же checkout; иначе шапка покажет `v. н/д`. В локальном dev-контейнере версия читается из смонтированной `.git` и обновляется после нового коммита при перезагрузке страницы.

Скрипт последовательно выполняет:
1. `git pull --ff-only` из `origin/main`.
2. `docker compose -f docker-compose.yml -f docker-compose.prod.yml build web worker`.
3. Остановка `web` и `worker`.
4. Применение миграций БД: `docker compose -f docker-compose.yml -f docker-compose.prod.yml run --rm --no-deps worker npm run prisma:migrate`.
5. Запуск обновлённых `web` и `worker`, затем ожидание ответа `/api/health` до 60 секунд.

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Администратор (SSH ovh-vps)
    participant Script as bash update.sh
    participant Git as GitHub (origin/main)
    participant Docker as Docker Compose (prod)
    participant DB as PostgreSQL 15
    participant Web as tgmon-web (:4000)

    Admin->>Script: Запуск update.sh в /opt/tgmon
    Script->>Git: git pull --ff-only и чтение APP_COMMIT_SHA
    Script->>Docker: build web (с APP_COMMIT_SHA) и worker
    Script->>Docker: stop web worker (graceful shutdown до 30–45с)
    Script->>Docker: run --rm --no-deps worker npm run prisma:migrate
    Docker->>DB: prisma migrate deploy
    Script->>Docker: up -d web worker
    loop До 60 секунд
        Script->>Web: GET http://127.0.0.1:4000/api/health
        Web-->>Script: 200 OK
    end
    Script-->>Admin: Обновление успешно завершено
```

В `.env` на сервере обязательно должны быть заданы `POSTGRES_PASSWORD`, `COLLECT_API_TOKEN`, `TG_API_ID`, `TG_API_HASH`, серверная `TG_SESSION` и `WEB_INTERNAL_URL=http://web:4000`.

---

## Режим 3: Ручная пересборка локальных образов

После изменений файлов, которые включаются в образы, пересоберите затронутые сервисы через Compose. Для полного первого запуска:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

Dev override монтирует исходный код в web и worker, запускает `npm run dev` и `npx tsx watch src/worker/index.ts --local`. Не запускайте одновременно web на хосте и в контейнере: оба используют порт 4000.

## Порт 4000 и диагностика

TgMon работает на `http://localhost:4000/`. На этом порту не должен висеть другой процесс.

```bash
curl -i http://localhost:4000/
curl -i http://localhost:4000/api/health
```

Если порт занят или браузер открывает старый процесс: в WSL проверьте `ss -ltnp 'sport = :4000'`, в PowerShell - `Get-NetTCPConnection -State Listen -LocalPort 4000`.

## Миграции и демонстрационные данные

- `npm run prisma:migrate` выполняет **prisma migrate deploy**: применяет существующие миграции из `prisma/migrations/`, не создаёт новые.
- `npm run prisma:generate` обновляет Prisma Client, не меняя БД. `npm run build` также запускает генерацию перед Next build.
- `npm run prisma:push` синхронизирует схему без истории миграций; не используйте его как обычную процедуру обновления существующей БД.
- Seed удаляет посты, снимки и каналы, затем создаёт демонстрационные данные. Для отдельной тестовой БД подтвердите очистку через `npm run seed -- --confirm-destructive` или `ALLOW_DESTRUCTIVE_SEED=true`. При `NODE_ENV=production` скрипт заблокирован.
- Для Windows `EPERM` при `prisma generate` проверьте запущенные Node-процессы этого проекта, которые могут удерживать Prisma Query Engine, и остановите их перед генерацией.

Перед запуском web и worker для #146 примените `20261223090000_sync_job_updated_at` через `npm run prisma:migrate`. В dev Compose выполните `npm run prisma:generate` в обоих контейнерах и перезапустите web и worker. У них отдельные тома `node_modules`. PostgreSQL перезапускать не требуется.

Другие миграции включают:
- `20261202213000_post_drafts` - таблицы `post_drafts` и `post_draft_references` для Студии автора (с переносом активных карточек из `user_saved_posts`);
- `20261117090000_ai_budgets` – поля суточных/месячных бюджетов в `system_settings`, enum `AiBudgetMode` и таблица `ai_budget_notices`;
- `20261116100000_publication_collection_runs` – журнал диагностических проходов адресных замеров `publication_collection_runs`;
- `20261116050000_publication_performance` – поля привязки фактической публикации в `user_saved_posts` и таблица `post_performance_checkpoints`;
- `20261116043000_ai_operations` – таблицы идемпотентности и стоимости AI (`ai_operations`, `ai_provider_calls`), enum `AiOperationStatus` и лимиты в `system_settings`;
- `20261114063600_add_content_plan_to_saved_posts` – поля контент-плана (`status`, `planned_for`, `draft_text`) в таблице `user_saved_posts`;
- `20261114042500_add_post_deletion_tracking` – поля отслеживания удалений рекламных постов (`deleted_at`, `deleted_after_hours`, `last_checked_at`) в `posts`;
- `20261113053607_add_ad_placements` – таблица рекламных сделок `ad_placements`;
- `20261028192148_add_telegram_registration` – статусы и профиль Telegram OIDC в `users`;
- `20261028155134_add_post_engagement_hour` – почасовые приросты реакций и пересылок `post_engagement_hours`.

## Telegram Login, заявки и доступ к Web UI

Новые пользователи входят через Telegram OpenID Connect. Первый успешный вход создаёт в `users` заявку `PENDING`; только администратор переводит её в `ACTIVE`. `BLOCKED` сохраняет Telegram `sub` и закрывает как новый вход, так и действующую cookie. Удаление заявки `PENDING` позволяет человеку подать её снова. Старые пользователи с паролем остаются `ACTIVE` после миграции и могут привязать Telegram в `/settings`. Парольная регистрация по инвайту выключена; таблица старых `InviteCode` остаётся в БД без удаления данных.

### Настройка BotFather

1. В [@BotFather](https://t.me/BotFather) откройте `/mybots`, выберите `@tgmons_bot` и перейдите в **Login Widget**, режим OpenID Connect.
2. В **Redirect URIs** добавьте точный адрес `https://tgmons.online/api/auth/telegram/callback`; в **Trusted Origins** добавьте `https://tgmons.online`. При другом домене замените оба адреса согласованно.
3. Сохраните Client ID и Client Secret в серверном окружении web как `TELEGRAM_LOGIN_CLIENT_ID` и `TELEGRAM_LOGIN_CLIENT_SECRET`; `TELEGRAM_LOGIN_REDIRECT_URI` должен точно совпадать с зарегистрированным callback. Client Secret не помещайте в Git, сообщения и логи. Токен `TELEGRAM_BOT_TOKEN` для уведомлений не заменяет OIDC Secret.
4. Для живой проверки до production зарегистрируйте отдельный HTTPS origin и callback тестовой среды. Локальный `http://localhost:4000` с production callback не начинает OIDC-вход: приложение явно отклоняет несовпадающий origin. Unit-тесты выполняются без внешнего Telegram.

### Поведение и границы доступа

- `src/middleware.ts` работает в Node.js runtime и проверяет текущие роль и `User.accessStatus` в PostgreSQL на каждом защищённом запросе. `PENDING` видит только `/pending`, `/api/auth/me` и выход; `BLOCKED` не получает доступ даже с ранее выданной cookie. Межсервисный Bearer остаётся отдельным путём.
- Telegram OIDC использует Authorization Code, PKCE, `state`, `nonce`, проверку подписи и полей ID-токена. Временная flow-cookie имеет `SameSite=Lax`, чтобы вернуться с сайта Telegram; обычная сессия остаётся `HttpOnly`, `SameSite=Strict` и живёт 12 часов. Телефон и разрешение отправлять сообщения пользователю не запрашиваются.
- Обратные переходы после Telegram-входа строятся от публичного `TELEGRAM_LOGIN_REDIRECT_URI`, чтобы не раскрывать внутренний адрес web-контейнера. При обмене кода на токен `client_id` передаётся в теле запроса, а Basic Authorization содержит исходные Client ID и Secret без дополнительного форм-кодирования, согласно [документации Telegram](https://core.telegram.org/bots/telegram-login).
- Только администратор управляет заявками в `/settings` через `/api/admin/registrations`. Telegram-вход не выдаёт роль `ADMIN`. Резервный мастер-ключ и парольный вход существующих аккаунтов сохраняются. `POST /api/auth/register` разрешает только первичное создание администратора при пустой базе администраторов и верном мастер-ключе.
- Общие `Channel`, `Post` и метрики не копируются при регистрации. Новый пользователь после одобрения получает пустой личный список `UserChannel` и может импортировать подписанный список каналов администратора.
- Nginx должен передавать внешний `Host` и `X-Forwarded-Proto=https`, чтобы cookie получала `Secure`, а проверка `Origin` сопоставляла адрес сайта. Перед запуском версии с новой схемой примените `prisma migrate deploy`.
- Для лимита входа Nginx должен перезаписывать `X-Real-IP` адресом клиента (`$remote_addr`). Если используется только `X-Forwarded-For`, удалите входящий `X-Real-IP` и передавайте адрес клиента последним в цепочке `X-Forwarded-For`. В production порт `web` доступен через Nginx.

## Интерактивные команды Telegram-бота

Worker получает команды через long-polling `getUpdates` без входящих портов для webhook. Для этого нужен непустой `TELEGRAM_BOT_TOKEN`. Параметр `--no-cron` или `WORKER_DISABLE_CRON=true` отключает все фоновые задачи, включая поллинг, даже при явном включении. Это относится и к `npm run worker:local`.

В локальном режиме (`--local` или `WORKER_LOCAL_MODE=true`) worker запускает поллинг только при точном значении `TELEGRAM_BOT_POLLING_ENABLED=true`. Вне локального режима поллинг включён по умолчанию, его отключает только точное значение `false`. Не запускайте два поллера с одним токеном. Это может привести к `409 Conflict` и перехвату команд у рабочего бота.

- **Авторизация по Chat ID**: доступ предоставляется активным пользователям (`User.accessStatus = ACTIVE`), у которых в `/settings` указан соответствующий `Telegram Chat ID`, либо (резервно в личных диалогах `chat.type === 'private'`) совпадает `User.telegramSub`, либо системному чату из переменной `TELEGRAM_CHAT_ID`. Неизвестным чатам бот возвращает только их числовой `Chat ID` и инструкцию по привязке без раскрытия данных системы.
- **Поддерживаемые команды** (`src/lib/telegram-bot/`):
  - `/start`, `/help` – справка по командам и статус привязки чата;
  - `/status` – статус последнего цикла сбора `SyncJob`, число активных каналов и сводка по «Моему каналу»;
  - `/digest` – внеочередной дайджест за последние 24 часа, включая лучший пост по ERR и счётчик антифрод-сигналов;
  - `/channel @username` (а также пересланный пост из публичного канала или сообщение со ссылкой `t.me/...`) – экспресс-карточка метрик (подписчики, динамика 7д/30д, ER, ERR, доля рекламы, Trust Score) со ссылкой в веб-интерфейс;
  - `/add @username` – постановка нового канала на мониторинг через очередь `TaskCoordinator` worker и привязка к `UserChannel`;
  - `/drafts [ready|work|idea|all]` (алиас `/plan`) и `/preview <id>` (алиас `/draft <id>`) - работают только в личном чате (`chat.type === 'private'`) для чтения и предпросмотра собственных черновиков Студии;
  - `/events` (алиас `/afisha`) с необязательными фильтрами (`today`/`сегодня`, `weekend`/`выходные`, `week`/`неделя`, `month`/`месяц`, `free`/`бесплатно` и текстовый запрос) – список ближайших мероприятий афиши с дедупликацией и отсеиванием анонсов-дайджестов;
  - `/event <id>` – подробная карточка мероприятия, ссылки на источники и кнопка добавления в Google Calendar;
  - `/dismiss <id>` (алиас `/hide <id>`) – скрытие мероприятия из афиши (`UserDismissedEvent` для привязанного пользователя или глобально в системном админ-режиме).
- **Изоляция и безопасность**: `TELEGRAM_BOT_TOKEN` никогда не записывается в логи (`bot[REDACTED]`), конфликт `409 Conflict` и сетевые сбои обрабатываются с паузой и не останавливают основной цикл сбора MTProto. Чтобы временно отключить поллинг команд (например, при запуске дублирующего инстанса), задайте `TELEGRAM_BOT_POLLING_ENABLED=false`.

## Проверка после запуска

```bash
docker compose ps
curl -i http://localhost:4000/api/health
```

```mermaid
flowchart TD
    Req["GET /api/health"] --> DBCheck{"SELECT 1 в PostgreSQL успешен?"}

    DBCheck -->|"Нет"| ErrDB["503 Service Unavailable (Database error)"]
    DBCheck -->|"Да"| StuckCheck{"Незавершённый SyncJob без прогресса более 120 мин?"}
    StuckCheck -->|"Да"| Stuck["503 Service Unavailable (sync job stuck)"]
    StuckCheck -->|"Нет"| ActiveCh{"Есть активные каналы?"}
    ActiveCh -->|"Нет"| Idle["200 OK (status: idle)"]
    ActiveCh -->|"Да"| HasSync{"Есть SyncJob в БД?"}
    HasSync -->|"Нет"| InitWin{"Прошло не более 720 мин со старта web или создания канала?"}
    InitWin -->|"Да"| Init["200 OK (status: initializing)"]
    InitWin -->|"Нет"| Stale["503 Service Unavailable (sync job stale)"]
    HasSync -->|"Да"| AgeCheck{"Последний цикл завершился более 720 мин назад?"}
    AgeCheck -->|"Да"| Stale
    AgeCheck -->|"Нет"| Healthy["200 OK (status: ok, проверить lastSyncStatus и channelsFailed)"]
```

Логи нужного сервиса можно изучить локально через `docker compose logs --tail=100 worker` или `web`; они могут содержать данные каналов, поэтому перед публикацией их нужно обезличить.

Health проверяет соединение с БД через `SELECT 1` (`GET /api/health?scope=web` возвращает 200 `{ status: 'ok', scope: 'web' }` или 503 при отказе БД и используется встроенным `HEALTHCHECK` Docker-образа `web`, чтобы сбой цикла MTProto не помечал сам `web` как `unhealthy`). Без `?scope=web` без активных каналов health возвращает 200 `idle`. Если активные каналы есть, но SyncJob ещё нет, в пределах 720 минут с запуска web или создания самого раннего активного канала возвращается 200 `initializing`; после этого 503 `sync job stale`. Перезапуск web начинает это окно ожидания заново. Health возвращает 503, если незавершённый цикл не обновлялся более 120 минут или при активных каналах с завершения последнего цикла прошло более 720 минут. Недоступная БД также даёт 503. **Свежий FAILED/PARTIAL может вернуть 200**: проверяйте lastSyncStatus и channelsFailed в теле. UI отдельно считает канал stale после 3 часов. Внутренний сервер worker (`:4001`) дополнительно отдаёт неаутентифицированный `GET /health -> 200` для встроенного Docker `HEALTHCHECK` (все маршруты `/internal/*` по-прежнему требуют Bearer-токен).

Для `RUNNING` health и worker отсчитывают время с `updatedAt` (при отсутствии поля с `startedAt`). Prisma обновляет метку при записи успеха или ошибки канала. Отдельного таймера нет. Если один канал или ожидание `FLOOD_WAIT` занимает больше порога без записи прогресса, цикл может быть признан зависшим.

При включённом cron и `COLLECT_ON_STARTUP=false` worker проверяет последний SyncJob. Если активные каналы есть, а задание устарело по настроенному порогу health (по умолчанию 720 минут после завершения или 120 минут без прогресса), он запускает один восстановительный сбор. При свежем задании worker ждёт следующего cron или ручного запроса кнопкой в UI / `POST /api/collect/run`; второй одновременный запуск получит 409. Проверяйте `result.successCount/errorCount`, затем `lastSyncStatus=COMPLETED` и `channelsFailed=0`. Сам ответ `success:true` не гарантирует успех всех каналов.

Если работающий worker пропустил один или несколько запусков основного cron, например после паузы хоста, событие `execution:missed` запускает один восстановительный сбор через общую очередь задач. Пока процесс не возобновился, health может показывать `sync job stale`. При полном перезапуске старое задание проверяется отдельно, поэтому пропущенные до запуска интервалы не вызывают серию отдельных сборов.

При остановке worker отклоняет новые задачи и ждёт до 30 секунд. Сборщик проверяет отмену между каналами, перед запросом страницы, обработкой сообщения и сохранением изображения. Текущий сетевой вызов может задержать остановку. Прерванный канал не получает ошибку и не учитывается как успешный. Уже записанные посты остаются в БД, а курсор не сдвигается. Следующий сбор повторно прочитает незаконченный диапазон. Если есть успешно собранные каналы, прерванный `SyncJob` получает `PARTIAL`, иначе `FAILED`. При таймауте worker пытается завершить запись задания перед отключением TelegramClient. Compose задаёт `stop_grace_period: 45s`.

Проверьте доступность главной, добавленного канала и последних метрик. Отсутствие демографии не обязательно ошибка запуска: задание недельное и требует canViewStats. Рекламные точки появляются отдельным cron в :15, если найдены подходящие isAd-посты. Ни демография, ни рекламный сбор не выполняются startup-триггером основного цикла.

## Восстановление ранее пустых статей

После обновления обоих образов утилита читает старые пустые посты по ID, даже если они уже вне последних 200 сообщений. N - внутренний ID канала TgMon. Сначала выполните проверку:

```bash
docker compose exec worker npx tsx scripts/backfill-articles.ts --channel-id=N
```

Проверьте `recoverable` и `unavailable`, затем выполните сохранение:

```bash
docker compose exec worker npx tsx scripts/backfill-articles.ts --channel-id=N --apply
```

Обновляются только пустые тексты статей, их рекламная классификация и упоминания. Миграций, пересоздания постов и изменения счётчиков нет. Для больших выборок используйте `--limit` и `--after-id` по [инструкции](../scripts/README.md#восстановление-текста-статей). Не все пустые сообщения являются статьями; обычные медиа без подписи не получат вымышленный текст.

Утилита не сбрасывает web-кэш. После записи дождитесь его истечения (метрики - 5 минут), вызовите штатный `POST /api/internal/invalidate-cache` с Bearer-токеном из защищённого окружения либо проверьте после следующего успешного основного сбора. Не вставляйте реальный токен в документацию или общий терминальный лог. Поиск `/api/posts/search` не кэшируется этим кэшем.

Повторный dry-run не должен вновь предлагать уже восстановленные статьи. Откройте публикацию в TgMon, проверьте полный текст и прокрутку на десктопной и мобильной ширине. Сохранённые AI-отчёты не переписываются; нужные отчёты создайте заново через UI.

## AI и настройки

Web шифрует сохранённый ключ OpenRouter с помощью AES-256-GCM. Все экземпляры web должны использовать один и тот же `COLLECT_API_TOKEN`. Храните секрет отдельно от дампов PostgreSQL. При восстановлении из резервной копии нужен секрет, действовавший на момент записи ключа.

После обновления всех экземпляров web откройте `/settings` под администратором и сохраните настройки. Поле ключа можно оставить пустым. До первого сохранения прежнее значение в БД остаётся открытым. Сохранение зашифрует его без миграции БД. Старые дампы по-прежнему содержат открытый ключ. Резервный `OPENROUTER_API_KEY` из окружения в БД не копируется.

Перед сменой `COLLECT_API_TOKEN` убедитесь, что ключ OpenRouter доступен для повторного ввода. После смены секрета войдите заново и сохраните ключ ещё раз. Если расшифровка невозможна, web пишет предупреждение без данных ключа и использует `OPENROUTER_API_KEY`. Без резерва AI недоступен. Сохранение модели или расписания не затирает повреждённую запись. При откате на версию без поддержки `enc:v1:` старый web не сможет использовать зашифрованный ключ.

Для генерации задайте ключ на `/settings` или OPENROUTER_API_KEY web-процессу. `callOpenRouter` использует сохранённую модель либо `z-ai/glm-5.3-flash`, JSON response format и стандартный timeout 60 секунд; для `post-analysis` и `post-studio/draft` используется timeout 150 секунд (`OPENROUTER_LONG_TIMEOUT_MS`), для `post-studio/transform` и scanner событий - 120 секунд (`OPENROUTER_EDIT_TIMEOUT_MS`), в пределах 180-секундного lease `AiProviderCall`. Перед извлечением событий Jev вызывается через OpenRouter Decisions API с тем же ключом и моделью `~typesafe/jev-latest`: до 2000 постов за запуск, до 10 постов за запрос, не более четырёх одновременных запросов, таймаут каждого 15 секунд, повтор при 429/529. При недоступности Jev сканер использует прежний отбор по ключевым словам и сообщает об этом в интерфейсе. Посты отправляются внешнему провайдеру при ручном сканировании. Фактическая доступность моделей зависит от провайдера. Сохранённые ключ и модель применяются к запросам OpenRouter. Jev использует сохранённый или резервный ключ и модель `~typesafe/jev-latest`. Кэш настроек живёт до 30 секунд в каждом web-процессе; сохранение сбрасывает кэш текущего процесса.

При заданном `EVENTS_SCAN_CRON` серверный worker проверяет через защищённый web API наличие ключа OpenRouter и запускает тот же сканер по расписанию. Это отдельная задача, её ошибка логируется и не останавливает сбор Telegram. В локальном режиме фоновый сканер выключен. Изменения схемы `eventsScannedAt` требуют применения миграции и генерации Prisma Client в web и worker; сам сканер не запускайте ради smoke-проверки, так как он обращается к внешним моделям и меняет `Event` в БД.

### Обновление «Афиши»

При изменении только страницы «Афиши» или отбора через Jev достаточно пересобрать web и пересоздать только его контейнер:

```bash
docker compose build web
docker compose up -d --no-deps --force-recreate web
docker compose ps
curl -i http://localhost:4000/
curl -i http://localhost:4000/api/health
```

В Windows PowerShell вместо `curl -i` используйте `curl.exe -i`. Если команда `docker` недоступна в WSL, выполните шаги Compose из PowerShell в `C:\TgMon`.

Загрузка изображений постов выполняется сборщиком worker. При изменении этого кода обновите образ worker. Для новой установки до запуска сервисов примените миграцию `20261016000000_add_post_images`; ранее собранные сообщения получат изображение только при повторном проходе сборщика по ним. `GET /api/posts/:id/image` читает сохранённые байты из БД.

Затем откройте `/events` и проверьте загрузку страницы. Кнопка «Сканировать события» запускает `POST /api/events/scan`, вызывает внешние модели и может создать `Event` и `EventMention` в БД; не используйте её как проверку доступности web. Ответ сканера содержит `selectionMode`: `jev` при отборе моделью, `keyword_fallback` при возврате к фильтру по словам и `no_candidates`, когда нет непустых постов. Интерфейс отдельно сообщает о fallback.

Порог основного признака 0.2 и веса дополнительных признаков пока не откалиброваны на размеченных постах TgMon. Jev передаёт в LLM неоднозначные посты и исключает только явные неанонсы. Оценки отдельных постов не сохраняются в БД; для предметной настройки потребуется отдельная выборка с проверенными вручную примерами.

## Зависимости и CI

Устанавливайте зависимости через `npm ci` по [lock-файлу](../package-lock.json). В [package.json](../package.json) для `next` закреплены `postcss@8.5.26` и `sharp@0.35.5`, для `@prisma/config` закреплены `deepmerge-ts@8.0.2` и `effect@3.22.1`. Последний заменяет уязвимый `effect@3.21.0`, который требует `@prisma/config@6.19.3`. При обновлении Prisma проверьте, можно ли убрать переопределение. Локальный `.env` в процессах `worker` и `auth` загружается нативным `process.loadEnvFile` Node.js 22 через `src/worker/env.ts` без пакета `dotenv` и без ошибки при отсутствии файла в Docker и CI. Для проверки используйте `npm audit`, `npm audit --omit=dev`, `npm test -- src/lib/__tests__/prisma-config-compatibility.test.ts` и `npx prisma generate`. CLI Prisma нужен в production-образе worker для `npm run prisma:migrate`.

После изменения зависимостей пересоздайте dev-сервисы с новыми анонимными томами. При долгой сборке лучше сначала выполнить `docker compose -f docker-compose.yml -f docker-compose.dev.yml build web worker`. Перед пересозданием worker проверьте `lastSyncStatus` в `/api/health` и дождитесь окончания активного сбора. Старые тома `/app/node_modules` могут скрыть пакеты из пересобранных образов. Команда также обновляет кэш `/app/.next`, сохраняя запущенную PostgreSQL и её том.

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build --no-deps --renew-anon-volumes web worker
```

CI использует Node 22. Проверки типов, линтер и `npm test` выполняются параллельно с отдельным заданием `integration-postgres`. После успеха обоих заданий запускается `npm run build`.

В `integration-postgres` после генерации Prisma Client и `npx prisma migrate deploy` на выделенной PostgreSQL 15 (`tgmon_ai87_test`) выполняется `npx vitest run .integration.test.ts --fileParallelism=false` с `RUN_DB_INTEGRATION_TESTS=true`. Vitest последовательно запускает все файлы `*.integration.test.ts`, включая проверки ниш и ревизий черновиков. Новый файл с таким суффиксом не нужно добавлять в workflow вручную.

[Тест упоминаний](../src/worker/__tests__/mentions-citation.integration.test.ts) проверяет суффикс `_ai87_test` в `DATABASE_URL` и фактическом имени БД до создания данных. Он проверяет дату и стабильность записей при повторном сборе, а также оба варианта индекса цитирования при ошибочной дате записи старого упоминания. Тест удаляет созданные каналы со связанными постами и упоминаниями в `finally`. Без флагов интеграционные тесты пропускаются.

При ограничениях запуска тестовых процессов можно проверить `npm test -- --maxWorkers=2`; это не меняет набор тестов. Workflow `ci.yml` срабатывает на push `main`/`VPS_Ready`, PR в `main` и вручную; отдельный workflow `.github/workflows/docker-publish.yml` на push `main`, тегах `v*` и ручном запуске собирает и публикует multi-stage `runner` Docker-образы `ghcr.io/liquidsyntes/tg_mons-web` и `ghcr.io/liquidsyntes/tg_mons-worker` в GHCR (без автоматического деплоя на OVH). Совместимость cron и Prisma config проверяется отдельными unit-тестами; результаты нужно получать текущим запуском, а не брать из старых отчётов.

### Модель предварительного отбора событий

`EVENT_DECISION_MODEL` для web принимает `~typesafe/jev-latest` (по умолчанию) или `google/gemini-decision-1`. Compose передаёт параметр web; при смене значения нужно пересоздать web. Используется существующий общий ключ OpenRouter. Модель генеративного извлечения задаётся прежними настройками AI и от этого параметра не зависит. Оба классификатора используют Decisions API. При ошибке сохраняется keyword fallback; production-повторы 429/529 прежние. Каскад двух моделей не включён. Результаты первоначального сравнения и offline-инструмент: [оценка афиши](../src/lib/events/eval-data/README.md).

### Применение учёта AI

Перед запуском кода #87 применить `npm run prisma:migrate` и сгенерировать Prisma-клиенты web/worker. В dev Compose код подключён bind mount, но Prisma-клиенты находятся в отдельных volumes node_modules: выполнить generate в обоих сервисах. Перезапуск БД не требуется. Новые лимиты доступны ADMIN в настройках использования AI, production-переменные окружения не добавлены.

Интеграционные тесты admission запускаются при `AI_OPERATIONS_INTEGRATION=1` или `RUN_DB_INTEGRATION_TESTS=true` и отдельной БД, имя которой заканчивается `_ai87_test`. Сначала применить миграции к этой тестовой БД, затем `npx vitest run src/lib/ai-operations/__tests__/store.integration.test.ts --fileParallelism=false`. Тесты очищают только журнал и настройки тестовой БД, обращение к рабочей БД запрещено проверкой имени. Они проверяют конкурентные транзакции и два отдельных Node-процесса, провайдер замокан. В `ci.yml` прогон выполняется автоматически в job `integration-postgres`; в обычных unit-прогонах без флагов тесты пропускаются.

### Сбор результатов контент-плана

После миграции `20261116050000_publication_performance` и `20261202213000_post_drafts` сгенерировать Prisma-клиенты web/worker. Обычный collector сохраняет контрольные точки всех собранных постов в окнах 24-26 и 48-50 часов, постепенно формируя базу сравнения. Связанные публикации из `PostDraft` и `UserSavedPost` дополнительно проверяются адресно в существующем часовом проходе ad-reach (минута 15) через TaskCoordinator, без нового cron. За проход выбирается до 500 кандидатов, запросы группируются по каналу пакетами до 100 сообщений. При большой очереди, выключенном cron или сетевых ошибках окно может быть пропущено; поздний результат не записывается как исторический.

Адресный сбор подтверждает удаление только по явному MessageEmpty; отсутствие сообщения/сетевая ошибка сами по себе не помечают пост удалённым. Ошибки контрольных точек изолированы от основного сбора. Исторические замеры остаются после 30-дневной очистки PostSnapshot.

Интеграционный тест `publication-performance.integration.test.ts` запускается при `PUBLICATION_PERFORMANCE_INTEGRATION=1` или `RUN_DB_INTEGRATION_TESTS=true` только на выделенной БД с суффиксом `_ai87_test` после применения миграций. Проверяет уникальность контрольной точки и SetNull без удаления референса/черновика. В `ci.yml` прогон выполняется автоматически в job `integration-postgres`; без флагов в обычном тестовом запуске тест пропускается.

### Наблюдаемость замеров публикаций (#90)

Применить миграции и обновить Prisma-клиенты web/worker. Scheduler и пакеты до 100 сообщений сохранены. Лимит 500 применяется после проверки активного доступа владельца карточки. Страница настроек «Состояние сбора» показывает последние 20 сохранённых адресных проходов; записи удаляются через 30 дней при следующем запуске. При ошибке хранения диагностики сбор продолжает работу. Незавершённая запись и отсутствие ответа Telegram не устанавливают причину пропуска и не доказывают удаление. Доказательство удаления адресным сбором по-прежнему требует MessageEmpty.

### Применение бюджетов AI (#93)

Применить `npm run prisma:migrate`, выполнить `npm run prisma:generate` в web и worker (в dev разные volumes node_modules), перезапустить эти сервисы для обновления Prisma-клиентов. БД перезапускать не требуется. Бюджеты отключены по умолчанию, платных проверочных вызовов не требуется.

Telegram-доставка включается ADMIN отдельно и использует только существующие TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID worker. Секреты и адрес чата в API не выдаются. Worker проверяет ожидающие уведомления каждые пять минут при включённом cron вне localMode. В локальном режиме внешняя доставка не запускается. Если cron отключён или отсутствует настройка Telegram, UI продолжает показывать уведомления, доставка ожидает. Перед реальным тестовым сообщением требуется разрешение.

PENDING означает ожидание; SENT доставлено; FAILED означает постоянный отказ; UNKNOWN означает захваченное уведомление с неопределённым исходом (включая перезапуск во время доставки). При подтверждённом HTTP 429/5xx повтор выполняется следующим проходом; сетевой обрыв автоматически не повторяется, поскольку Telegram sendMessage не обеспечивает идемпотентность. UNKNOWN требует проверки администратором, автоматический сброс этого состояния запрещён. Ошибка доставки не влияет на сохранённый результат AI.
