# База данных и схема Prisma

Сверено с [schema.prisma](../prisma/schema.prisma) **3 декабря 2026 года**. СУБД проекта: **PostgreSQL 15** с расширением `pg_trgm`. SQLite кодовой базой не поддерживается.

## Общие сведения и требования к СУБД

- **СУБД:** PostgreSQL 15+ (официальный образ `postgres:15` в `docker-compose.yml`).
- **ORM:** Prisma Client (`prisma-client-js`) с генератором расширений PostgreSQL (`previewFeatures = ["postgresqlExtensions"]`).
- **Расширение `pg_trgm`:** активировано в `datasource` схемы (`extensions = [pg_trgm]`). Обеспечивает поддержку GIN-индекса на триграммах (`gin_trgm_ops`) по полю `Post.text` для эффективного поиска подстрок и поиска похожих текстов в Telegram-публикациях.
- **Несовместимость с SQLite:**
  - Провайдер схемы строго зафиксирован: `provider = "postgresql"`.
  - Использование специфических типов PostgreSQL: `DateTime @db.Date` для календарных дней метрик, `Json` (PostgreSQL `jsonb`) для хранения распределения демографии (`AudienceDemographics.languageBreakdown`, `countryBreakdown`), разбивки реакций (`Post.reactionBreakdown`) и цен мероприятий (`Event.prices`).
  - Поддержка триграммных GIN-индексов PostgreSQL (`@@index([text(ops: raw("gin_trgm_ops"))], type: Gin)`).
  - Попытка переключения на SQLite приведёт к ошибкам валидации схемы Prisma и отсутствию необходимых расширений.

## Перечисления (Enums)

### `UserAccessStatus`
Статус доступа: `PENDING` ожидает решения администратора, `ACTIVE` имеет доступ, `BLOCKED` не может войти или подать новую заявку с тем же Telegram-аккаунтом. Существующие пользователи получили `ACTIVE` через значение по умолчанию миграции.

### `SyncStatus`
Определяет статус выполнения фонового цикла сбора данных в модели `SyncJob`:

| Значение | Описание |
|---|---|
| `RUNNING` | Фоновый цикл сбора выполняется в данный момент |
| `COMPLETED` | Сбор данных успешно завершён для всех активных каналов |
| `PARTIAL` | Цикл сбора завершён, но сбор для одного или нескольких каналов завершился с ошибкой |
| `FAILED` | Критический сбой всего цикла сбора (например, потеря связи с Telegram MTProto или ошибка БД) |

### `AiBudgetMode`
Режим реагирования на превышение суточного или месячного бюджета AI в `SystemSetting`: `WARN` (предупреждение без блокировки) или `BLOCK` (ограничение новых платных вызовов).

### `AiOperationStatus`
Состояние идемпотентной AI-операции (`AiOperation`) и попытки провайдера (`AiProviderCall`): `RUNNING`, `SUCCEEDED`, `FAILED`, `UNKNOWN`.

## ER-диаграмма схемы базы данных (32 модели)

```mermaid
erDiagram
    Post ||--o{ PostPerformanceCheckpoint : "контрольные точки"
    Post |o--o{ UserSavedPost : "фактическая публикация SetNull"
    Post |o--o{ PostDraft : "фактическая публикация SetNull"
    PostDraft ||--o{ PostDraftVersion : "история версий (Cascade)"
    PostDraft ||--o{ PostDraftReference : "референсы черновика (Cascade)"
    Post ||--o{ PostDraftReference : "упомянут как референс (Cascade)"
    User ||--o{ PostDraft : "черновики студии (Cascade)"
    Channel |o--o{ PostDraft : "целевой канал SetNull"
    AiOperation ||--o{ AiProviderCall : "запросы провайдеру (Cascade)"
    User ||--o{ UserChannel : "подписки (Cascade)"
    User ||--o{ AiReport : "отчёты (Cascade)"
    User ||--o{ AlertRule : "правила (Cascade)"
    User ||--o{ UserDismissedEvent : "скрытые события (Cascade)"
    User ||--o{ UserSavedPost : "закладки постов (Cascade)"
    User ||--o{ AdPlacement : "рекламные закупки (Cascade)"
    User ||--o{ InviteCode : "создал инвайты (Cascade)"
    User |o--o| InviteCode : "использовал инвайт (SetNull)"

    Channel ||--o{ UserChannel : "участники пула (Cascade)"
    Channel ||--o{ Snapshot : "история подписчиков (Cascade)"
    Channel ||--o{ ChannelMetricDaily : "дневные агрегаты (Cascade)"
    Channel ||--o{ AudienceDemographics : "демография (Cascade)"
    Channel ||--o{ FraudSignal : "антифрод-сигналы (Cascade)"
    Channel ||--o{ Post : "публикации (Cascade)"
    Channel ||--o{ PostEngagementHour : "почасовая активность постов (Cascade)"
    Channel ||--o{ Mention : "исходящие упоминания (Cascade)"
    Channel |o--o{ AiReport : "канальные отчёты (SetNull)"
    Channel ||--o{ AlertRule : "канальные правила (Cascade)"
    Channel ||--o{ AlertRuleFire : "cooldown правил (Cascade)"
    Channel ||--o{ AdPlacement : "цель или донор закупки (Cascade)"

    Post ||--o| PostImage : "превью до 150 КБ / 250 КБ (Cascade)"
    Post ||--o{ PostSnapshot : "замеры LTV 72ч (Cascade)"
    Post ||--o{ PostEngagementHour : "прирост реакций и пересылок (Cascade)"
    Post ||--o{ PostViewSnapshot : "точки охвата рекламы (Cascade)"
    Post ||--o{ Mention : "ссылки в посте (Cascade)"
    Post ||--o{ EventMention : "связь с афишей (Cascade)"
    Post ||--o{ AlertRulePostFire : "срабатывания по постам (Cascade)"
    Post ||--o{ UserSavedPost : "персональные закладки (Cascade)"
    Post |o--o{ AdPlacement : "связанный пост (SetNull)"

    Event ||--o{ EventMention : "упоминания в постах (Cascade)"
    Event ||--o{ UserDismissedEvent : "персональные скрытия (Cascade)"

    AlertRule ||--o{ AlertRuleFire : "история по каналам (Cascade)"
    AlertRule ||--o{ AlertRulePostFire : "история по постам (Cascade)"

    User {
        int id PK
        string username UK
        string role "ADMIN | USER"
        string telegram_sub UK
        string access_status "PENDING | ACTIVE | BLOCKED"
        string telegram_chat_id
        boolean digest_enabled
        int digest_hour
    }
    InviteCode {
        int id PK
        string code UK
        int created_by_id FK
        int used_by_id FK
    }
    UserChannel {
        int id PK
        int user_id FK
        int channel_id FK
        boolean is_mine
        boolean is_favorite
        string niche
        text_array tags
        int custom_ad_price_uah
        int custom_cpm_uah
        boolean is_active
    }
    Channel {
        int id PK
        string username UK
        bigint tgId UK
        string title
        string type "channel | group"
        boolean isActive
    }
    Post {
        int id PK
        int channel_id FK
        bigint message_id
        datetime published_at
        int views
        jsonb reaction_breakdown
        boolean is_ad
        string content_type
        datetime deleted_at
        int deleted_after_hours
    }
    Event {
        int id PK
        string title
        datetime date
        string timeStr
        jsonb prices
    }
    AlertRule {
        int id PK
        int user_id FK
        int channel_id FK
        string metric
        float threshold
        string keyword_query
    }
    AiReport {
        int id PK
        int user_id FK
        int channel_id FK
        string type
    }
    AdPlacement {
        int id PK
        int user_id FK
        int target_channel_id FK
        int donor_channel_id FK
        int post_id FK
        int price_amount
        string status "planned | active | completed | cancelled"
    }
    SyncJob {
        int id PK
        SyncStatus status
        datetime startedAt
        datetime updatedAt
        datetime endedAt
    }
    SystemSetting {
        string id PK
        AiBudgetMode aiBudgetMode
        string aiModel
    }
    AiBudgetNotice {
        string id PK
        string period
        datetime periodStart
        int threshold
    }
    PublicationCollectionRun {
        string id PK
        string status
        datetime startedAt
    }
```

## Сводная таблица моделей

Схема содержит **30 моделей**, сопоставленные с таблицами PostgreSQL через атрибут `@@map`:

| Модель | Таблица (`@@map`) | Первичный ключ | Уникальные ключи / Индексы | Связи и каскады | Назначение |
|---|---|---|---|---|---|
| `PostPerformanceCheckpoint` | `post_performance_checkpoints` | Int autoincrement | unique postId/hoursAfterPost | Post Cascade | Долговременные контрольные точки 24/48 ч |
| `PublicationCollectionRun` | `publication_collection_runs` | `id` (String, uuid) | `@@index([startedAt])` | Нет внешних связей | Диагностика проходов адресных замеров публикаций; хранение 30 дней |
| `AiOperation` | `ai_operations` | `id` (String, cuid) | unique actor/kind/key; actor/createdAt; status/expiresAt | 1:N AiProviderCall | Идемпотентность, состояние и временный результат операции |
| `AiProviderCall` | `ai_provider_calls` | `id` (String, cuid) | operationId/startedAt; startedAt/model; status/expiresAt | operation -> AiOperation (Cascade) | Попытки провайдера, токены и подтверждённая стоимость |
| `AiBudgetNotice` | `ai_budget_notices` | `id` (String, cuid) | `@@unique([period, periodStart, configuration, threshold])` | Нет внешних связей | Уведомления о достижении порогов суточного/месячного бюджета AI |
| `User` | `users` | `id` (Int, autoincrement) | `@unique username`<br>`@unique telegramSub` | Связи 1:N с `UserChannel`, `AiReport`, `AlertRule`, `UserDismissedEvent`, `UserSavedPost`, `AdPlacement`, `InviteCode` | Учётные записи с ролями `ADMIN`/`USER`, статусом доступа и необязательной привязкой Telegram; пароль может отсутствовать |
| `InviteCode` | `invite_codes` | `id` (Int, autoincrement) | `@unique code`<br>`@unique usedById`<br>`@@index([createdById])` | `createdBy` -> `User` (`Cascade`)<br>`usedBy` -> `User?` (`SetNull`) | Исторические инвайты сохранены; новая регистрация их не использует |
| `UserChannel` | `user_channels` | `id` (Int, autoincrement) | `@@unique([userId, channelId])`<br>`@@index([userId])`<br>`@@index([channelId])` | `user` -> `User` (`Cascade`)<br>`channel` -> `Channel` (`Cascade`) | Персональная подписка пользователя на канал из общего пула (`isMine`, `isFavorite`, `niche`, `tags`, `isActive`), необязательные `customAdPriceUah` и `customCpmUah` в гривнах |
| `UserDismissedEvent` | `user_dismissed_events` | `id` (Int, autoincrement) | `@@unique([userId, eventId])`<br>`@@index([userId])`<br>`@@index([eventId])` | `user` -> `User` (`Cascade`)<br>`event` -> `Event` (`Cascade`) | Индивидуальное скрытие мероприятий из «Афиши» для конкретного пользователя |
| `UserSavedPost` | `user_saved_posts` | `id` (Int, autoincrement) | `@@unique([userId, postId])`<br>`@@index([userId, createdAt])`<br>`@@index([userId, status])` | `user` -> `User` (`Cascade`)<br>`post` -> `Post` (`Cascade`) | Личные закладки, заметки и карточки контент-плана пользователя |
| `Channel` | `channels` | `id` (Int, autoincrement) | `@unique username`<br>`@unique tgId` | Связи 1:N со всеми дочерними сущностями (`onDelete: Cascade`), включая `userChannels`, `postEngagementHours`, `adPlacementsTarget` и `adPlacementsDonor` | Telegram-каналы и группы, отслеживаемые системой, флаги и метаданные |
| `Snapshot` | `snapshots` | `id` (Int, autoincrement) | `@@index([channelId, collectedAt])` | `channel` -> `Channel` (`Cascade`) | Временные снимки численности аудитории (подписчиков) канала; хранение 90 дней с сохранением последнего снимка каждого канала |
| `Post` | `posts` | `id` (Int, autoincrement) | `@@unique([channelId, messageId])`<br>`@@index([channelId, groupedId])`<br>`@@index([channelId, publishedAt])`<br>`@@index([channelId, contentType])`<br>`@@index([eventsScannedAt, publishedAt])`<br>`@@index([text], type: Gin)` | `channel` -> `Channel` (`Cascade`)<br>Дочерние: `mentions`, `snapshots`, `viewSnapshots`, `engagementHours`, `eventMentions`, `image`, `alertRulePostFires`, `savedByUsers` (`Cascade`), `adPlacements` (`SetNull`) | Собранные публикации Telegram: просмотры, реакции, репосты, удаления и текст |
| `PostImage` | `post_images` | `postId` (Int) | Нет | `post` -> `Post` (`Cascade`) | Компактное превью публикации (фото до 150 КБ с резервом до 1 МБ, документ до 250 КБ); хранение 90 дней |
| `PostSnapshot` | `post_snapshots` | `id` (Int, autoincrement) | `@@index([postId, collectedAt])` | `post` -> `Post` (`Cascade`) | Снимки просмотров первых 72 часов для LTV; удаляются после 30 дней хранения |
| `PostEngagementHour` | `post_engagement_hours` | `id` (Int, autoincrement) | `@@unique([postId, hourStart])`<br>`@@index([channelId, hourStart])`<br>`@@index([hourStart])` | `channel` -> `Channel` (`Cascade`)<br>`post` -> `Post` (`Cascade`) | Положительные изменения реакций и пересылок, замеченные worker в UTC-часе; хранение 7 дней |
| `PostViewSnapshot` | `post_view_snapshots` | `id` (Int, autoincrement) | `@@unique([postId, hoursAfterPost])`<br>`@@index([postId])` | `post` -> `Post` (`Cascade`) | Контрольные точки просмотров рекламных постов (1, 12, 24, 48 часов) для оценки рекламного охвата |
| `AdPlacement` | `ad_placements` | `id` (Int, autoincrement) | `@@index([userId, targetChannelId])`<br>`@@index([userId, donorChannelId])`<br>`@@index([targetChannelId])`<br>`@@index([donorChannelId])`<br>`@@index([postId])` | `user` -> `User?` (`Cascade`)<br>`targetChannel` / `donorChannel` -> `Channel` (`Cascade`)<br>`post` -> `Post?` (`SetNull`) | Зафиксированные пользователем рекламные сделки: бюджет, формат (`1/24`, `2/48`), статус, `inviteLink` и фактические вступления |
| `Mention` | `mentions` | `id` (Int, autoincrement) | `@@index([sourcePostId])`<br>`@@index([sourceChannelId])`<br>`@@index([targetUsername])`<br>`@@index([targetTgId, createdAt])` | `sourcePost` -> `Post` (`Cascade`)<br>`sourceChannel` -> `Channel` (`Cascade`) | Упоминания и репосты других каналов, найденные в собранных постах (без FK на целевой канал) |
| `SyncJob` | `sync_jobs` | `id` (Int, autoincrement) | - | Нет внешних связей | История и аудит запусков циклов сбора данных: статус `SyncStatus`, счётчики, длительность; завершённые хранятся 90 дней |
| `ChannelMetricDaily` | `channel_metrics_daily` | `id` (Int, autoincrement) | `@@unique([channelId, date])`<br>`@@index([date])` | `channel` -> `Channel` (`Cascade`) | Материализованные суточные агрегаты метрик канала (UTC) для быстрых аналитических выборок |
| `AudienceDemographics` | `audience_demographics` | `id` (Int, autoincrement) | `@@index([channelId, capturedAt])` | `channel` -> `Channel` (`Cascade`) | Снимки языкового и географического распределения аудитории канала |
| `AiReport` | `ai_reports` | `id` (Int, autoincrement) | `@@index([userId, createdAt])`<br>`@@index([channelId, createdAt])` | `user` -> `User?` (`Cascade`)<br>`channel` -> `Channel?` (`SetNull`) | Сохранённые аналитические отчёты, сгенерированные LLM через OpenRouter |
| `Event` | `events` | `id` (Int, autoincrement) | – | Дочерние: `mentions` (`EventMention[]`, `Cascade`), `dismissedByUsers` (`UserDismissedEvent[]`, `Cascade`) | Мероприятия и события, извлечённые из публикаций Telegram |
| `EventMention` | `event_mentions` | `id` (Int, autoincrement) | `@@unique([eventId, postId])`<br>`@@index([eventId])`<br>`@@index([postId])` | `event` -> `Event` (`Cascade`)<br>`post` -> `Post` (`Cascade`) | Связь M:N между мероприятиями (`Event`) и постами (`Post`), где они упомянуты |
| `SystemSetting` | `system_settings` | `id` (String, default "global") | Нет | Нет внешних связей | Глобальная конфигурация AI-провайдера, модели, токена и настроек Telegram-дайджеста |
| `AlertRule` | `alert_rules` | `id` (Int, autoincrement) | `@@index([userId])`<br>`@@index([channelId])` | `user` -> `User?` (`Cascade`)<br>`channel` -> `Channel?` (`Cascade`) | Правила мониторинга и алертинга по метрикам канала, ключевым словам и виральным постам |
| `AlertRuleFire` | `alert_rule_fires` | `id` (Int, autoincrement) | `@@unique([ruleId, channelId])`<br>`@@index([channelId])` | `rule` -> `AlertRule` (`Cascade`)<br>`channel` -> `Channel` (`Cascade`) | Состояние cooldown для пары «правило и канал» |
| `AlertRulePostFire` | `alert_rule_post_fires` | `id` (Int, autoincrement) | `@@unique([ruleId, postId])`<br>`@@index([postId])` | `rule` -> `AlertRule` (`Cascade`)<br>`post` -> `Post` (`Cascade`) | Фиксация отправленных уведомлений по ключевым словам и виральным постам для пары «правило и пост» |
| `FraudSignal` | `fraud_signals` | `id` (Int, autoincrement) | `@@index([channelId, detectedAt])` | `channel` -> `Channel` (`Cascade`) | Зафиксированные 6 эвристиками факты подозрительной активности (накрутка подписчиков, реакций, просмотров, ночной бот-трафик); хранение 90 дней |

---

## Детальная спецификация моделей и полей

### 1. Модели многопользовательского доступа (`User`, `InviteCode`, `UserChannel`, `UserDismissedEvent`)

#### `User` (`users`)
Учётные записи пользователей системы и персональные настройки ежедневного дайджеста.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `username` | `String` | `username` | Нет | – | Уникальный внутренний логин; для Telegram-аккаунта формируется из `sub` |
| `passwordHash` | `String` | `password_hash` | Да | – | PBKDF2-SHA256 хеш для прежних парольных аккаунтов |
| `role` | `String` | `role` | Нет | `"USER"` | Роль доступа: `"ADMIN"` или `"USER"` |
| `accessStatus` | `UserAccessStatus` | `access_status` | Нет | `ACTIVE` | Ожидание, активный доступ или блокировка |
| `telegramSub` | `String` | `telegram_sub` | Да | – | Уникальный постоянный идентификатор Telegram OIDC |
| `telegramName` | `String` | `telegram_name` | Да | – | Имя профиля на момент последнего входа |
| `telegramUsername` | `String` | `telegram_username` | Да | – | Публичный Telegram username, может измениться |
| `telegramPhotoUrl` | `String` | `telegram_photo_url` | Да | – | Адрес фото профиля, если предоставлен |
| `reviewedAt` | `DateTime` | `reviewed_at` | Да | – | Время решения администратора |
| `telegramChatId` | `String` | `telegram_chat_id` | Да | – | Персональный Telegram Chat ID для алертов и личного дайджеста |
| `digestEnabled` | `Boolean` | `digest_enabled` | Нет | `false` | Включён ли ежедневный персональный дайджест |
| `digestHour` | `Int` | `digest_hour` | Нет | `9` | Час отправки персонального дайджеста (0..23 UTC) |
| `lastDigestAt` | `DateTime` | `last_digest_at` | Да | – | Время последней успешной отправки личного дайджеста |
| `createdAt` | `DateTime` | `created_at` | Нет | `now()` | Время регистрации аккаунта |

#### `InviteCode` (`invite_codes`)
Исторические одноразовые инвайт-коды. Маршруты их выдачи и регистрации обычных пользователей по ним больше не работают; таблица оставлена без удаления данных.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `code` | `String` | `code` | Нет | – | Уникальный код приглашения (`TGMON-...`) |
| `createdById` | `Int` | `created_by_id` | Нет | – | Внешний ключ на создателя `User.id` (`onDelete: Cascade`) |
| `usedById` | `Int` | `used_by_id` | Да | – | Уникальный внешний ключ на зарегистрированного `User.id` (`onDelete: SetNull`) |
| `usedAt` | `DateTime` | `used_at` | Да | – | Время погашения инвайт-кода |
| `expiresAt` | `DateTime` | `expires_at` | Да | – | Необязательный срок действия инвайта |
| `createdAt` | `DateTime` | `created_at` | Нет | `now()` | Время генерации кода |

#### `UserChannel` (`user_channels`)
Персональная подписка пользователя на канал из общего пула `Channel`. Уникальный индекс `@@unique([userId, channelId])`.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `userId` | `Int` | `user_id` | Нет | – | Внешний ключ на `User.id` (`onDelete: Cascade`) |
| `channelId` | `Int` | `channel_id` | Нет | – | Внешний ключ на `Channel.id` (`onDelete: Cascade`) |
| `isMine` | `Boolean` | `is_mine` | Нет | `false` | Персональный флаг «Мой канал» пользователя |
| `isFavorite` | `Boolean` | `is_favorite` | Нет | `false` | Персональный флаг «Избранное» (Watchlist) |
| `niche` | `String` | `niche` | Нет | `"general"` | Выбранная пользователем тематическая ниша канала |
| `tags` | `String[]` | `tags` | Нет | `[]` | Персональные теги/папки канала (до 10 тегов по 30 символов) |
| `customAdPriceUah` | `Int` | `custom_ad_price_uah` | Да | – | Персональная фиксированная цена рекламного поста (₴) |
| `customCpmUah` | `Int` | `custom_cpm_uah` | Да | – | Персональный CPM канала (₴ за 1000 просмотров) |
| `isActive` | `Boolean` | `is_active` | Нет | `true` | Активна ли подписка в личном списке пользователя |
| `createdAt` | `DateTime` | `created_at` | Нет | `now()` | Время добавления канала в список пользователя |

#### `UserDismissedEvent` (`user_dismissed_events`)
Персональное скрытие карточек мероприятий на странице `/events` (`@@unique([userId, eventId])`). При удалении `User` или `Event` записи удаляются каскадно.

#### `UserSavedPost` (`user_saved_posts`)
Персональные лёгкие закладки `1:1` к постам (`@@unique([userId, postId])`, `@@index([userId, createdAt])`, `@@index([userId, status])`, `@@index([publishedPostId])`). После миграции `20261202213000_post_drafts` рабочие черновики и доска Студии ведутся в `PostDraft`, а в `UserSavedPost` сохранена обратная совместимость полей контент-плана и привязки фактических публикаций (`publishedPostId`).

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `userId` | `Int` | `user_id` | Нет | - | Внешний ключ на `User.id` (`onDelete: Cascade`) |
| `postId` | `Int` | `post_id` | Нет | - | Внешний ключ на `Post.id` (`onDelete: Cascade`, связь `PlanReference`) |
| `note` | `String` | `note` | Да | - | Персональная заметка пользователя к посту (до 500 символов) |
| `status` | `String` | `status` | Нет | `"idea"` | Статус совместимости контент-плана: `idea`, `in_progress`, `ready`, `published` |
| `plannedFor` | `DateTime` | `planned_for` | Да | - | Плановая дата и время публикации |
| `draftText` | `String` | `draft_text` | Да | - | Legacy-текст черновика до переноса в `PostDraft` |
| `publishedPostId` | `Int` | `published_post_id` | Да | - | Необязательная привязка вышедшего поста (`onDelete: SetNull`, связь `PlanPublication`) |
| `publicationLinkedAt` | `DateTime` | `publication_linked_at` | Да | - | Время привязки фактической публикации |
| `createdAt` | `DateTime` | `created_at` | Нет | `now()` | Время сохранения поста в закладки |
| `updatedAt` | `DateTime` | `updated_at` | Нет | `now()` / `@updatedAt` | Время последнего обновления записи |

---

### 1a. `Channel` (`channels`)
Хранит базовые данные Telegram-каналов и групп, отслеживаемых в общем пуле системы.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `username` | `String` | `username` | Да | – | Уникальный юзернейм канала в Telegram (без `@`) |
| `tgId` | `BigInt` | `tgId` | Да | – | Уникальный числовой Telegram ID чата/канала |
| `title` | `String` | `title` | Нет | – | Отображаемое название канала |
| `type` | `String` | `type` | Нет | – | Тип Telegram-сущности: `"channel"` или `"group"` |
| `niche` | `String` | `niche` | Нет | `"general"` | Категория/ниша канала для сравнительного анализа |
| `isMine` | `Boolean` | `isMine` | Нет | `false` | Флаг «Мой канал» (определяет доступ к статистике демографии) |
| `isFavorite` | `Boolean` | `isFavorite` | Нет | `false` | Флаг избранного (Watchlist) |
| `isActive` | `Boolean` | `isActive` | Нет | `true` | Флаг активности сбора; отключается при превышении лимита ошибок |
| `consecutiveErrors` | `Int` | `consecutiveErrors` | Нет | `0` | Счётчик последовательных ошибок сбора подряд |
| `lastMessageId` | `BigInt` | `lastMessageId` | Да | – | Идентификатор последнего обработанного сообщения |
| `lastError` | `String` | `lastError` | Да | – | Текст последней ошибки при сборе |
| `lastCollectedAt` | `DateTime` | `lastCollectedAt` | Да | – | Дата и время последнего успешного сбора данных |
| `createdAt` | `DateTime` | `createdAt` | Нет | `now()` | Время добавления канала в мониторинг |

- **Индексы и ограничения:**
  - `@unique username`
  - `@unique tgId`
- **Связи:**
  - `snapshots`: `Snapshot[]` (каскадное удаление)
  - `posts`: `Post[]` (каскадное удаление)
  - `aiReports`: `AiReport[]` (при удалении канала поле `channelId` обнуляется)
  - `mentions`: `Mention[]` (каскадное удаление)
  - `channelMetricDailies`: `ChannelMetricDaily[]` (каскадное удаление)
  - `demographics`: `AudienceDemographics[]` (каскадное удаление)
  - `alertRules`: `AlertRule[]` (каскадное удаление)
  - `alertRuleFires`: `AlertRuleFire[]` (каскадное удаление)
  - `fraudSignals`: `FraudSignal[]` (каскадное удаление)
  - `userChannels`: `UserChannel[]` (каскадное удаление)
  - `postEngagementHours`: `PostEngagementHour[]` (каскадное удаление)
  - `adPlacementsTarget`: `AdPlacement[]` (целевой канал закупки, каскадное удаление)
  - `adPlacementsDonor`: `AdPlacement[]` (канал-донор закупки, каскадное удаление)

---

### 2. `Snapshot` (`snapshots`)
Хранит исторические замеры количества подписчиков.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `channelId` | `Int` | `channel_id` | Нет | – | Внешний ключ на `Channel.id` |
| `membersCount` | `Int` | `members_count` | Нет | – | Число участников/подписчиков на момент замера |
| `collectedAt` | `DateTime` | `collected_at` | Нет | `now()` | Время фиксации снимка |

- **Индексы:**
  - `@@index([channelId, collectedAt])`
- **Связи:**
  - `channel`: `Channel` (`fields: [channelId], references: [id], onDelete: Cascade`)
- **Ротация:** после штатного завершения `runCollectCycle` воркер удаляет снимки старше 90 дней партиями по 1000 (до 10 партий за цикл), обязательно сохраняя самый свежий снимок каждого `channelId` (в том числе у давно неактивных каналов).

---

### 3. `Post` (`posts`)
Публикации каналов, их метрики вовлечённости и текст.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `channelId` | `Int` | `channel_id` | Нет | – | Внешний ключ на `Channel.id` |
| `messageId` | `BigInt` | `message_id` | Нет | – | ID сообщения в Telegram |
| `groupedId` | `BigInt` | `grouped_id` | Да | – | Идентификатор медиагруппы (альбома) для группировки сообщений |
| `publishedAt` | `DateTime` | `published_at` | Нет | – | Дата и время публикации сообщения в Telegram |
| `views` | `Int` | `views` | Да | – | Текущее количество просмотров |
| `reactions` | `Int` | `reactions` | Да | – | Суммарное количество реакций всех эмодзи |
| `reactionBreakdown` | `Json` | `reaction_breakdown` | Да | Нет | Топ-10 реакций `{emoji,count}`; старые посты имеют `null` |
| `comments` | `Int` | `comments` | Да | – | Количество комментариев |
| `forwards` | `Int` | `forwards` | Да | – | Количество репостов / пересылок |
| `text` | `String` | `text` | Да | – | Текст публикации |
| `subscribersAtPublish` | `Int` | `subscribers_at_publish` | Да | Нет | Сохранённое число подписчиков при первом обнаружении поста (для расчёта ER) |
| `isAd` | `Boolean` | `is_ad` | Нет | `false` | Флаг рекламной публикации (помечается эвристиками) |
| `contentType` | `String` | `content_type` | Нет | `'text'` | Тип контента публикации (`text`, `photo`, `video`, `poll`, `link`) |
| `eventsScannedAt` | `DateTime` | `events_scanned_at` | Да | нет | Время успешной проверки поста сканером событий |
| `deletedAt` | `DateTime` | `deleted_at` | Да | нет | Время фиксации удаления поста из канала (если Telegram API не возвращает сообщение) |
| `deletedAfterHours` | `Int` | `deleted_after_hours` | Да | нет | Контрольная точка (`1`, `12`, `24`, `48`) или число часов от публикации до обнаружения удаления |
| `lastCheckedAt` | `DateTime` | `last_checked_at` | Да | нет | Время последней проверки существования рекламного поста воркером |

- **Индексы и ограничения:**
  - `@@unique([channelId, messageId])`
  - `@@index([channelId, groupedId])`
  - `@@index([channelId, publishedAt])`
  - `@@index([channelId, contentType])`
  - `@@index([eventsScannedAt, publishedAt])` для выборки непроверенных постов за период
  - `@@index([text(ops: raw("gin_trgm_ops"))], type: Gin)`: триграммный индекс для поиска подстрок и похожих текстов
- **Связи:**
  - `channel`: `Channel` (`fields: [channelId], references: [id], onDelete: Cascade`)
  - `mentions`: `Mention[]` (каскадное удаление)
  - `snapshots`: `PostSnapshot[]` (каскадное удаление)
  - `viewSnapshots`: `PostViewSnapshot[]` (каскадное удаление)
  - `engagementHours`: `PostEngagementHour[]` (каскадное удаление)
  - `eventMentions`: `EventMention[]` (каскадное удаление)
  - `image`: `PostImage?` (каскадное удаление)
  - `alertRulePostFires`: `AlertRulePostFire[]` (каскадное удаление)
  - `savedByUsers`: `UserSavedPost[]` (каскадное удаление)
  - `adPlacements`: `AdPlacement[]` (при удалении поста FK сбрасывается в `null` через `onDelete: SetNull`)

---

### 3a. `PostImage` (`post_images`)
Одно компактное превью поста, сохранённое при сборе отдельного фото или изображения-документа Telegram. Для фото выбирается наибольший вариант не крупнее 150 КБ; если все варианты крупнее 150 КБ, но есть допустимые до 1 МБ, берётся наименьший из них. Для изображений-документов (`image/jpeg`, `image/png`, `image/webp`) лимит составляет 250 КБ. Байты не включаются в ответы со списком событий.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `postId` | `Int` | `post_id` | Нет | Нет | Первичный ключ и внешний ключ на `Post.id` |
| `contentType` | `String` | `content_type` | Нет | Нет | MIME-тип изображения |
| `data` | `Bytes` | `data` | Нет | Нет | Байты изображения |
| `createdAt` | `DateTime` | `created_at` | Нет | `now()` | Время сохранения |

Удаление поста каскадно удаляет его изображение. После штатного цикла сбора воркер удаляет превью постов с `publishedAt` старше 90 дней партиями по 1000 (до 10 партий за цикл) и не скачивает повторно изображения для публикаций старше 90 дней. Миграция: `20261016000000_add_post_images`.

---

### 4. `PostSnapshot` (`post_snapshots`)
Промежуточные замеры просмотров публикаций за первые 72 часа для анализа динамики удержания (LTV). Повторный замер того же поста создаётся не чаще одного раза в 45 минут. После основного цикла удаляется до 10 000 замеров старше 30 дней партиями по 1000; остаток обрабатывается следующими циклами.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `postId` | `Int` | `post_id` | Нет | – | Внешний ключ на `Post.id` |
| `views` | `Int` | `views` | Нет | – | Зафиксированное число просмотров |
| `collectedAt` | `DateTime` | `collected_at` | Нет | `now()` | Время замера |

- **Индексы:**
  - `@@index([postId, collectedAt])`
- **Связи:**
  - `post`: `Post` (`fields: [postId], references: [id], onDelete: Cascade`)

---

### 4a. `PostEngagementHour` (`post_engagement_hours`)

Положительные изменения суммарных счётчиков реакций и пересылок поста, замеченные в одном UTC-часе. Первое наблюдение служит базой; повторный сбор того же значения не добавляет строку. При ошибке записи этой необязательной статистики основной пост сохраняется. После цикла worker удаляет записи старше семи дней партиями по 1000.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `channelId` | `Int` | `channel_id` | Нет | Нет | Канал для быстрой почасовой выборки |
| `postId` | `Int` | `post_id` | Нет | Нет | Пост, чей счётчик изменился |
| `hourStart` | `DateTime` | `hour_start` | Нет | Нет | Начало часа наблюдения в UTC |
| `reactionsAdded` | `Int` | `reactions_added` | Нет | `0` | Замеченный положительный прирост реакций |
| `forwardsAdded` | `Int` | `forwards_added` | Нет | `0` | Замеченный положительный прирост пересылок |

Уникальность `(postId, hourStart)` не даёт повторному сбору создать дубль; индекс `(channelId, hourStart)` обслуживает 48-часовую выборку, индекс `hourStart` обслуживает очистку. Миграция: `20261028155134_add_post_engagement_hour`.

---

### 5. `PostViewSnapshot` (`post_view_snapshots`)
Фиксированные контрольные точки просмотров рекламных постов (1ч, 12ч, 24ч, 48ч).

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `postId` | `Int` | `post_id` | Нет | – | Внешний ключ на `Post.id` |
| `hoursAfterPost` | `Int` | `hours_after_post` | Нет | – | Часовой интервал фиксации: 1, 12, 24 или 48 |
| `viewsCount` | `Int` | `views_count` | Нет | – | Зафиксированное число просмотров в данной точке |
| `capturedAt` | `DateTime` | `captured_at` | Нет | `now()` | Фактическое время фиксации снимка |

- **Индексы и ограничения:**
  - `@@unique([postId, hoursAfterPost])`
  - `@@index([postId])`
- **Связи:**
  - `post`: `Post` (`fields: [postId], references: [id], onDelete: Cascade`)

---

### 5a. `AdPlacement` (`ad_placements`)
Зафиксированные пользователем рекламные закупки с бюджетом, форматом размещения (`1/24`, `2/48`), инвайт-ссылкой, статусом и фактическими вступлениями для расчёта ROI/CPF/CPM.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `userId` | `Int` | `user_id` | Да | – | Внешний ключ на владельца сделки `User.id` (`onDelete: Cascade`) |
| `targetChannelId` | `Int` | `target_channel_id` | Нет | – | Внешний ключ на рекламируемый канал `Channel.id` (`onDelete: Cascade`) |
| `donorChannelId` | `Int` | `donor_channel_id` | Нет | – | Внешний ключ на канал-площадку `Channel.id` (`onDelete: Cascade`) |
| `postId` | `Int` | `post_id` | Да | – | Необязательный внешний ключ на пост `Post.id` (`onDelete: SetNull`) |
| `priceAmount` | `Int` | `price_amount` | Нет | – | Фактическая стоимость размещения |
| `currency` | `String` | `currency` | Нет | `"UAH"` | Валюта сделки |
| `format` | `String` | `format` | Нет | `"1/24"` | Согласованный формат размещения (например, `1/24`, `2/48`) |
| `status` | `String` | `status` | Нет | `"planned"` | Статус сделки (`planned`, `active`, `completed`, `cancelled`) |
| `scheduledAt` | `DateTime` | `scheduled_at` | Да | – | Запланированная дата и время выхода рекламы |
| `inviteLink` | `String` | `invite_link` | Да | – | Отслеживаемая инвайт-ссылка кампании |
| `actualJoins` | `Int` | `actual_joins` | Да | – | Подтверждённое число вступлений по инвайт-ссылке |
| `notes` | `String` | `notes` | Да | – | Заметки к сделке |
| `createdAt` | `DateTime` | `created_at` | Нет | `now()` | Время создания сделки |
| `updatedAt` | `DateTime` | `updated_at` | Нет | `@updatedAt` | Время последнего обновления сделки |

- **Индексы:**
  - `@@index([userId, targetChannelId])`
  - `@@index([userId, donorChannelId])`
  - `@@index([targetChannelId])`
  - `@@index([donorChannelId])`
  - `@@index([postId])`
- **Связи:**
  - `user`: `User?` (`fields: [userId], references: [id], onDelete: Cascade`)
  - `targetChannel`: `Channel` (`AdPlacementTarget`, `onDelete: Cascade`)
  - `donorChannel`: `Channel` (`AdPlacementDonor`, `onDelete: Cascade`)
  - `post`: `Post?` (`fields: [postId], references: [id], onDelete: SetNull`)

---

### 5b. `PostDraft` (`post_drafts`) и `PostDraftReference` (`post_draft_references`)
Черновики Студии автора для «Моего канала» с поддержкой создания постов с нуля (0 референсов) или по 1-5 референсным публикациям (`PostDraftReference`), хранением вариантов хуков/CTA (`variants_json`), выбором формата/лимита (`text` 4096 / `media` 1024), заметки, планового слота и привязки фактической публикации (`published_post_id`) для замеров 24ч/48ч. Миграция: `20261202213000_post_drafts`.

Миграция `20261218110000_draft_brief_revision` добавляет бриф и номер редакции с теми же значениями по умолчанию для существующих строк. Ручная конвертация не нужна. PATCH блокирует строку владельца в активной нише через `SELECT ... FOR UPDATE` до проверки номера, объединения полей брифа и записи связей в одной транзакции. Сброс целевого канала при переносе между нишами также увеличивает редакцию. Поля и лимиты описаны в [API](api-reference.md).

| Поле `PostDraft` | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `userId` | `Int` | `user_id` | Нет | - | Владелец черновика (`User.id`, `onDelete: Cascade`) |
| `nicheId` | `Int` | `niche_id` | Нет | - | Ниша владельца (`UserNiche.id`, `onDelete: Cascade`) |
| `brief` | `Json` | `brief` | Нет | `{}` | Редакционный бриф в JSONB |
| `creationKey` | `String?` (UUID) | `creation_key` | Да | NULL | Ключ повтора создания в пределах пользователя и ниши |
| `revision` | `Int` | `revision` | Нет | `1` | Номер текущей редакции |
| `targetChannelId` | `Int` | `target_channel_id` | Да | - | Целевой канал (`Channel.id`, `onDelete: SetNull`, `PostDraftTargetChannel`) |
| `title` | `String` | `title` | Да | - | Рабочий заголовок карточки |
| `draftText` | `String` | `draft_text` | Нет | `""` | Текст черновика в Telegram HTML (до 8000 симв. в API) |
| `status` | `String` | `status` | Нет | `"idea"` | Статус доски: `idea`, `in_progress`, `ready`, `published` |
| `plannedFor` | `DateTime` | `planned_for` | Да | - | Плановая дата и время публикации |
| `note` | `String` | `note` | Да | - | Заметка автора по карточке черновика |
| `targetFormat` | `String` | `target_format` | Нет | `"text"` | Формат лимита Telegram: `text` (4096) или `media` (1024) |
| `variantsJson` | `String` | `variants_json` | Да | - | JSON вариантов хуков, CTA, альтернатив и заметок голоса |
| `sourceAnalysisId` | `Int` | `source_analysis_id` | Да | - | Опциональный ID сохранённого AI-разбора `AiReport` |
| `publishedPostId` | `Int` | `published_post_id` | Да | - | Привязанная фактическая публикация (`onDelete: SetNull`, `DraftPublication`) |
| `publicationLinkedAt` | `DateTime` | `publication_linked_at` | Да | - | Время привязки фактической публикации |
| `createdAt` | `DateTime` | `created_at` | Нет | `now()` | Время создания черновика |
| `updatedAt` | `DateTime` | `updated_at` | Нет | `now()` / `@updatedAt` | Время последнего обновления черновика |

- **Таблица `PostDraftVersion` (`post_draft_versions`)** хранит до 50 снимков на черновик. Поля: `id` (PK), `draftId` (`draft_id`, FK Cascade), `number` (с 1), `createdAt` (`created_at`), `reason` (enum `PostDraftVersionReason`), `title` (nullable), `draftText` (`draft_text`, Telegram HTML), `brief` (JSONB) и `targetFormat` (`target_format`). Доступ определяется через родительский `PostDraft`. Данные каналов, чатов, референсов и замеров в снимок не входят.
- Уникальный B-tree `@@unique([draftId, number])` обслуживает и чтение истории по убыванию номера. После блокировки строки `post_drafts` проверяется `revision`, новый номер вычисляется от последнего снимка. Номера сохраняются при удалении старых снимков. Одна запись может добавить несколько версий либо ни одной. Для старых карточек история начинается перед первой заменой без массового заполнения. См. [контракт истории](api-reference.md#история-черновика).
- **Таблица `PostDraftReference` (`post_draft_references`)**: `id` (PK), `draftId` (`draft_id`, `onDelete: Cascade`), `postId` (`post_id`, `onDelete: Cascade`, связь `DraftReference`), `position` (`Int`, default `0`), `createdAt` (`created_at`).
- **Индексы и ограничения:**
  - `PostDraft`: `@@unique([userId, nicheId, creationKey])`, `@@index([nicheId, status])`, `@@index([nicheId, updatedAt])`, `@@index([userId, status])`, `@@index([userId, updatedAt])`, `@@index([publishedPostId])`;
  - `PostDraftReference`: `@@unique([draftId, postId])`, `@@index([postId])`.
- **Связи `PostDraft`:** `userNiche` (`Cascade`), `user` (`Cascade`), `targetChannel` (`Channel?`, `SetNull`), `publishedPost` (`Post?`, `SetNull`), `references` (`PostDraftReference[]`, `Cascade`), `versions` (`PostDraftVersion[]`, `Cascade`).

---

### 6. `Mention` (`mentions`)
Упоминания других каналов в текстах постов или пересылки (репосты).

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `sourcePostId` | `Int` | `source_post_id` | Нет | – | Внешний ключ на `Post.id` |
| `sourceChannelId` | `Int` | `source_channel_id` | Нет | – | Внешний ключ на `Channel.id` канала-автора |
| `targetUsername` | `String` | `target_username` | Да | – | Юзернейм упомянутого канала |
| `targetTgId` | `BigInt` | `target_tg_id` | Да | – | Telegram ID упомянутого канала |
| `targetMessageId` | `BigInt` | `target_message_id` | Да | Нет | ID конкретного поста для пересылки или прямой ссылки, если доступен |
| `type` | `String` | `type` | Нет | – | Тип упоминания: `"forward"` или `"mention"` |
| `createdAt` | `DateTime` | `created_at` | Нет | `now()` | Дата публикации поста-донора при сборе и восстановлении статей. У старых записей может храниться время сбора |

- **Индексы:**
  - `@@index([sourcePostId])` для поиска по посту, обновления упоминаний и каскадного удаления.
  - `@@index([sourceChannelId])`
  - `@@index([targetUsername])`
  - `@@index([targetTgId, createdAt])` для поиска по Telegram ID с ограничением по дате или без него.
- **Связи:**
  - `sourcePost`: `Post` (`fields: [sourcePostId], references: [id], onDelete: Cascade`)
  - `sourceChannel`: `Channel` (`fields: [sourceChannelId], references: [id], onDelete: Cascade`)
  - *Примечание:* на целевой канал внешний ключ отсутствует, так как упомянутый канал может не отслеживаться в системе.

---

### 7. `SyncJob` (`sync_jobs`)
Журнал выполнения циклов синхронизации Telegram.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `startedAt` | `DateTime` | `startedAt` | Нет | – | Время старта цикла |
| `updatedAt` | `DateTime` | `updatedAt` | Нет | `now()` | Время последней записи прогресса или финализации. Prisma обновляет его через `@updatedAt` |
| `endedAt` | `DateTime` | `endedAt` | Да | – | Время завершения цикла |
| `status` | `SyncStatus` | `status` | Нет | – | Статус: `RUNNING`, `COMPLETED`, `PARTIAL`, `FAILED` |
| `channelsTotal` | `Int` | `channelsTotal` | Нет | `0` | Общее число каналов в очереди цикла |
| `channelsSucceeded` | `Int` | `channelsSucceeded` | Нет | `0` | Число успешно обработанных каналов |
| `channelsFailed` | `Int` | `channelsFailed` | Нет | `0` | Число каналов с ошибками при сборе |
| `postsAdded` | `Int` | `postsAdded` | Нет | `0` | Число подтверждённых новых записей `Post` за цикл (одна запись на альбом) |
| `durationMs` | `Int` | `durationMs` | Да | – | Длительность выполнения цикла в миллисекундах |
| `errorSummary` | `String` | `errorSummary` | Да | – | Краткая сводка возникших ошибок |
| `createdAt` | `DateTime` | `createdAt` | Нет | `now()` | Время создания записи |

После штатного цикла сбора воркер удаляет завершённые записи (`status != RUNNING`) с `startedAt` старше 90 дней партиями по 1000 (до 10 партий за цикл).

---

### 8. `ChannelMetricDaily` (`channel_metrics_daily`)
Материализованные суточные метрики каналов (агрегируются по дням UTC).

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `channelId` | `Int` | `channel_id` | Нет | – | Внешний ключ на `Channel.id` |
| `date` | `DateTime` (`@db.Date`) | `date` | Нет | – | Календарная дата замера (PostgreSQL DATE, полночь UTC) |
| `followers` | `Int` | `followers` | Нет | – | Количество подписчиков на конец суток |
| `avgViews` | `Int` | `avgViews` | Нет | – | Средние просмотры постов за сутки |
| `vr` | `Float` | `vr` | Нет | – | View Rate (доля просмотров от аудитории) |
| `err` | `Float` | `err` | Нет | – | Engagement Rate by Reach (вовлечённость по охвату) |
| `postsCount` | `Int` | `postsCount` | Нет | – | Количество публикаций за эти сутки |

- **Индексы и ограничения:**
  - `@@unique([channelId, date])`
  - `@@index([date])`
- **Связи:**
  - `channel`: `Channel` (`fields: [channelId], references: [id], onDelete: Cascade`)

---

### 9. `AudienceDemographics` (`audience_demographics`)
Снимки демографических данных аудитории (языки, страны).

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `channelId` | `Int` | `channel_id` | Нет | – | Внешний ключ на `Channel.id` |
| `capturedAt` | `DateTime` | `captured_at` | Нет | `now()` | Время снятия статистики |
| `languageBreakdown` | `Json` | `language_breakdown` | Нет | – | JSONB-распределение аудитории по языкам |
| `countryBreakdown` | `Json` | `country_breakdown` | Да | – | JSONB-распределение по странам (добавлено миграцией) |
| `notificationsEnabledPercent` | `Float` | `notifications_enabled_percent` | Да | – | Доля подписчиков с включёнными уведомлениями в процентах (`0..100`), полученная из `enabledNotifications` Telegram API |

- **Индексы:**
  - `@@index([channelId, capturedAt])`
- **Связи:**
  - `channel`: `Channel` (`fields: [channelId], references: [id], onDelete: Cascade`)

---

### 10. `AiReport` (`ai_reports`)
Аналитические отчёты, сгенерированные с помощью LLM (OpenRouter).

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `userId` | `Int` | `user_id` | Да | – | Внешний ключ на владельца отчёта `User.id` |
| `channelId` | `Int` | `channel_id` | Да | – | Внешний ключ на `Channel.id`. Значение `NULL` возможно у отчётов без привязки к каналу и после физического удаления канала |
| `type` | `String` | `type` | Нет | Нет | Строковый тип: `metrics_explainer`, `summary`, `super_report`, `compare`, `trend`, `content-gap`, `audience`, `persona`, `action_plan`, `evolution` или `post_analysis` |
| `content` | `String` | `content` | Нет | – | JSON-строка полезной нагрузки отчёта |
| `createdAt` | `DateTime` | `created_at` | Нет | `now()` | Время создания отчёта |

- **Индексы:**
  - `@@index([userId, createdAt])`
  - `@@index([channelId, createdAt])`
- **Связи:**
  - `user`: `User?` (`fields: [userId], references: [id], onDelete: Cascade`)
  - `channel`: `Channel?` (`fields: [channelId], references: [id], onDelete: SetNull`)

Удаление отчёта через `DELETE /api/reports/:id` физически удаляет эту строку. Другие отчёты не связаны с ней внешним ключом и не удаляются вместе с ней.

---

### 11. `Event` (`events`)
События и мероприятия, найденные в Telegram-постах с помощью эвристического Event Scanner.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `title` | `String` | `title` | Нет | – | Название мероприятия |
| `date` | `DateTime` | `date` | Нет | – | Дата проведения мероприятия |
| `timeStr` | `String` | `timeStr` | Да | – | Строка времени проведения (например, `"22:00 - 05:00"`) |
| `organizer` | `String` | `organizer` | Да | – | Организатор или площадка мероприятия |
| `prices` | `Json` | `prices` | Да | – | JSONB-структура категорий стоимости билетов |
| `createdAt` | `DateTime` | `createdAt` | Нет | `now()` | Время сохранения события |
| `dismissedAt` | `DateTime` | `dismissed_at` | Да | `null` | Время ручного скрытия из «Афиши»; событие и связи с постами сохраняются |

- **Связи:**
  - `mentions`: `EventMention[]` (каскадное удаление)
  - `dismissedByUsers`: `UserDismissedEvent[]` (каскадное удаление)

После успешного сканирования совпавшие по дате и правилам `isSameEvent` записи объединяются: связям `EventMention` и `UserDismissedEvent` сначала создаются аналоги у самой ранней записи, затем дубли удаляются в той же транзакции. Отсутствующие время, организатор и цены канонического события дополняются из дублей; глобальное `dismissedAt` сохраняется.

---

### 12. `EventMention` (`event_mentions`)
Связывает мероприятие с конкретным постом, в котором оно было обнаружено.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `eventId` | `Int` | `event_id` | Нет | – | Внешний ключ на `Event.id` |
| `postId` | `Int` | `post_id` | Нет | – | Внешний ключ на `Post.id` |

- **Индексы и ограничения:**
  - `@@unique([eventId, postId])`
  - `@@index([eventId])`
  - `@@index([postId])`
- **Связи:**
  - `event`: `Event` (`fields: [eventId], references: [id], onDelete: Cascade`)
  - `post`: `Post` (`fields: [postId], references: [id], onDelete: Cascade`)

---

### 13. `SystemSetting` (`system_settings`)
Хранилище глобальных настроек интеграций и дайджеста.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `String` | `id` | Нет | `"global"` | Первичный ключ (единственная запись `"global"`) |
| `aiProvider` | `String` | `ai_provider` | Нет | `"openrouter"` | Имя провайдера нейросети |
| `aiModel` | `String` | `ai_model` | Нет | `"meta-llama/llama-3.1-8b-instruct:free"` | Идентификатор модели для инференса |
| `aiToken` | `String` | `ai_token` | Да | – | Ключ OpenRouter в формате `enc:v1:<iv>.<tag>.<ciphertext>` (AES-256-GCM, поля в base64url). Старые открытые значения шифруются при следующем [сохранении настроек](api-reference.md#настройки) |
| `digestEnabled` | `Boolean` | `digest_enabled` | Нет | `false` | Флаг активности регулярного дайджеста |
| `digestHour` | `Int` | `digest_hour` | Нет | `9` | Час суток (0..23) для отправки дайджеста |
| `lastDigestAt` | `DateTime` | `last_digest_at` | Да | – | Время последней успешной отправки дайджеста |
| `updatedAt` | `DateTime` | `updated_at` | Нет | `@updatedAt` | Время последнего изменения настроек |

---

### 14. `AlertRule` (`alert_rules`)
Правила мониторинга и формирования оповещений по метрикам каналов.

`channelId = null` задаёт глобальное правило. Для владельца с `userId` оно действует только на активные `UserChannel`, а системное правило без владельца действует на все активные каналы. Cooldown 24 часа хранится отдельно для каждой пары в `AlertRuleFire`; `AlertRule.lastFiredAt` остаётся временем последней успешной отправки для UI. Для `delta24h` и `delta7d` сравнивается абсолютное изменение числа подписчиков со знаком; ER, ERR и VR измеряются в процентах. Сравнения `gt` и `lt` строгие, отсутствующие значения не вызывают отправку.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `userId` | `Int` | `user_id` | Да | – | Внешний ключ на владельца правила `User.id` |
| `channelId` | `Int` | `channel_id` | Да | – | Внешний ключ на `Channel.id` (null для глобального правила) |
| `metric` | `String` | `metric` | Нет | – | Отслеживаемая метрика (`followers`, `delta24h`, `delta7d`, `er7d`, `err7d`, `vr7d`, `avgViews7d`, `posts7d`, `contentScore`, `keyword`, `viralPostMultiplier`) |
| `operator` | `String` | `operator` | Нет | – | Оператор сравнения: `"lt"` (меньше) или `"gt"` (больше) |
| `threshold` | `Float` | `threshold` | Нет | – | Пороговое значение срабатывания правила |
| `keywordQuery` | `String` | `keyword_query` | Да | – | Нормализованный список ключевых слов/фраз через запятую (для `metric = "keyword"`, до 100 символов) |
| `enabled` | `Boolean` | `enabled` | Нет | `true` | Флаг активности правила |
| `lastFiredAt` | `DateTime` | `last_fired_at` | Да | нет | Время последней успешной отправки по любому каналу |
| `createdAt` | `DateTime` | `created_at` | Нет | `now()` | Время создания правила |

- **Индексы:**
  - `@@index([userId])`
  - `@@index([channelId])`
- **Связи:**
  - `user`: `User?` (`fields: [userId], references: [id], onDelete: Cascade`)
  - `channel`: `Channel?` (`fields: [channelId], references: [id], onDelete: Cascade`)
  - `fires`: `AlertRuleFire[]` (каскадное удаление)
  - `postFires`: `AlertRulePostFire[]` (каскадное удаление)

#### `AlertRuleFire` (`alert_rule_fires`)

Хранит время и значение последнего срабатывания для конкретного канала. При ошибке доставки резервирование удаляется или возвращается к прежнему значению. Миграция переносит старый cooldown адресных правил. Для старых глобальных правил канал прошлого срабатывания неизвестен, поэтому их состояние по каналам начинается заново.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `ruleId` | `Int` | `rule_id` | Нет | нет | Внешний ключ на `AlertRule.id` |
| `channelId` | `Int` | `channel_id` | Нет | нет | Внешний ключ на `Channel.id` |
| `lastFiredAt` | `DateTime` | `last_fired_at` | Нет | нет | Время резервирования или успешной отправки |
| `lastValue` | `Float` | `last_value` | Да | нет | Значение метрики последнего срабатывания |

Уникальность пары `(ruleId, channelId)` обеспечивает независимый cooldown. Обе связи удаляются каскадно.

#### `AlertRulePostFire` (`alert_rule_post_fires`)

Хранит факт срабатывания постового правила (`metric = "keyword"` или `"viralPostMultiplier"`) по конкретному посту, чтобы уведомление на один и тот же пост отправлялось не более одного раза. При сбое доставки резервирование удаляется.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `ruleId` | `Int` | `rule_id` | Нет | нет | Внешний ключ на `AlertRule.id` |
| `postId` | `Int` | `post_id` | Нет | нет | Внешний ключ на `Post.id` |
| `firedAt` | `DateTime` | `fired_at` | Нет | `now()` | Время резервирования или успешной отправки |

---

### 15. `FraudSignal` (`fraud_signals`)
Результаты срабатывания эвристик обнаружения накрутки аудитории и активности.

| Поле | Тип Prisma | SQL колонка | Nullable | По умолчанию | Описание |
|---|---|---|---|---|---|
| `id` | `Int` | `id` | Нет | `autoincrement()` | Первичный ключ |
| `channelId` | `Int` | `channel_id` | Нет | – | Внешний ключ на `Channel.id` |
| `signalType` | `String` | `signal_type` | Нет | – | Тип детектора (`views_to_subs`, `growth_smoothness`, `uncorrelated_spikes`, `uniform_reaction_ratio`, `unnatural_view_decay`, `night_bot_activity`) |
| `value` | `Float` | `value` | Нет | – | Числовое значение зафиксированной метрики или CV |
| `reason` | `String` | `reason` | Нет | – | Текстовое описание причины срабатывания |
| `detectedAt` | `DateTime` | `detected_at` | Нет | `now()` | Время регистрации сигнала |

- **Индексы:**
  - `@@index([channelId, detectedAt])`
- **Связи:**
  - `channel`: `Channel` (`fields: [channelId], references: [id], onDelete: Cascade`)

Worker сохраняет не более одного актуального сигнала каждого типа на канал за UTC-сутки. Если проверка перестала срабатывать, записи этого типа за последние 30 дней удаляются. Это политика записи и очистки, отдельного уникального ограничения в схеме нет. Кроме того, после штатного цикла сбора воркер удаляет записи старше 90 дней партиями по 1000 (до 10 партий за цикл).

---

## Каскадное удаление (Cascades) и целостность данных

```mermaid
flowchart TD
    Unsub["Удаление канала из ниши"] --> Unlink["Удалить только UserChannel этой ниши"]
    Unlink -->|"Нет активных подписок"| Pause["Channel.isActive = false"]
    DelCh["Физическое удаление Channel (без userId)"] --> C1["snapshots, channel_metrics_daily, audience_demographics, fraud_signals"]
    DelCh --> C2["user_channels, alert_rules, alert_rule_fires, ad_placements"]
    DelCh -.->|"onDelete: SetNull"| Reports["ai_reports (channel_id -> NULL)"]
    DelCh -.->|"onDelete: SetNull"| C3["post_drafts (target_channel_id -> NULL)"]
    DelCh --> DelPost["posts (все публикации канала)"]
    DelPost --> P1["post_images, post_snapshots, post_engagement_hours, post_view_snapshots, post_performance_checkpoints"]
    DelPost --> P2["mentions, event_mentions, alert_rule_post_fires, user_saved_posts, post_draft_references"]
    DelPost -.->|"onDelete: SetNull"| P3["ad_placements (post_id -> NULL), user_saved_posts / post_drafts (published_post_id -> NULL)"]

    DelUser["DELETE User"] --> U1["user_channels, ai_reports, alert_rules, user_dismissed_events, user_saved_posts, post_drafts, ad_placements"]
    DelDraft["DELETE PostDraft"] --> D1["post_draft_versions, post_draft_references"]
    DelUser --> U2["invite_codes (createdBy -> Cascade, usedBy -> SetNull)"]

    DelEvent["DELETE Event (или слияние дублей)"] --> E1["event_mentions, user_dismissed_events"]
```

При удалении канала из ниши сохраняются общая запись `Channel`, посты, AI-отчёты и размещения, даже если подписок больше нет. В транзакции удаления worker не участвует. Web блокирует строку канала перед подсчётом активных подписок. После первичного сбора `POST /api/channels` активирует канал в одной транзакции с записью подписки. Так отписка во время сбора не мешает записи постов и последующему мониторингу.

1. **Физическое удаление канала (`Channel`)**. PostgreSQL обнуляет `ai_reports.channel_id` и `post_drafts.target_channel_id`, сохраняя отчёты и черновики. У отчёта сохраняются владелец, ниша и содержимое. Каскадно удаляются следующие данные.
   - Подписки пользователей (`user_channels`);
   - Снимки аудитории (`snapshots`);
   - Посты (`posts`) и все их дочерние сущности (`post_images`, `post_snapshots`, `post_engagement_hours`, `post_view_snapshots`, `post_performance_checkpoints`, `mentions`, `event_mentions`, `alert_rule_post_fires`, `user_saved_posts`, `post_draft_references`; в `ad_placements.post_id` и `published_post_id` у `user_saved_posts`/`post_drafts` ссылка обнуляется, а сделки `ad_placements` по каналу удаляются каскадно);
   - Исходящие упоминания (`mentions`), где данный канал выступал источником (`sourceChannelId`);
   - Суточные агрегаты метрик (`channel_metrics_daily`);
   - Снимки демографии (`audience_demographics`);
   - Правила алертов (`alert_rules`) и записи их срабатываний (`alert_rule_fires`);
   - Зафиксированные сигналы накрутки (`fraud_signals`);
   - Зафиксированные рекламные закупки (`ad_placements`), где канал выступал целью или донором.
2. **Удаление постов (`Post`):**
   Каскадно удаляет замеры просмотров (`post_snapshots`), почасовую активность (`post_engagement_hours`), рекламные точки (`post_view_snapshots`), контрольные точки (`post_performance_checkpoints`), упоминания (`mentions`), связи с мероприятиями (`event_mentions`), срабатывания постовых алертов (`alert_rule_post_fires`), личные закладки (`user_saved_posts`), ссылки референсов (`post_draft_references`) и сохранённое изображение (`post_images`); в связанных `ad_placements`, `user_saved_posts.published_post_id` и `post_drafts.published_post_id` сбрасывает ссылку в `NULL`, сохраняя черновики и карточки.
3. **Удаление событий (`Event`):**
   Каскадно удаляет промежуточные связующие записи `event_mentions` и персональные скрытия `user_dismissed_events`.

## Миграции и версионирование схемы

Файлы миграций расположены в каталоге `prisma/migrations/`.
- На **23 декабря 2026 года** в проекте **45 миграций**. Последние миграции:
  - [`20261223090000_sync_job_updated_at`](../prisma/migrations/20261223090000_sync_job_updated_at/migration.sql) добавляет `sync_jobs."updatedAt"` с `DEFAULT CURRENT_TIMESTAMP`. Существующие строки получают время миграции. Для завершённых циклов давность по-прежнему определяется по `endedAt` без пересчёта истории.
  - `20261222200000_preserve_channel_reports` меняет только `ai_reports_channel_id_fkey` на `ON DELETE SET NULL`. Применить до физического удаления каналов. Ранее удалённые отчёты не восстанавливаются.
  - `20261218162000_post_draft_versions` добавляет таблицу версий, enum причин, индекс и каскадную связь с черновиком.
  - `20261219001000_draft_creation_key` добавляет nullable UUID и уникальный индекс. Старые карточки и клиенты без ключа сохраняют NULL, заполнение задним числом не требуется. Применить до запуска обновлённого web.
  - `20261218110000_draft_brief_revision` добавляет бриф и номер рабочей редакции черновика.
  - `20261210210000_index_mentions` добавляет индексы `mentions(source_post_id)` и `mentions(target_tg_id, created_at)`. PostgreSQL может блокировать запись в `mentions` на время построения индексов.
  - `20261204080000_multi_niche_workspaces` добавляет рабочие пространства ниш.
  - `20261202213000_post_drafts` - таблицы `post_drafts` и `post_draft_references` для Студии автора (с переносом активных карточек контент-плана из `user_saved_posts`);
  - `20261117090000_ai_budgets` – поля бюджетов AI в `system_settings`, enum `AiBudgetMode` и таблица `ai_budget_notices`;
  - `20261116100000_publication_collection_runs` – журнал диагностических проходов адресных замеров `publication_collection_runs`;
  - `20261116050000_publication_performance` – поля привязки фактической публикации в `user_saved_posts` и таблица `post_performance_checkpoints`;
  - `20261116043000_ai_operations` – таблицы `ai_operations`, `ai_provider_calls`, enum `AiOperationStatus` и лимиты AI в `system_settings`;
  - `20261114063600_add_content_plan_to_saved_posts` – поля контент-плана (`status`, `planned_for`, `draft_text`) и индекс `(user_id, status)` в `user_saved_posts`;
  - `20261114042500_add_post_deletion_tracking` – поля контроля удаления рекламных постов (`deleted_at`, `deleted_after_hours`, `last_checked_at`) в `posts`;
  - `20261113053607_add_ad_placements` – таблица `ad_placements` для учёта рекламных закупок и фактического ROI/CPF;
  - `20261028192148_add_telegram_registration` – статусы, Telegram-профиль и необязательный пароль пользователя;
  - `20261028155134_add_post_engagement_hour` – таблица почасовых приростов реакций и пересылок `post_engagement_hours`;
  - `20261027092200_add_user_saved_posts` – таблица `user_saved_posts` для персональных закладок и заметок к постам;
  - `20261027081700_add_user_channel_tags` – массив персональных тегов `user_channels.tags TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]`;
  - `20261026210800_add_user_personal_digest` – поля персонального Telegram-дайджеста (`telegram_chat_id`, `digest_enabled`, `digest_hour`, `last_digest_at`) в `users`;
  - `20261026201200_add_keyword_alert_rules` – колонка `alert_rules.keyword_query` и таблица `alert_rule_post_fires`;
  - `20261026162020_add_user_channel_ad_pricing` – nullable INTEGER-колонки `user_channels.custom_ad_price_uah` и `user_channels.custom_cpm_uah`.
- Для генерации клиента Prisma используется скрипт `npm run prisma:generate`.
- **Особенность Windows-окружения:** Если `npx prisma generate` завершился с `EPERM`, проверьте процессы Next.js и worker именно этого checkout на блокировку Prisma Query Engine. Останавливайте только установленный блокирующий процесс, затем повторите генерацию.

## Журнал AI-операций (#87)

Миграция `20261116043000_ai_operations` добавляет `AiOperation` (`ai_operations`), `AiProviderCall` (`ai_provider_calls`), enum `AiOperationStatus` и три поля лимитов в `SystemSetting`.

```mermaid
erDiagram
    AiOperation ||--o{ AiProviderCall : records
    AiOperation {
        string id PK
        string actor
        int userId "nullable historical identifier"
        string kind
        string key
        string requestHash
        AiOperationStatus status
        datetime expiresAt
        json response "nullable, 7 days"
    }
    AiProviderCall {
        string id PK
        string operationId FK
        string model
        string stage
        AiOperationStatus status
        int inputTokens "nullable"
        int outputTokens "nullable"
        decimal cost "nullable Decimal(20,10)"
        string currency "nullable USD"
    }
```

Инициатор хранится явным пространством имён, `userId` исторический идентификатор без внешнего ключа: удаление учётной записи не удаляет финансовый журнал. Уникальность `(actor, kind, key)` поддерживает идемпотентность. Индексы обслуживают период/инициатора и поиск активных lease. Вызовы связаны с операцией, каскадное удаление операции удалит её вызовы; приложение не удаляет журнал автоматически. Тексты ответов очищаются лениво при следующем резервировании после 7 дней, метаданные остаются. Промпты и секреты не сохраняются.

Лимиты `aiHourlyLimit=0`, `aiConcurrentLimit=0`, `aiProviderConcurrency=4` применяются к существующим настройкам через defaults. Миграция добавочная, существующие отчёты и события не меняются.

## Фактические публикации и контрольные точки (#88)

Миграция `20261116050000_publication_performance` добавляет nullable `UserSavedPost.publishedPostId` с индексом и FK SetNull, `publicationLinkedAt` и модель `PostPerformanceCheckpoint` (`post_performance_checkpoints`). Исходная связь `postId` остаётся референсом с прежним Cascade. Обе связи Prisma получили отдельные имена PlanReference/PlanPublication. После миграции `20261202213000_post_drafts` аналогичная связь `PostDraft.publishedPostId` (`DraftPublication`, `onDelete: SetNull`) используется для черновиков Студии.

```mermaid
erDiagram
    Post ||--o{ UserSavedPost : "reference Cascade"
    Post |o--o{ UserSavedPost : "publication SetNull"
    Post ||--o{ PostDraftReference : "draft reference Cascade"
    Post |o--o{ PostDraft : "draft publication SetNull"
    Post ||--o{ PostPerformanceCheckpoint : "Cascade"
    PostPerformanceCheckpoint {
        int id PK
        int postId FK
        int hoursAfterPost "24 or 48, unique with postId"
        int views
        datetime capturedAt
        string source "collector, targeted, snapshot"
    }
```

Checkpoint общий для публикации, а не пользователя. Повторный сбор не создаёт дубли. Физическое удаление Post удаляет его checkpoints; мягкое deletedAt сохраняет их. Существующие строки закладок получают null в новых полях. Исторические снимки переносятся только при наличии подходящего реального замера, текущие просмотры не используются для backfill.

## Диагностика адресных замеров (#90)

Миграция `20261116100000_publication_collection_runs` создаёт независимую таблицу `publication_collection_runs` с UUID ключом и индексом startedAt. Каждому проходу принадлежит отдельная запись. Она создаётся до выборки, обновляется после пакетов и при завершении. Содержит только времена, статус и целочисленные агрегаты, без Telegram-контента и сырых ошибок. При аварийном завершении остаётся последний сохранённый прогресс. Срок хранения 30 дней, очистка при следующем проходе. Checkpoint остаётся общим для Post; createMany/skipDuplicates позволяет считать только реальные вставки при конкуренции.

```mermaid
flowchart LR
    Scheduler[Часовой ad-reach] --> Coordinator[TaskCoordinator]
    Coordinator --> Cycle[Адресные замеры]
    Cycle --> Runs[publication_collection_runs: 30 дней]
    Cycle --> Checkpoints[PostPerformanceCheckpoint]
    Runs --> Admin[API ops: только ADMIN]
    Checkpoints --> Coverage[Сводка доступных публикаций]
```

## Бюджеты AI (#93)

Миграция `20261117090000_ai_budgets` добавляет nullable Decimal(20,10) `aiDailyBudget`/`aiMonthlyBudget`, enum `AiBudgetMode` WARN/BLOCK, процент `aiBudgetWarning` и выключенный по умолчанию `aiBudgetTelegram` в SystemSetting. Данные журнала не изменяются. `AiBudgetNotice` хранит факт пересечения порога и состояние доставки; расходы по-прежнему хранятся только в AiProviderCall. Уникальная комбинация периода, его UTC-начала, конфигурации и порога защищает уведомления от дублей через INSERT ON CONFLICT DO NOTHING. История автоматически не удаляется.

```mermaid
erDiagram
    SystemSetting {
        string id PK
        decimal aiDailyBudget "nullable USD"
        decimal aiMonthlyBudget "nullable USD"
        AiBudgetMode aiBudgetMode
        int aiBudgetWarning
        boolean aiBudgetTelegram
    }
    AiBudgetNotice {
        string id PK
        string period
        datetime periodStart
        string configuration
        int threshold
        decimal cost
        string delivery
    }
```
