# Архитектура TgMon

Состояние реализации сверено **3 декабря 2026 года**. Источники: [Prisma-схема](../prisma/schema.prisma), [база данных](database.md), [worker](../src/worker/index.ts), [коллектор](../src/worker/collector.ts), [запросы метрик](../src/lib/metrics/queries.ts) и [Compose](../docker-compose.yml).

## 1. Контекст и контейнерная архитектура

```mermaid
flowchart TB
    subgraph Users["Пользователи (Браузер)"]
        Admin["Администратор (role = ADMIN)"]
        RegularUser["Пользователь (role = USER)"]
    end

    subgraph TgMon["Система TgMon (Docker Compose / Node.js 22)"]
        subgraph WebContainer["Контейнер Web App и REST API (:4000)"]
            MW["Middleware (Cookie v2/v1, Origin CSRF, Bearer)"]
            UI["Next.js 15 App Router UI (React 19, Recharts)"]
            API["Route Handlers (/api/channels, /stats, /posts, /analytics, /ai, /reports, /events, /alerts, /settings, /ops)"]
            Cache["In-memory Cache (metricsCache 5м, bestTimeCache 30м, AI config 30с)"]
        end

        subgraph WorkerContainer["Контейнер MTProto Worker (:4001)"]
            WServer["Внутренний HTTP-сервер (:4001, Bearer)"]
            Cron["Планировщики node-cron (Collect, Demographics, Ad Reach, Digest, Events Scan)"]
            Poller["BotPoller (long-polling getUpdates)"]
            Coord["TaskCoordinator (последовательная очередь задач)"]
            Collector["Сборщик teleproto (collector, fetcher, persister, retry-policy)"]
        end

        DB[("PostgreSQL 15 + pg_trgm (32 таблицы, Advisory Lock)")]
    end

    subgraph External["Внешние системы"]
        TG["Telegram MTProto API (TG_SESSION на сервере / TG_SESSION_LOCAL локально)"]
        Bot["Telegram Bot API (Алерты, дайджесты, команды и превью черновиков)"]
        OR["OpenRouter API (LLM z-ai/glm-5.3-flash + Jev ~typesafe/jev-latest)"]
    end

    Admin -->|"HTTPS"| MW
    RegularUser -->|"HTTPS"| MW
    MW --> UI
    MW --> API
    API <--> Cache
    API -->|"Prisma ORM"| DB
    API -->|"13 AI-маршрутов (отчёты, разбор постов, Студия) и скан событий"| OR
    API -->|"Безопасное личное превью черновиков (private)"| Bot
    API -->|"POST /collect, /channels/add (Bearer)"| WServer

    Cron --> Coord
    WServer --> Coord
    Poller -->|"Постановка /add через очередь"| Coord
    Coord --> Collector
    Collector -->|"MTProto TCP"| TG
    Collector -->|"Prisma ORM + pg_try_advisory_xact_lock"| DB
    Poller -->|"Prisma ORM + вызовы Bot API"| DB
    Collector -->|"POST /api/internal/invalidate-cache (Bearer)"| API
    Collector -->|"Уведомления AlertRule и дайджесты"| Bot
    Poller <-->|"Команды /start, /status, /digest, /channel, /add, /drafts, /preview, /events, /event, /dismiss"| Bot
```

Web и worker работают отдельными Node.js-процессами. Web передаёт добавление канала и ручной сбор в закрытый HTTP API worker на порту 4001 с Bearer-токеном; порт не публикуется из Compose. Только worker использует MTProto-сессию:
- На боевом сервере (`ovh-vps`) worker работает с серверной сессией `TG_SESSION` (`TgMon Server Worker`) и выполняет фоновый сбор по расписанию cron.
- Локально worker использует отдельную сессию `TG_SESSION_LOCAL` (`TgMon Local Dev`) при `--local` или `WORKER_LOCAL_MODE=true`. `npm run worker:local` отключает cron флагом `--no-cron`; `bash dev-web.sh` запускает dev Compose, где cron по умолчанию включён. Режим локальной сессии сам по себе расписания не отключает.

---

## 2. Слои приложения и компонентная схема

| Слой | Модули и ответственность |
| --- | --- |
| UI | `src/app/`, `src/components/`: страницы (включая `/help` и `HelpPopover`), интерактивные таблицы, графики, отчёты, медиакит PDF (`ChannelPdfTemplate.tsx`), сквозной выбор и разбор постов (`PostSelectionContext`, `PostSelectionTray`, `PostAnalysisModal`), адаптивная Студия поста на `/studio` (`StudioWorkspace, StudioEditor`, `TelegramHtmlPreview`), канбан-доска черновиков (`ContentPlanBoard.tsx`), креативы Ad Spy (`AdCreativesPanel.tsx`) и инфоповоды (`NewsjackingWidget.tsx`); главная и детализация загружают метрики через API |
| API | `src/app/api/`: чтение и управление каналами, мульти-сравнение, сделки `ad-placements`, статистика, инфоповоды (`/api/analytics/newsjacking`), AI (`13` маршрутов), явное сохранение `post-analysis` (`/api/reports/post-analysis`), учёт и бюджеты AI (`/api/admin/ai-usage`), события, анализ выбранных постов (`/api/posts/analyze`), закладки (`/api/posts/saved`), черновики Студии и личное превью (`/api/posts/drafts*`), сохранённые изображения постов, удаление отчётов, настройки, алерты, дайджест, health и экспорт |
| Метрики и Студия | `src/lib/metrics/queries.ts`, `aggregate.ts`, `calculate.ts`, `engagement.ts`, `adShare.ts`, `post-length.ts`, `post-anatomy.ts`, `subscriber-events.ts`, `ad-creatives.ts`, `content-plan.ts`, `newsjacking.ts` + `src/lib/metrics/newsjacking/*`; Студия автора: `post-drafts.ts`, `my-channel-voice.ts`, `telegram-post-limits.ts`, `telegram-preview.ts`, `ai-studio-prompts.ts`, `ai-operations/*`; публичные реэкспорты в `src/lib/metrics.ts`, `src/lib/compare.ts`, `src/lib/channel-pdf-report.ts` |
| Производные оценки | `ep.ts`, `scoring.ts`, `fraudDetector.ts` + `src/lib/fraud/*`, `src/lib/citations/*`, `adAttribution.ts`, `adReach.ts`, `pricing.ts`, `silenceDetector.ts`, `viralPosts.ts` |
| События и календарь | `src/lib/events/jev.ts`, `digest.ts`, `matching.ts`, `calendar.ts` (`.ics` и Google Calendar) |
| Уведомления, дайджест и бот | `src/lib/alerts/*`, `src/lib/digest.ts`, `src/lib/telegram.ts`, `src/lib/telegram-bot-commands.ts` + `src/lib/telegram-bot/*` |
| Сбор | `client.ts` -> `fetcher.ts` -> `collector.ts` -> `persister.ts`; текст в `message-content.ts`, реакции в `message-reactions.ts`, упоминания в `post-mentions.ts`, изображения в `post-image.ts`, сигналы в `fraud-evaluator.ts`, жизненный цикл SyncJob в `sync-jobs.ts`, ошибки в `retry-policy.ts` |
| Дополнительные задания и поллинг | `worker/demographics.ts`, `worker/ad-reach.ts`, `worker/bot-poller.ts` |
| Хранение и кэш | `prisma.ts`, `materialize.ts`, `cache.ts` (`TTLCache` с LRU-лимитом `maxEntries` и `pruneExpired()`) |

### Компонентная архитектура Web & API

```mermaid
flowchart TB
    subgraph Presentation["Слой представления (src/app, src/components)"]
        Pages["Страницы App Router (/, /channel/:id, /posts, /compare, /reports, /events, /settings, /help, /login)"]
        Widgets["Виджеты и студии (ChannelsTable, PostSelectionContext, PostAnalysisModal, StudioWorkspace, StudioEditor, TelegramHtmlPreview, ContentPlanBoard, AdCreativesPanel, NewsjackingWidget, EventCard)"]
    end

    subgraph Security["Контур безопасности и ролей"]
        Middleware["src/middleware.ts + src/lib/auth.ts (Проверка сессий v2/v1, роли ADMIN/USER, Origin CSRF)"]
        Scope["src/lib/users.ts + src/lib/user-channels.ts (Фильтрация по UserChannel, изоляция данных пользователя)"]
    end

    subgraph Routes["Маршруты API (src/app/api)"]
        StatsAPI["/api/stats/*, /api/channels/* и /api/analytics/newsjacking"]
        PostsAPI["/api/posts/search, /analyze, /saved, /drafts*, /advertisers"]
        AiAPI["/api/ai/* (13 маршрутов) + /api/reports/post-analysis"]
        EventsAPI["/api/events/* (Список, скан, скрытие)"]
        AdminOpsAPI["/api/settings, /api/admin/registrations, /api/admin/ai-usage, /api/ops/status, /api/alerts"]
    end

    subgraph Domain["Доменное ядро и аналитика (src/lib)"]
        MetricsEngine["metrics/* (queries, aggregate, calculate, post-length, post-anatomy, ad-creatives, content-plan, newsjacking), compare.ts"]
        StudioEngine["post-drafts.ts, my-channel-voice.ts, telegram-post-limits.ts, telegram-preview.ts"]
        ScoringEngine["ep.ts, scoring.ts, silenceDetector.ts, viralPosts.ts"]
        FraudCitation["fraud/* (6 эвристик + checkLowCitationGrowth), citations/*, adAttribution.ts, adReach.ts, pricing.ts"]
        EventsEngine["events/jev.ts, digest.ts, matching.ts, calendar.ts"]
        OpenRouterClient["openrouter.ts + ai-operations/* + ai-studio-prompts.ts + ai-reports.ts + ai-markdown.ts"]
        InMemCache["cache.ts (metricsCache, bestTimeCache)"]
    end

    Pages --> Widgets
    Widgets -->|"fetch JSON"| Middleware
    Middleware --> StatsAPI
    Middleware --> PostsAPI
    Middleware --> AiAPI
    Middleware --> EventsAPI
    Middleware --> AdminOpsAPI

    StatsAPI --> Scope
    PostsAPI --> Scope
    PostsAPI --> StudioEngine
    AiAPI --> Scope
    AiAPI --> StudioEngine
    EventsAPI --> Scope

    StatsAPI --> InMemCache
    StatsAPI --> MetricsEngine
    MetricsEngine --> ScoringEngine
    MetricsEngine --> FraudCitation
    PostsAPI --> FraudCitation
    PostsAPI --> MetricsEngine
    AiAPI --> MetricsEngine
    AiAPI --> OpenRouterClient
    EventsAPI --> EventsEngine
    EventsEngine --> OpenRouterClient
```

### Архитектура фонового Worker и координация задач

```mermaid
flowchart LR
    subgraph Triggers["Источники запуска"]
        HTTP["HTTP :4001 (/collect, /channels/add)"]
        CronCollect["Cron: COLLECT_CRON (0 * * * *)"]
        CronDemo["Cron: DEMOGRAPHICS_CRON (0 3 * * 0)"]
        CronAd["Cron: Ad Reach (15 * * * *)"]
        CronDigest["Cron: Digest (*/5 * * * *)"]
        CronEvents["Cron: EVENTS_SCAN_CRON (опционально)"]
        BotPoll["BotPoller (getUpdates, локально только при явном включении)"]
    end

    subgraph Queue["Координация (src/worker/task-coordinator.ts)"]
        TC["Последовательная очередь задач (1 активная задача MTProto в процессе)"]
        Lock["PostgreSQL Advisory Lock (захват SyncJob RUNNING)"]
    end

    subgraph Tasks["Обработчики задач"]
        MainCollect["runCollectCycle (collector.ts)"]
        Backfill["addAndBackfillChannel (collector.ts)"]
        DemoJob["collectAudienceDemographics (demographics.ts)"]
        AdJob["collectAdReachSnapshots (ad-reach.ts)"]
        DigestJob["runDailyDigestIfDue (digest.ts)"]
        EventsJob["POST /api/events/scan (через защищённый Web API)"]
        BotCommands["handleTelegramBotCommand (telegram-bot-commands.ts)"]
    end

    HTTP -->|"409 если main-collect уже идёт"| TC
    CronCollect -->|"в т.ч. execution:missed"| TC
    CronDemo --> TC
    CronAd --> TC
    BotPoll -->|"/add @username"| TC
    BotPoll -->|"Остальные команды БД/Bot API"| BotCommands

    TC --> MainCollect
    TC --> Backfill
    TC --> DemoJob
    TC --> AdJob

    MainCollect --> Lock
    CronDigest -->|"Прямой вызов БД + Bot API"| DigestJob
    CronEvents -->|"HTTP Bearer к Web"| EventsJob
```

`src/worker/task-coordinator.ts` ставит основной сбор, демографию, рекламный охват и первичный backfill (как из web, так и из команды `/add` Telegram-бота) в одну последовательную очередь. Повторный запрос основного сбора получает 409. Создание `SyncJob` сериализовано транзакционным advisory lock PostgreSQL. Под блокировкой worker переводит в `FAILED` задания `RUNNING`, у которых с `updatedAt` прошло больше `HEALTH_STUCK_THRESHOLD_MINUTES` (по умолчанию 120 минут). Любой оставшийся `RUNNING` блокирует второй запуск. При холодном старте с устаревшим последним `SyncJob` и пропущенных интервалах cron (`execution:missed`) запускается восстановительный цикл сбора.

При `SIGINT`/`SIGTERM` worker прекращает приём задач, останавливает `BotPoller`, ждёт активное задание до 30 секунд и отключает `TelegramClient`. Если остановка прервала обработку сообщений, сборщик возвращает число записанных постов без изменения `lastMessageId`, `lastCollectedAt` и позиции продолжения в памяти. Прерванный канал не увеличивает счётчики успешных каналов и ошибок. Подробности в [описании остановки и health](deployment.md#проверка-после-запуска).

Очередь действует в одном процессе worker. Для одновременного запуска нескольких worker демография и рекламный охват потребуют отдельной межпроцессной координации; штатный Compose запускает один worker.

---

## 3. Многопользовательская изоляция и модель данных

```mermaid
flowchart TB
    subgraph AuthModes["Способы аутентификации (/login и API)"]
        LoginPass["Логин + Пароль (PBKDF2-SHA256)"]
        TelegramOIDC["Telegram OIDC (вход и заявка)"]
        MasterKey["Мастер-ключ (COLLECT_API_TOKEN)"]
    end

    subgraph SessionTypes["Типы сессий и заголовков"]
        CookieV2["HttpOnly Cookie v2 (userId, role: ADMIN | USER, 12ч)"]
        CookieV1["HttpOnly Cookie v1 (резервный мастер-вход ADMIN)"]
        Bearer["Authorization: Bearer (межсервисный доступ worker <-> web)"]
    end

    Review["User.accessStatus: PENDING, ACTIVE, BLOCKED"]
    AdminDecision["ADMIN: одобрить, удалить заявку или заблокировать"]

    subgraph PersonalWorkspace["Персональное пространство пользователя (изоляция по userId)"]
        UC["UserChannel (список каналов, isMine, isFavorite, niche, tags, customAdPriceUah, customCpmUah)"]
        USP["UserSavedPost (лёгкие закладки 1:1 к Post)"]
        PD["PostDraft + PostDraftReference (черновики Студии, brief, revision, 0..5 референсов, publishedPostId)"]
        ADP["AdPlacement (рекламные закупки, бюджет и фактические вступления)"]
        AIR["AiReport (личная история отчётов, включая post_analysis; persona скрыт от USER)"]
        AR["AlertRule + AlertRuleFire + AlertRulePostFire (личные правила уведомлений)"]
        UDE["UserDismissedEvent (персонально скрытые карточки Афиши)"]
        UDigest["User.telegramChatId + telegramSub + digestEnabled + digestHour (личный дайджест, бот и превью)"]
    end

    subgraph SharedPool["Общий пул данных системы (собирается один раз для всех)"]
        Ch["Channel, Snapshot, ChannelMetricDaily, AudienceDemographics, FraudSignal"]
        Posts["Post, PostImage, PostSnapshot, PostEngagementHour, PostViewSnapshot, Mention"]
        Ev["Event, EventMention"]
        Sys["SystemSetting (зашифрованный ключ и модель OpenRouter, глобальный дайджест)"]
    end

    LoginPass --> CookieV2
    TelegramOIDC --> Review
    AdminDecision --> Review
    Review --> CookieV2
    MasterKey --> CookieV1
    MasterKey --> Bearer

    CookieV2 -->|"Только ACTIVE после проверки БД"| PersonalWorkspace
    PersonalWorkspace -->|"Чтение только подключённых каналов"| SharedPool
    CookieV1 -->|"Полный доступ ADMIN"| SharedPool
    CookieV1 -->|"Управление /settings и заявками"| Sys
```

Полная спецификация моделей PostgreSQL 15, типов полей, вторичных индексов, перечислений и каскадов приведена в документе [База данных и схема Prisma](database.md).

Схема `prisma/schema.prisma` включает **32 модели** и четыре перечисления (`AiOperationStatus`, `AiBudgetMode`, `SyncStatus` для заданий worker и `UserAccessStatus` для заявок и блокировок). Роль пользователя хранится строкой `User.role` (`ADMIN` или `USER`):

| Prisma-модель | Таблица | Назначение |
| --- | --- | --- |
| `User` | `users` | Учётные записи (`username`, необязательный `passwordHash`, `telegramSub`, `accessStatus`, `role`, настройки дайджеста) |
| `InviteCode` | `invite_codes` | Исторические коды; новая регистрация их не использует |
| `UserChannel` | `user_channels` | Персональные подписки пользователя на каналы (`isMine`, `isFavorite`, `niche`, `tags`, `customAdPriceUah`, `customCpmUah`, `isActive`); unique `(userId, channelId)` |
| `UserDismissedEvent` | `user_dismissed_events` | Персонально скрытые пользователем карточки событий; unique `(userId, eventId)` |
| `UserSavedPost` | `user_saved_posts` | Персональные лёгкие закладки `1:1` к `Post` с заметкой и обратной совместимостью привязки `publishedPostId`; unique `(userId, postId)` |
| `PostDraft` | `post_drafts` | Черновики Студии контент-плана для «Моего канала» (`title`, `draftText`, `brief`, `revision`, `targetFormat`, `variantsJson`, `plannedFor`, `status`, `publishedPostId`) |
| `PostDraftReference` | `post_draft_references` | M:N связь `PostDraft` с `0..5` референсными постами; unique `(draftId, postId)` |
| `Channel` | `channels` | Общий пул Telegram-каналов: идентификаторы, тип, ниша, статус и ошибки сбора |
| `Snapshot` | `snapshots` | История численности аудитории |
| `Post` | `posts` | Текущие счётчики, разбивка реакций (`reactionBreakdown`), формат (`contentType`), удаление рекламы (`deletedAt`, `deletedAfterHours`) и текст; unique `(channelId, messageId)` |
| `PostImage` | `post_images` | Компактное превью поста (фото до 150 КБ с резервом до 1 МБ, документ до 250 КБ); хранение 90 дней |
| `PostSnapshot` | `post_snapshots` | Нерегулярная история просмотров свежих постов для LTV |
| `PostEngagementHour` | `post_engagement_hours` | Почасовые приросты реакций и пересылок постов (для активности 48ч и ночного антифрода); unique `(postId, hourStart)` |
| `PostViewSnapshot` | `post_view_snapshots` | Рекламные контрольные точки (1, 12, 24, 48 часов); unique `(postId, hoursAfterPost)` |
| `Mention` | `mentions` | Ссылка из собранного поста на `username`/`tgId`/`targetMessageId`; target не является внешним ключом на Channel |
| `SyncJob` | `sync_jobs` | Начало, последнее обновление и завершение цикла, статус (`SyncStatus`), счётчики и краткая ошибка |
| `ChannelMetricDaily` | `channel_metrics_daily` | Дневные агрегаты UTC; unique `(channelId, date)` |
| `AudienceDemographics` | `audience_demographics` | Языковые доли, доля включённых уведомлений (`notificationsEnabledPercent`), дата снимка, nullable JSONB `countryBreakdown` |
| `AiReport` | `ai_reports` | Тип (11 видов отчётов, включая `post_analysis`) и строковый JSON-ответ LLM, необязательный `channelId` и `userId` владельца отчёта |
| `Event` | `events` | Мероприятия и события, извлечённые из публикаций Telegram |
| `EventMention` | `event_mentions` | Связи M:N событий с исходными постами; unique `(eventId, postId)` |
| `PostPerformanceCheckpoint` | `post_performance_checkpoints` | Долговременные просмотры в окнах 24/48 ч |
| `PublicationCollectionRun` | `publication_collection_runs` | Диагностические проходы адресных замеров публикаций (UUID, агрегаты, хранение 30 дней) |
| `AiOperation` | `ai_operations` | Идемпотентность и состояние AI-операции, временный результат |
| `AiProviderCall` | `ai_provider_calls` | Журнал попыток провайдера, токены и подтверждённая стоимость |
| `AiBudgetNotice` | `ai_budget_notices` | Фиксация пересечения порогов суточного/месячного бюджета AI и состояния доставки уведомлений |
| `SystemSetting` | `system_settings` | Запись `global` с общими настройками AI (`aiToken`, `aiModel`, лимиты, бюджеты) и полями глобального дайджеста |
| `AlertRule` | `alert_rules` | Глобальные и канальные правила Telegram-уведомлений (метрики, `keyword`, `viralPostMultiplier`) с привязкой `userId` |
| `AlertRuleFire` | `alert_rule_fires` | Время последней отправки и значение для пары «правило и канал» (24ч cooldown) |
| `AlertRulePostFire` | `alert_rule_post_fires` | Фиксация отправленных постовых алертов (`keyword` и `viralPostMultiplier`) для пары «правило и пост» |
| `FraudSignal` | `fraud_signals` | Тип (6 эвристик), значение, причина и время срабатывания эвристики |
| `AdPlacement` | `ad_placements` | Зафиксированные рекламные сделки пользователя (бюджет, формат, статус, `inviteLink`, `actualJoins`, связка с постом/донором) |

Миграции находятся в `prisma/migrations/`. См. [историю изменений схемы](database.md#миграции-и-версионирование-схемы). Примеры миграций:
- `20261202213000_post_drafts`: таблицы `post_drafts` и `post_draft_references` для Студии поста (с переносом активных карточек из `user_saved_posts`);
- `20261117090000_ai_budgets`: бюджеты AI в `system_settings`, enum `AiBudgetMode` и таблица `ai_budget_notices`;
- `20261116100000_publication_collection_runs`: диагностика проходов адресных замеров `publication_collection_runs`;
- `20261116050000_publication_performance`: связь контент-плана и контрольные точки;
- `20261116043000_ai_operations`: журнал AI и лимиты;
- `20261114063600_add_content_plan_to_saved_posts` – поля контент-плана (`status`, `planned_for`, `draft_text`) в таблице `user_saved_posts`;
- `20261114042500_add_post_deletion_tracking` – поля фиксации удаления рекламных постов (`deleted_at`, `deleted_after_hours`, `last_checked_at`) в таблице `posts`;
- `20261113053607_add_ad_placements` – таблица `ad_placements` для трекера рекламных закупок и расчёта фактического ROI/CPF;
- `20261028192148_add_telegram_registration` – статусы доступа и поля профиля Telegram OIDC в таблице `users`;
- `20261028155134_add_post_engagement_hour` – таблица почасовых приростов реакций и пересылок `post_engagement_hours`;
- `20261027092200_add_user_saved_posts` – таблица личных закладок `user_saved_posts`;
- `20261027081700_add_user_channel_tags` – массив персональных тегов `user_channels.tags`.

Схема включает `pg_trgm` и GIN-индекс текста постов. Отключение канала меняет `isActive`; физическое удаление использует каскады связей Prisma. `isMine` переносится транзакцией, но уникального ограничения в БД нет.

Web шифрует `SystemSetting.aiToken` до записи в PostgreSQL. В `src/lib/ai-config.ts` для AES-256-GCM используется SHA-256 от `tgmon-ai-token-v1:` и следующего за ним `COLLECT_API_TOKEN`, случайный IV длиной 12 байт и тег аутентификации длиной 16 байт. При сохранении без замены или очистки ключа API читает строку `global` с `FOR UPDATE` и шифрует прежнее открытое значение в той же транзакции. Так параллельное сохранение модели не вернёт заменённый или удалённый ключ. Правила выдачи маски и использования резерва описаны в [API](api-reference.md#настройки).

---

## 4. Основной цикл сбора, алертинга и антифрода

```mermaid
sequenceDiagram
    autonumber
    participant S as Очередь worker (cron / POST collect)
    participant C as runCollectCycle
    participant T as Telegram MTProto
    participant D as PostgreSQL
    participant B as Telegram Bot API
    participant W as Web Cache (/api/internal/invalidate-cache)

    S->>C: Запуск задачи main-collect
    C->>D: Транзакционный advisory lock и создание SyncJob (RUNNING)
    C->>C: Получить общий клиент или дождаться подключения
    loop Каждый активный канал (Channel.isActive = true)
        C->>T: Resolve и GetFullChannel (участники, название)
        opt Доступна численность аудитории
            C->>D: Запись Snapshot
        end
        C->>T: Свежая страница (1000 при первом сборе, 200 далее)
        loop До границы истории или лимита 2000 сообщений
            C->>T: Предыдущая страница по offsetId после проверки отмены
        end
        C->>C: Удалить дубли по ID и отсортировать до склейки альбомов
        loop Каждое сообщение
            break Получен сигнал остановки
                C->>D: Завершить SyncJob без сдвига курсора канала (PARTIAL или FAILED)
            end
            opt Частичная статья (richMessage.part = true)
                C->>T: getRichMessage с retry и timeout
            end
            C->>C: Разбор текста, реакций, формата, рекламы (detectAd) и упоминаний
            C->>D: Upsert Post и запись PostSnapshot по правилам сбора
            C->>D: Сравнить Mention и записать только при изменении состава или даты
            opt Подходящее фото или изображение-документ (не старше 90 дней)
                C->>T: Скачать компактное превью
                C->>D: Upsert PostImage
            end
        end
        alt Достигнута граница истории
            C->>D: Обновить lastMessageId и lastCollectedAt
        else Остался добор после лимита
            C->>C: Запомнить позицию продолжения в worker
        end
        C->>D: Обновить счётчики и updatedAt в SyncJob
        C->>D: materializeDailyMetrics(channelId, 30)
        C->>D: Проверка числовых AlertRule (резерв AlertRuleFire, cooldown 24ч)
        C->>D: Проверка постовых AlertRule (keyword и viralPostMultiplier, резерв AlertRulePostFire)
        opt Найдены сработавшие правила и настроен Bot API
            C->>B: Отправка уведомлений (в личный или системный chatId)
        end
        C->>D: Запуск 6 эвристик антифрода (fraud-evaluator.ts) и синхронизация FraudSignal
    end
    C->>D: Завершить SyncJob (COMPLETED / PARTIAL / FAILED)
    C->>D: Ротация PostSnapshot, PostEngagementHour, PostImage, Snapshot, FraudSignal и завершённых SyncJob
    C->>W: POST /api/internal/invalidate-cache (Bearer)
```

В пределах одного процесса [client.ts](../src/worker/client.ts) переиспользует подключённый MTProto-клиент. Параллельные вызовы `getTelegramClient()` ждут одну попытку подключения. При обрыве worker сначала убирает ссылку на прежний экземпляр и ждёт его очистки. В `teleproto` метод `destroy()` помечает клиент как завершённый для фонового цикла обновлений и вызывает `disconnect()`. При ошибке `connect()` worker очищает неудачный экземпляр и возвращает исходную ошибку всем ожидающим. Следующий вызов запускает новую попытку.

`disconnectTelegramClient()` дожидается текущего подключения и сбрасывает общий клиент. Новые запросы ждут завершения отключения. При `TelegramTimeoutError` сборщик использует этот же сброс перед подключением для следующего канала. Если восстановить соединение не удалось, цикл завершается с ошибкой.

1. Сборщик всегда начинает со свежей страницы, чтобы обновить счётчики уже известных постов. При первичном сборе он читает по 1000 сообщений до границы 30 дней от начала прохода включительно. В обычном режиме читает по 200 сообщений до ID, меньшего или равного положительному `Channel.lastMessageId`. Без такого ID обычный сбор ограничивается первой страницей.
   - Следующий `offsetId` равен минимальному ID страницы до фильтрации служебных сообщений. Пустая или неполная страница завершает чтение. Повторы по ID отбрасываются до сортировки и объединения альбомов. Если Telegram повторяет страницу без продвижения, сбор канала завершается ошибкой без сдвига курсора.
   - За проход одного канала worker запрашивает до 2000 сообщений. Если история не дочитана, он пишет предупреждение, обрабатывает полученные сообщения и только после успешной записи запоминает позицию продолжения в памяти процесса. `lastMessageId` и `lastCollectedAt` остаются прежними. Следующий проход в том же режиме снова обновляет свежую страницу, затем продолжает ниже сохранённого диапазона. При завершении добора курсор продвигается до верхней границы исходного пакета. Более новые сообщения проверяются в следующем цикле.
   - После перезапуска worker может перечитать уже сохранённые страницы. Уникальный ключ поста защищает от дублей. Пустой ответ сохраняет прежний ID. Ошибка запроса или отмена между страницами оставляет курсор без изменений. Остановка между страницами не учитывается как ошибка канала.
2. `FullChannel` даёт число участников. При изменении названия оно обновляется; отдельного суточного задания метаданных нет. Обычная ошибка `FullChannel` может оставить доступный fallback-счётчик, а таймаут и ошибки авторизации MTProto-сессии передаются выше.
3. После материализации worker оценивает включённые `AlertRule`:
   - для числовых метрик канала применяется cooldown 24 часа на пару «правило и канал» (`AlertRuleFire`);
   - для правил по ключевым словам (`metric = "keyword"`) и виральным постам (`metric = "viralPostMultiplier"`, превышение 30-дневной медианы просмотров в `threshold` раз при минимум 5 постах и ≥100 просмотрах) проверяются свежие посты за последние 24 часа, а отправка фиксируется однократно на пару «правило и пост» (`AlertRulePostFire`).
   - если у владельца правила задан `User.telegramChatId`, уведомление отправляется в его личный чат; иначе используется системный `TELEGRAM_CHAT_ID`. Ошибка уведомления не прерывает основной сбор.
4. Сообщения пакета обрабатываются по возрастанию `message.id`, а альбомы сводятся к корневому посту с тем же `groupedId` без затирания его текста, реакций, пересылок, типа контента и рекламного флага пустыми кадрами. Upsert обновляет известные счётчики, `reactionBreakdown` и текст, а `subscribersAtPublish` задаёт только при создании. Для backfill это число участников во время сбора.
5. Для постов не старше 72 часов с известными просмотрами создаётся `PostSnapshot` не чаще одного раза в 45 минут на пост. Снимки старше 30 дней удаляются ограниченными партиями в конце основного цикла. Сборщик и восстановление статей вызывают `syncPostMentions` внутри транзакции. При полном контенте сравниваются тип, имя цели, ID канала и сообщения, а также `Mention.createdAt` с `Post.publishedAt`. Порядок ссылок не важен. При расхождении набор заменяется, в том числе очищается после удаления ссылок. Для неполного альбома добавляются только недостающие цели с датой сохранённого поста альбома.
6. `postsAdded` увеличивается только при создании записи `Post`. Альбом учитывается один раз, обновления существующих постов дают 0. Если проверка наличия записи завершилась ошибкой, резервный upsert сохраняет пост с прибавкой 0.
7. Материализация пересчитывает 30 календарных UTC-дней; её ошибка логируется отдельно. Затем общий `try/catch` обрабатывает блок антифрода: сбой в нём может пропустить оставшиеся проверки канала, но не отменяет сбор. Сигналы обновляются в пределах текущих UTC-суток и удаляются из активного 30-дневного окна, когда соответствующая проверка перестаёт срабатывать. Те же два шага с изоляцией ошибок выполняются в `addChannelWithInitialBackfill` (`src/worker/add-channel.ts`) сразу после успешного первичного сбора, если worker не останавливается.
8. Для поста не старше 90 дней с подходящим медиа сборщик сохраняет одно компактное превью в `PostImage`: для фото выбирается наибольший вариант не крупнее 150 КБ (при отсутствии такого - наименьший допустимый до 1 МБ), для изображения-документа лимит 250 КБ. У альбома сохраняется первое доступное изображение связанного поста. Ошибка загрузки изображения логируется без отмены сбора постов. После штатного завершения цикла (без `signal.aborted`) независимые пакетные очистители удаляют устаревшие записи: `PostSnapshot` старше 30 дней, `PostEngagementHour` старше 7 дней, а также `PostImage`, `Snapshot` (с обязательным сохранением последнего снимка каждого канала), `FraudSignal` и завершённые `SyncJob` старше 90 дней.

`fetcher.ts` делает паузу 1000–1299 мс перед попыткой и до трёх попыток при `FLOOD_WAIT`. Ожидание - указанное Telegram время + 2 секунды + jitter до 1499 мс; экспоненциального backoff в этом коде нет. Это задержка на вызов, а не распределённый глобальный rate limiter.

### Статьи Telegram

Пакет `telegram` установлен как npm alias для `teleproto@1.229.0` (слой API 229), преемника GramJS. Импорты и формат `StringSession` сохранены. [Причины и последствия выбора](adr/0002-telegram-rich-messages.md). Старый слой 198 возвращал новые статьи как `MessageMediaUnsupported` без текста.

`message-content.ts` преобразует `richMessage` в обычный текст с абзацами через `Rich.toPlainText`: заголовки, списки, таблицы, цитаты и подписи медиа. Изображения внутри статей не извлекаются, OCR и воспроизведение оформления Telegram не выполняются. Отдельные фото постов сохраняет `post-image.ts`. Для `part=true` полный текст догружается через `getRichMessage` с существующими ограничением частоты, повторными попытками и таймаутом. Ошибка догрузки изолирована: счётчики поста сохраняются, прежние текст, рекламная классификация и упоминания не перезаписываются неполным результатом.

Полный текст сохраняется в существующее `Post.text`; миграция БД не нужна. Он доступен интерфейсу, поиску, рекламной классификации и новым AI-отчётам в пределах их существующих выборок и лимитов длины. Старые отчёты автоматически не пересчитываются. Восстановление пустых записей за пределами последних 200 сообщений описано в [инструкции утилиты](../scripts/README.md#восстановление-текста-статей).

### Ошибки основного цикла

`retry-policy.ts` увеличивает `consecutiveErrors` и отключает канал при достижении `CHANNEL_MAX_CONSECUTIVE_ERRORS` (по умолчанию 10). Ошибки авторизации самой MTProto-сессии (`isSessionAuthError`: `AUTH_KEY_UNREGISTERED`, `AUTH_KEY_DUPLICATED`, `SESSION_REVOKED`, `USER_DEACTIVATED`) изолируются и не увеличивают `consecutiveErrors`, предотвращая массовое ложное отключение каналов. Успех сбрасывает счётчик. Ошибки `fetchChannelMessages` и обязательной записи постов пробрасываются из `collectChannelData` до `updateChannelState`, чтобы сбой первого сбора сохранял `lastCollectedAt = null` для повторного 30-дневного бэкфилла, тогда как сбои необязательных операций (догрузки `richMessage`, разбора реакций и сохранения изображения поста) изолированы и только логируются.

---

## 5. Материализация, чтение API, кэш и гибридный антифрод

```mermaid
sequenceDiagram
    autonumber
    actor User as Пользователь (Браузер)
    participant UI as Next.js UI
    participant API as Web API (/api/stats/*)
    participant Cache as metricsCache (TTL 5м)
    participant DB as PostgreSQL
    participant Engine as Metrics & Fraud Engine

    User->>UI: Открытие дашборда (/) или страницы канала (/channel/:id)
    UI->>API: GET /api/stats/overview или /api/stats/channel/:id
    API->>Cache: Проверка кэша по ключу (с учётом userId)
    alt Кэш актуален
        Cache-->>API: Готовый JSON-ответ
    else Кэш пуст или истёк
        API->>DB: Загрузка доступных UserChannel, Channel, ChannelMetricDaily (30д), Post, Snapshot
        API->>DB: Загрузка входящих Mention по дате поста-донора (30д) и сохранённых FraudSignal (30д)
        API->>Engine: Выбор пути (Materialized при наличии ChannelMetricDaily, иначе Raw Fallback)
        API->>Engine: Расчёт ER, ERR, VR, CR, дельт, Content Score, EP, вирусных постов
        API->>Engine: getCitationIndicesForChannels() и runFraudAudit()
        Engine-->>API: Сводные метрики + citationIndex + fraudScore (0..100) + причины
        API->>Cache: Сохранение результата на 5 минут
    end
    API-->>UI: JSON-ответ
    UI-->>User: Отрисовка таблиц, графиков, RiskBadge и индикаторов цитирования
```

API предпочитает `ChannelMetricDaily`, если за период есть хотя бы одна строка; иначе использует сырые `Snapshot`/`Post`. Worker рассчитывает дневные агрегаты, web - сводные метрики, EP, Content Score, CI и динамический антифрод. Это не модель «worker только пишет сырые данные».

`metricsCache` живёт 5 минут, `bestTimeCache` - 30 минут. Кэш находится в памяти одного процесса. API добавления, `PATCH`/`DELETE` канала, ручного сбора и внутренней инвалидации очищают оба кэша. `PUT` избранного их не очищает. Перезапуск процесса очищает кэш; общего кэша между репликами нет.

В `finally` основного цикла worker отправляет запрос на `WEB_INTERNAL_URL` с `COLLECT_API_TOKEN`, если оба заданы. Сетевое исключение логируется; текущий caller не проверяет HTTP-статус ответа.

### Гибридный антифрод

Worker анализирует до 30 дневных строк и до 30 последних постов, сохраняет только сработавшие сигналы. При чтении `overview`/`detail` web загружает сигналы за 30 дней и вызывает чистую функцию `runFraudAudit`; сама она не читает БД. Сохранённый сигнал соответствующего типа имеет приоритет перед повторным вычислением этого типа.

При отсутствии сохранённых сигналов расчёт использует переданные данные. Overview передаёт посты за 7 дней и дневные метрики за 30 дней; detail - последние 20 постов (либо `recentPosts` при короткой выборке) и сырую историю аудитории выбранного периода. Даты упоминаний эти вызовы не передают, поэтому динамическая проверка скачков не эквивалентна фоновой. [Формулы и ограничения](analytics-formulas.md), [ADR](adr/0001-anti-fraud-detection-architecture.md).

---

## 6. Демография, рекламный охват и ежедневные дайджесты

- **Демография**: `DEMOGRAPHICS_CRON`, default `0 3 * * 0`; только активные `isMine` broadcast-каналы без успешного снимка с начала текущей недели (воскресенье 00:00 по часовому поясу процесса). Проверка `canViewStats`, вызовы `GetBroadcastStats`/`LoadAsyncGraph` в `statsDc`, разбор последней общей точки и доли включённых уведомлений (`notificationsEnabledPercent`). Ошибки изолированы от основного сбора. `countryBreakdown` остаётся SQL `NULL`.
- **Рекламный охват**: фиксированный cron `15 * * * *`, посты с `isAd: true`, `deletedAt: null` не старше 56 часов. Фильтра `channel.isActive` здесь нет. Проверяются отсутствующие точки 1/12/24/48 часов с допуском 5 минут до срока, обновляется `lastCheckedAt`. Все просроченные точки получают текущие просмотры; фактическое время хранится в `capturedAt`. Если канал ответил на `getMessages` без поста или вернул `Api.MessageEmpty`, пост идемпотентно помечается полями `deletedAt` и `deletedAfterHours`; сетевые ошибки, таймауты и `FLOOD_WAIT` изолируются и не приводят к ложному удалению.
- **Ежедневные Telegram-дайджесты**. Вне локального режима worker каждые 5 минут (`*/5 * * * *`) вызывает `runDailyDigestIfDue()`. Поле `lastDigestAt` защищает от повторной отправки в те же сутки UTC.
  1. Системный дайджест по всем активным каналам отправляется в `TELEGRAM_CHAT_ID` по расписанию из `SystemSetting`.
  2. Персональный дайджест по активным каналам пользователя отправляется в его `digestHour` (UTC) при включённом `digestEnabled` и корректном `telegramChatId`. Worker проверяет `accessStatus = ACTIVE` при выборке получателей и повторно при атомарном обновлении `lastDigestAt`. Если между проверками статус сменился на `BLOCKED` или `PENDING`, worker пропускает формирование и отправку сводки.
- **Интерактивный поллинг команд бота** (`src/worker/bot-poller.ts` + `src/lib/telegram-bot/`): при наличии `TELEGRAM_BOT_TOKEN` и включённом cron worker [запускает поллинг](deployment.md#интерактивные-команды-telegram-бота) локально только при `TELEGRAM_BOT_POLLING_ENABLED=true`, в production по умолчанию. Worker получает команды через `getUpdates`, авторизует чаты по `User.telegramChatId` (`ACTIVE`), резервно по `User.telegramSub` для приватных чатов (`chat.type === 'private'`) либо по системному `TELEGRAM_CHAT_ID` и обрабатывает `/start`, `/help`, `/status`, `/digest`, `/channel`, `/add`, приватные команды `/drafts` (`/plan`) и `/preview <id>` (`/draft <id>`), а также `/events` (`/afisha`), `/event <id>` и `/dismiss <id>` (`/hide <id>`). Ошибки сети и `409 Conflict` логируются с маскированием токена и не влияют на сбор MTProto. Отправка тестового превью из Студии (`src/lib/telegram-preview.ts`) идёт напрямую через Bot API в `web` строго в личный чат пользователя без MTProto и без fallback на `TELEGRAM_CHAT_ID`.
- Дополнительные задания не запускаются автоматически при старте: `COLLECT_ON_STARTUP` относится только к основному циклу.

Тепловые карты канала, почасовое распределение и рекомендация времени публикации используют `APP_TIMEZONE` (по умолчанию `Europe/Moscow`) независимо от часового пояса процесса. Cron по-прежнему использует часовой пояс Node.js-процесса; материализация использует UTC.

---

## 7. AI-отчёты и двухэтапный сканер событий («Афиша»)

### Пайплайн генерации AI-отчётов

```mermaid
flowchart LR
    subgraph ClientUI["Интерфейс пользователя"]
        ChPage["Страница канала (/channel/:id)"]
        Dash["Виджет трендов (/)"]
        PostsStudio["Поиск и PostAnalysisModal (/posts), Студия (/studio)"]
        CompPage["Сравнение (/compare)"]
        RepPage["Архив отчётов (/reports)"]
    end

    subgraph AIRoutes["13 маршрутов /api/ai/*"]
        R1["metrics-explainer, summary, super-report, audience, action-plan"]
        R2["compare, compare-reports"]
        R3["trends (все активные каналы за 48ч)"]
        R4["content-gap (Мой канал vs топ-60 постов конкурентов)"]
        R5["persona (только для role = ADMIN, 403 для USER)"]
        R6["post-analysis (1..5 постов, timeout 150с -> явное сохранение)"]
        R7["post-studio/draft (150с) и post-studio/transform (120с)"]
    end

    subgraph Execution["Выполнение, учёт и хранение"]
        Config["withAiOperation + getAiConfig (AiOperation / AiBudgetNotice -> OpenRouter)"]
        OR["OpenRouter API (z-ai/glm-5.3-flash)"]
        Save["saveAiReport / POST /api/reports/post-analysis -> ai_reports"]
        Export["Markdown / HTML экспорт (/api/reports/:id/export) и удаление"]
    end

    ChPage --> R1
    ChPage --> R4
    ChPage --> R5
    ChPage --> R6
    Dash --> R3
    Dash --> R4
    PostsStudio --> R6
    PostsStudio -->|"Генерация, диалог, правка поста или выделения"| R7
    CompPage --> R2
    RepPage --> R2

    R1 --> Config
    R2 --> Config
    R3 --> Config
    R4 --> Config
    R5 --> Config
    R6 --> Config
    R7 -->|"Проверка ввода и границ до резервирования"| Config

    Config --> OR
    OR -->|"Канальные и post-analysis (по кнопке)"| Save
    Save --> Export
```

AI-обработчики проходят единый контур резервирования, лимитов и UTC-бюджетов `withAiOperation` (`src/lib/ai-operations/`), формируют промпты из сохранённых данных и вызывают `callOpenRouter` (таймаут `60` с по умолчанию, `OPENROUTER_LONG_TIMEOUT_MS = 150` с для `post-analysis` и `post-studio/draft`, `OPENROUTER_EDIT_TIMEOUT_MS = 120` с для `post-studio/transform` - все в пределах 180-секундного lease `AiProviderCall`). Все 13 маршрутов описаны в [API](api-reference.md). Канальные отчёты сохраняются в `AiReport` автоматически через `saveAiReport`, `post-analysis` сохраняется только по явному действию через `POST /api/reports/post-analysis`, а Студия работает через `PostDraft`. Отчёт `persona` («Психологический портрет») защищён проверкой роли: он виден в UI и доступен на сервере только администратору (`role = 'ADMIN'`). Для анализа рыночных трендов (`/api/ai/trends`) берутся все активные каналы из списка пользователя за последние 48 часов, до 10 текстовых постов на канал. Для анализа упущенных тем конкурентов (`/api/ai/content-gap`) сопоставляются до 40 последних текстовых постов «Моего канала» и топ-60 наиболее эффективных постов активных конкурентов за выбранный период (по умолчанию 14 дней). При пересечении порогов бюджета AI создаётся `AiBudgetNotice` (`#93`).

### Двухэтапный пайплайн сканера событий и «Афиши»

```mermaid
flowchart TD
    Start["POST /api/events/scan из UI или EVENTS_SCAN_CRON"] --> Admission{"Резервирование events-scan"}
    Admission -->|"Свой ключ уже известен"| Replay["Ответ по состоянию операции"]
    Admission -->|"Свой активный скан"| Join["202 RUNNING, повтор через 2 секунды"]
    Admission -->|"Чужой активный скан"| Busy["409, Retry-After 15 без данных операции"]
    Admission -->|"Новая операция разрешена"| Fetch["Выборка до 2000 непроверенных постов за 14 дней (eventsScannedAt IS NULL)"]
    Fetch --> PreFilter["Предварительный отсев явных дайджестов и подборок (isLikelyEventDigestPost)"]
    PreFilter --> JevStage["Этап 1: OpenRouter Jev (~typesafe/jev-latest) - оценка признаков одного будущего анонса и условий участия"]
    JevStage -->|"Успех Jev"| Rank["Отсев score < 0.2 и дайджестов >= 0.8; ранжирование топ-100 кандидатов"]
    JevStage -->|"Ошибка Jev"| Fallback["Fallback: фильтр по ключевым словам (selectionMode = keyword_fallback)"]
    Rank --> LLMStage["Этап 2: Генеративная модель (z-ai/glm-5.3-flash, timeout 120с) - извлечение title, date, timeStr, organizer, prices"]
    Fallback --> LLMStage
    LLMStage --> Dedup["Сопоставление дублей (isSameEvent) и транзакционное слияние (mergeDuplicateEventsInDb)"]
    Dedup --> Persist["Сохранение Event + EventMention и отметка Post.eventsScannedAt"]
    Persist --> AfishaUI["Страница /events: пресеты дат, фильтр бесплатных, обложки из PostImage, экспорт в .ics и Google Календарь"]
```

`callOpenRouter` использует ключ и модель из `SystemSetting`, затем резервные `OPENROUTER_API_KEY` и `z-ai/glm-5.3-flash`. Jev использует тот же ключ и фиксированную модель `~typesafe/jev-latest`. Конфигурация кэшируется на 30 секунд в процессе web и сбрасывается при сохранении настроек в том же процессе. `DELETE /api/reports/:id` физически удаляет выбранный `AiReport`, после чего его страница и HTML-экспорт недоступны. Изображение для карточки «Афиши» выбирается из видимых упоминаний и выдаётся отдельным маршрутом `/api/posts/:id/image`, без передачи байтов в списке событий. На карточке события доступны скачивание `.ics` (RFC 5545) и добавление в Google Календарь (`src/lib/events/calendar.ts`).

---

## 8. Граница доступа и безопасность Middleware

Middleware (`src/middleware.ts`) проверяет `Bearer` для сервисных запросов либо подписанную `HttpOnly`-cookie Web UI (`v2` с `userId` и `role` либо `v1` при резервном мастер-входе). Для пользовательской cookie middleware в Node.js runtime дополнительно читает текущие роль и `User.accessStatus` из БД. `PENDING` видит только страницу ожидания, `BLOCKED` теряет доступ с действующей cookie. Сессия действует 12 часов и не содержит секретный ключ. Cookie-мутации требуют совпадающий `Origin`; `/api/internal/*` принимает только `Bearer`. Заявками управляет `ADMIN` через `/api/admin/registrations`; данные каналов, отчётов, алертов и скрытых событий изолированы по `userId`. [Эксплуатация](deployment.md).

## Учёт и резервирование AI (#87)

```mermaid
sequenceDiagram
    participant UI as Browser or Worker
    participant API as AI route wrapper
    participant DB as PostgreSQL
    participant AI as OpenRouter
    UI->>API: POST with Idempotency-Key
    API->>DB: Validate access and atomically reserve operation
    alt Existing operation
        DB-->>API: State or stored response
        API-->>UI: 202 or saved result
    else Another actor is scanning events and this request starts a scan
        DB-->>API: Scan already running
        API-->>UI: 409 with Retry-After 15
    else New operation
        API->>DB: Reserve each provider call under global limit
        API->>AI: Request outside transaction
        AI-->>API: Body and optional usage
        API->>DB: Record call and operation result
        API-->>UI: Result
    end
```

Транзакционный advisory lock `870001` сериализует короткие admission-транзакции между web-процессами. HTTP не выполняется под блокировкой. AsyncLocalStorage передаёт ID операции внутренним вызовам без изменения возвращаемой строки `callOpenRouter`. Вызов провайдера без контекста отклоняется; автономный eval CLI остаётся отдельным экспериментальным инструментом и не учитывается в журнале приложения.

Для `events-scan` выборки постов разных инициаторов могут пересекаться. Под той же блокировкой `reserveOperation` проверяет собственный ключ и активный скан инициатора, затем наличие чужого скана в состоянии `RUNNING` до проверки лимитов и создания записи. При конфликте обработчик не читает посты и не вызывает Jev или OpenRouter. Worker при 202 и 409 пишет информационное сообщение и пропускает цикл.

Lease операции 120 секунд продлевается каждые 30 секунд. Lease HTTP-вызова 180 секунд. Просроченные записи переводятся в UNKNOWN при следующем резервировании; платный запрос не восстанавливается автоматически. Завершение обновляет только RUNNING, чтобы поздний ответ не воскресил просроченную операцию. Локальное ограничение параллелизма не гарантирует отмену запроса на стороне провайдера после сетевого таймаута.

Успешный ответ операции хранится для повторной выдачи 7 дней. Если сохранение AiReport не удалось, ответ остаётся в операции, а заголовок `X-AI-Report-Saved: false` сигнализирует о сбое архива. Сбой журнала после отправки запроса даёт неопределённый исход, а не автоматическую повторную генерацию.
