# Справочник API

Основные маршруты сверены с `src/app/api/**/route.ts` **3 декабря 2026 года** (67 файлов `route.ts`). Базовый URL локального web: `http://localhost:4000`. `:id` обозначает внутренний ID PostgreSQL, а не Telegram ID. Типы сводных ответов: [src/lib/types.ts](../src/lib/types.ts).

## Формат и доступ

`GET /api/channels/:id/export?dataset=daily|snapshots|posts&format=csv|json` выгружает дневные агрегаты канала, последние 10 000 снимков аудитории или 100 последних постов. `daily` включает всю сохранённую историю `ChannelMetricDaily`; пустая таблица выдаёт CSV с заголовками или JSON `[]`. CSV использует UTF-8 BOM и CRLF. Маршрут требует UI-сессию или Bearer и проверяет, что обычный пользователь подписан на канал. Некорректные параметры дают 400, недоступный канал 404.


Большинство обработчиков возвращает JSON, даты сериализуются как ISO-строки, Telegram BigInt как строки. Экспорт отчётов возвращает HTML, отдельный маршрут изображения возвращает сохранённые байты; некоторые ошибки экспорта имеют plain text. Большинство ошибок имеет `{ "error": "..." }`; health использует `{ "status": "error", "message": "..." }`. Целочисленные параметры `[id]` и параметры сравнения проверяются как положительный PostgreSQL `INT4` (`1..2147483647`) через общий `parsePositiveIntId` из `src/lib/utils.ts` (невалидные значения возвращают `400`), а необработанные серверные исключения логируются через `logger.error` и возвращают `500` со статическим безопасным сообщением без сырого `error.message`.

Защищённые страницы и API проходят общий гард в middleware; открыты вход, Telegram callback и health. Браузер использует подписанную HttpOnly-cookie, межсервисные запросы используют `Authorization: Bearer <COLLECT_API_TOKEN>`. Указание «Гард в обработчике» ниже означает дополнительную проверку внутри маршрута. Отсутствующий серверный ключ даёт 500, отсутствие авторизации даёт 401, неверный Bearer или неподходящий `Origin` для cookie-мутации дают 403.

Middleware больше не добавляет Bearer к запросам браузера. Если клиент передал неверный заголовок `Authorization`, действующая cookie не подменяет его. Cookie действует 12 часов и привязана к текущему `COLLECT_API_TOKEN` через HMAC; смена ключа делает старые cookie недействительными. `SameSite=Strict` и проверка точного `Origin` защищают изменения по cookie от межсайтового запроса. Middleware проверяет актуальные роль и `User.accessStatus` в БД, поэтому ожидающая или заблокированная сессия не получает доступ к данным. Для внешнего доступа необходим HTTPS. `/api/internal/*` принимает только Bearer.

### Вход и заявки через Telegram

- `GET /login`: вход через Telegram, парольный вход для прежних аккаунтов и резервный мастер-ключ.
- `POST /api/auth/telegram/start`: начинает Telegram OIDC с PKCE и подписанной короткоживущей cookie `SameSite=Lax`. При `mode=link` требует действующую учётную запись. Проверяет `Origin` и совпадение origin с настроенным redirect URI.
- `GET /api/auth/telegram/callback`: проверяет `state`, PKCE, `nonce`, подпись и поля ID-токена. Новый Telegram `sub` создаёт заявку `PENDING`, известный `ACTIVE` входит, `BLOCKED` получает отказ. Для привязки создаёт короткоживущее подтверждение.
- `POST /api/auth/telegram/link`: привязывает подтверждённый Telegram `sub` к текущей учётной записи, если он не используется другим пользователем.
- `GET /pending`: ожидание одобрения. Пользователь `PENDING` может читать только `/api/auth/me` и выйти; остальные защищённые API возвращают 403.
- `GET /api/admin/registrations`: список Telegram-заявок и статусов для `ADMIN`; `PATCH` одобряет, блокирует или возвращает в заявки, `DELETE` удаляет только заявку `PENDING`.
- `POST /api/auth/login`: принимает прежние `{username, password}` либо `{accessKey}` и `Origin` текущего сайта. Парольный вход разрешён только `ACTIVE`. Мастер-ключ остаётся резервным способом входа администратора. После 10 неудачных попыток с одного IP за 15 минут оба способа входа возвращают `429` с `Retry-After` в секундах и `Cache-Control: no-store`. Успешный вход сбрасывает ошибки для своего логина или мастер-ключа. Счётчики хранятся в памяти процесса `web`.
- `POST /api/auth/register`: обычная регистрация закрыта (410). При отсутствии любого `ADMIN` первичная регистрация по мастер-ключу переносит прежние глобальные записи первому администратору.
- `GET /api/auth/me`: возвращает текущую роль, статус и признак привязки Telegram для пользовательской сессии.
- `POST /api/auth/logout`: очищает cookie и перенаправляет на `/login` со статусом 303. Требует действующей сессии или Bearer; для cookie нужен совпадающий `Origin`.
- `GET /api/health` остаётся открытым для проверки состояния сервиса. Остальные защищённые GET API требуют действующую сессию или Bearer; изменения также проходят гард в обработчике.
- `GET /api/version` возвращает `{ "version": "abc1234" }` с коротким SHA запущенной версии или `{ "version": null }`, если метаданные коммита недоступны. Ответ не кэшируется и требует сессию или Bearer.

## Рабочие пространства ниш

`GET /api/niches` возвращает `{ niches, activeNicheId, isMasterMode }`. Для каждой неархивной ниши пользователя поле `avgErr7d` содержит [средний ERR активных каналов за семь календарных дней UTC](analytics-formulas.md#средний-err-в-хабе-ниш) или `null` при отсутствии подходящих данных. В мастер-режиме без пользователя список пуст.

`DELETE /api/niches/:id` удаляет собственную неархивную нишу и возвращает `{ success: true, activeNicheId }`. Для каналов удалённой ниши мониторинг отключается, если ни в одной нише не осталось активной подписки. История каналов сохраняется.

Если в `User.activeNicheId` хранится другая доступная ниша, ответ сохраняет её ID. Cookie `tgmon_niche` обновляется в этом случае только тогда, когда указывает на удалённую нишу. Если активная ниша удалена или недоступна, выбирается первая оставшаяся неархивная ниша по `sortOrder`, затем по `id`. Если таких ниш нет, API возвращает `activeNicheId: null` и очищает cookie.

## Каналы

| Метод и путь | Вход | Ответ / поведение | Гард в обработчике |
| --- | --- | --- | --- |
| `GET /api/channels` | – | Массив `ChannelMetrics` из overview, включая отключённые каналы | Нет |
| `GET /api/channels/compare` | Алиас `GET /api/stats/compare`: `ids` (2-4 ID через запятую) или legacy `a`, `b`, опционально `benchmarkTag`, `period=24h\|7d\|30d` | `{a,b,period,participants,comparison,benchmarkProfile}`; коды 400, 403, 404 | Да |
| `GET /api/channels/list-transfer` | – | Подписанный JSON-файл всех каналов из списка администратора; доступен только `ADMIN` | Да |
| `POST /api/channels/list-transfer` | JSON-файл экспорта, до 1 МБ и 5000 каналов | `{added,alreadyPresent}`; добавляет существующие каналы в личный список без `isMine`, дубли пропускает; 400 при неверном файле или подписи, 409 при отсутствующем канале | Да |
| `POST /api/channels` | `{ "input": "@example_channel", "isMine": false, "tags"?: string[] }` | 201, метрики добавленного или повторно активированного канала. Worker выполняет resolve и попытку backfill до ответа. При недоступном worker ответ 503, после 120 секунд ожидания ответ 504. При 504 операция в worker может продолжаться. | Да |
| `GET /api/channels/:id` | ID | `ChannelMetrics`; 400 при некорректном ID, 404 если канала нет | Нет |
| `PATCH /api/channels/:id` | Необязательные boolean `isActive`, `isMine` и массив строк `tags` (до 10 тегов по 30 символов) | Обновлённые метрики; назначение `isMine: true` снимает прежний флаг в транзакции; `tags` обновляет персональные теги в `UserChannel` | Да |
| `DELETE /api/channels/:id` | Необязательное `?permanent=true` | По умолчанию мониторинг отключается, ответ `{success,message,channel}`. С `permanent=true` пользователь удаляет только подписку текущей ниши. Без активных подписок общий канал отключается. Физическое удаление доступно только в системном контексте без `userId`. Ответ `{success,message}` | Да |
| `PUT /api/channels/:id/favorite` | `{ "isFavorite": true }` | `{ "success": true, "isFavorite": true }`; кэши метрик не сбрасывает | Да |
| `GET /api/channels/:id/ltv` | ID | `{ "ltv": [{ "hour": 1, "percent": 12.3 }, ...] }` либо `{ "ltv": [] }` | Нет |
| `GET /api/channels/:id/network` | ID | Совместимый плоский ответ `{ "outbound": [...], "inbound": [...] }`, ограниченный доступными каналами пользователя | Да |
| `GET /api/channels/:id/ad-price` | ID | `{estimatedPricePerPost,cpm,confidence,averageAdReach,averageReachCurve,priceSource,customAdPriceUah,customCpmUah,canEdit,retentionSummary}`; 404 если канал недоступен | Да |
| `PATCH /api/channels/:id/ad-price` | `{customAdPriceUah?,customCpmUah?}` | `{success,customAdPriceUah,customCpmUah,priceSource}`; 400 при неверных значениях, 403 для мастер-сессии, 404 при отсутствии личной подписки | Да |
| `GET /api/channels/:id/ad-attribution` | ID, `days=7|30|90` (по умолчанию 30) | `{periodDays,inbound,outbound,manualPlacements,summary,accessibleChannels}` с приростом +24/+48 ч, полями удержания (`retentionFormat`, `deletedAt`, `deletedAfterHours`, `lastCapturedViews`), привязанными сделками `AdPlacement` и сводкой фактических CPM/CPF | Да |
| `GET /api/channels/:id/ad-placements` | ID | `{placements}` – список сохранённых рекламных закупок (`AdPlacement`) текущего пользователя для канала `:id` | Да |
| `POST /api/channels/:id/ad-placements` | `{id?, targetChannelId?, donorChannelId, postId?, priceAmount, currency?, format?, status?, scheduledAt?, inviteLink?, actualJoins?, notes?}` | Создание (`201`) или обновление (`200`, по `id` или связке с `postId`) фактической сделки; проверяет доступ пользователя к обоим каналам и валидирует поля (`400`, `404`) | Да |
| `DELETE /api/channels/:id/ad-placements` | `?id=<dealId>` или `{id}` в теле | `{success:true,id}` – удаление записи `AdPlacement` текущего пользователя; `404` при отсутствии или чужой сделке | Да |

`input` принимает username, Telegram-ссылку или invite-ссылку уже доступного аккаунту чата. Неверный/пустой input даёт 400. Неудачный backfill сохраняет `lastError`, но не обязательно отменяет 201. Добавление, PATCH и DELETE очищают `metricsCache`/`bestTimeCache`.

Файл списка имеет вид `{ "version": 1, "channelIds": [1, 2], "signature": "..." }`. Подпись создаётся сервером и привязана к текущему `COLLECT_API_TOKEN`: изменение файла или смена ключа делает импорт недействительным. Импорт работает в пределах одного экземпляра сервиса и не запускает Telegram worker. Существующие личные подписки, включая флаг «Мой канал», не меняются; отключённые личные подписки не активируются автоматически. Назначить «Мой канал» можно позже на странице нужного канала.

`GET /api/channels/:id` использует `calculateChannelMetrics`, который не добавляет все поля overview (например, EP/консолидированный антифрод); для полной детализации используйте `/api/stats/channel/:id`.

`GET /api/stats/citation-network?channelId=123&days=30` возвращает `{focalChannelId,days,nodes,edges,discoveredHubs,propagation}`. `channelId` обязателен и должен входить в активные `UserChannel` пользователя; мастер-сессия без `userId` использует все активные каналы. `days` принимает 7, 30 или 90 (по умолчанию 30); неверные параметры дают 400, недоступный канал 404. Рёбра считают упоминания и пересылки по `Post.publishedAt`, исключают самоцитирования и отмечают встречное направление. Внешние узлы содержат только видимый в посте username, без метрик каналов из чужих списков. `discoveredHubs` использует фиксированные последние 30 дней и минимум два уникальных канала-источника. В граф включаются до 30 наиболее часто упоминаемых внешних username; пересылки с одним лишь Telegram ID не становятся рекомендацией. `propagation` содержит роль канала, `originRatio`, входящие и исходящие счётчики, среднюю подтверждённую задержку, топ цитируемых постов и последние цепочки. Эта часть всегда использует окно 30 дней и только каналы текущего пользователя; неизвестная задержка возвращается как `null`.

LTV строится по PostSnapshot для постов за 14 дней с ≥2 снимками и ранним замером до округлённого шестого часа; результат охватывает часы 1–72. Пустой LTV не означает отсутствие канала: отдельной проверки его существования нет. Network агрегирует сохранённые исходящие/входящие упоминания, а не обращается к Telegram за новым графом.

Новые PostSnapshot записываются только в первые 72 часа после публикации с интервалом от 45 минут. Записи старше 30 дней удаляются worker после основного цикла.

У ad-price отсутствие рекламы или пригодных просмотров возвращает 200 с `averageAdReach: null` и пустой кривой. `estimatedPricePerPost` при этом равен личной фиксированной цене, если она положительна, иначе `null`. Приоритет: `customAdPriceUah > 0`, затем `customCpmUah > 0`, затем нишевый CPM. `priceSource` принимает `custom_price`, `custom_cpm` или `niche_estimate`. PATCH принимает только целые неотрицательные значения до 2147483647 или `null` для сброса; пустое тело и неизвестные поля дают 400. `confidence` равен `high` при ≥3 рекламных постах, иначе `low`; это правило по числу постов, не статистический доверительный интервал. Все суммы и CPM указаны в гривнах.

## Статистика

| Метод и путь | Параметры | Ответ |
| --- | --- | --- |
| `GET /api/stats/overview` | – | `{myChannel,channels,totalChannels,activeChannels,lastGlobalUpdate}` |
| `GET /api/stats/dashboard` | Нет тела | KPI, `avgErr`, `avgScore`, topGainers/topLosers, 30-дневные UTC-ряды `postsTimeline`/`subscribersTimeline` (русские подписи `dd MMM`) только по активным каналам из `ChannelMetricDaily` (с fallback на `Post`/`Snapshot` для нематериализованных каналов) |
| `GET /api/stats/channel/:id` | `period=24h`, `7d` или `30d`, default `7d` | `{channel,myChannel,period,scoreBreakdown,membersHistory,postsDistribution,vrHistory,heatmapData,myHeatmapData,recentPosts,popularReactions,contentTypePerformance,contentFormatLeaders,postLengthAnalytics,timelineEvents,silencePeriods}` |
| `GET /api/stats/channel/:id/activity` | Положительный ID канала | `{timeZone,rows}`: 48 часовых строк с `hourStart`, `sampledAt`, `membersCount`, `membersDelta`, `posts[]`, `reactionsAdded`, `forwardsAdded`; 400 при неверном ID, 404 без доступа к каналу |
| `GET /api/stats/compare` | `ids` (2-4 ID через запятую) либо `a`, `b`; опционально `benchmarkTag` и `period` (`24h`, `7d`, `30d`) | `{a,b,period,participants,comparison,benchmarkProfile}`; 400 при неверных параметрах, 403 без доступа к существующему каналу, 404 если канал или каналы тега не найдены |
| `GET /api/stats/best-time` | Нет параметров | `{timeZone,bestDay,bestHour,score,avgViews,avgVr,postCount,heatmap}` или `null`, если нет активных конкурентов |
| `GET /api/stats/trends` | – | Последний сохранённый trend: `{createdAt,data}`; `null` при отсутствии/невалидном JSON, новую генерацию не запускает |
| `GET /api/stats/demographics/:id` | Положительный Int ID | Последний языковой снимок; контракт ниже |
| `GET /api/analytics/newsjacking` | `hours=24\|48\|72` (default `48`), необязательные `tag` (до 30 симв.), `niche` (до 64 симв.), `minChannels` (`2..10`, default `2`) | `{windowHours,analyzedPostsCount,totalClusters,uncoveredByMyChannelCount,clusters,speedLeaderboard,tag,niche,myChannelId,availableTags}`; 400 при неверных параметрах |

Эти GET доступны с Web UI-сессией или Bearer; у `/api/stats/channel/:id/activity` есть дополнительный гард в обработчике: обычный пользователь должен иметь личный `UserChannel`. Overview/dashboard/detail кэшируются в web на 5 минут, best-time на 30 минут; activity не кэшируется. `getDashboardStats` переиспользует уже закэшированный `overview` из `metricsCache` при совпадении ключа. Detail берёт EP и «Мой канал» из загруженного overview; при пустом кэше overview рассчитывается и сохраняется для следующих запросов. Если в overview нет «Моего канала», detail выполняет резервный поиск. При расчёте `benchmarkTag` в `GET /api/stats/compare` (и `/api/channels/compare`) уже загруженные `ids` переиспользуются, а остальные активные каналы папки догружаются батчами не более 4 параллельных вызовов `getChannelDetailStats`. Неизвестное значение period заменяется на `7d`. Best-time использует VR и количество постов; `avgVr` уже в процентах. Дни и часы слотов берутся в `APP_TIMEZONE` (по умолчанию `Europe/Moscow`).

Activity группирует последние 48 календарных часов по UTC, а UI показывает их в `timeZone` приложения. В каждом часе используется последний `Snapshot`; `membersDelta` считается только при наличии замера в предыдущем соседнем часе, иначе `null`. Посты привязаны к часу `publishedAt`; `isForwarded` показывает, что пост канала переслал запись другого канала. `reactionsAdded` и `forwardsAdded` отражают положительные изменения счётчиков уже известных постов, замеченные worker в этом часе, а не точное время действий пользователей. Первый доступный счётчик служит базой. Старую почасовую историю реакций и пересылок восстановить нельзя; сбор обновляет до 200 последних сообщений канала за цикл.

`GET /api/analytics/newsjacking` ограничивает выборку активными доступными пользователю каналами (`UserChannel`) и до 5000 нерекламных неудалённых постов за выбранное окно часов (`hours`), детерминированно группирует сквозные инфоповоды в `clusters` (`NewsTopicCluster`) и строит рейтинг оперативности `speedLeaderboard` (`ChannelReactionSpeedSummary`) без обращений к LLM.

### Демография

```json
{
  "demographics": {
    "capturedAt": "2026-09-16T00:00:00.000Z",
    "languages": [{ "code": "en", "name": "English", "percent": 100 }],
    "countries": null,
    "geographyStatus": "unsupported",
    "notificationsEnabledPercent": 24.5
  }
}
```

- Некорректный ID: 400. Несуществующий канал или канал вне активной ниши пользователя: 404. Сервисный Bearer сохраняет доступ к каналам без привязки к нише.
- Нет снимка: 200 и `{ "demographics": null }`. Причина отсутствия из этого ответа не определяется.
- Повреждённые доли или ошибка БД: 500 с безопасным сообщением.
- `languages` отсортированы по убыванию доли. Страны не определяются по языкам; `countries: null` не означает нулевую аудиторию.
- `notificationsEnabledPercent` содержит процент подписчиков канала с включёнными уведомлениями (`0..100`, float с одним знаком после запятой) или `null`, если значение не получено из Telegram API.
- API читает БД. Отдельный cron worker собирает демографию активных каналов, отмеченных «Мой канал» глобально или хотя бы в одной активной пользовательской подписке, если за текущую неделю ещё нет снимка. Telegram должен разрешать просмотр статистики.

## Поиск постов

`GET /api/posts/search`: GET с query-параметрами, доступен после входа или с Bearer.

| Параметр | Значение |
| --- | --- |
| `channelId` | Необязательный положительный ID; без него выполняется глобальный поиск |
| `q` | Подстрока текста, поиск без учёта регистра |
| `dateFrom`, `dateTo` | Даты публикации в формате `YYYY-MM-DD` для поиска по каналу. Обе границы включены, от `00:00:00.000Z` начальной даты до `23:59:59.999Z` конечной даты (UTC) |
| `minViews`, `maxViews` | Границы просмотров |
| `type` | `all` по умолчанию; `ads` выбирает сохранённые `Post.isAd: true`, `partners` использует текстовые маркеры |
| `limit`, `offset` | Пагинация; `limit` от 1 до 50, `offset` от 0 до 100000 |
| `sortBy` | Старые значения: `date`, `views_desc`, `views_asc`; глобальный поиск: `publishedAt`, `views`, `er`, `err`, `forwards` |
| `onlyAds` | `true` выбирает сохранённые рекламные посты; `false` оставляет все посты |
| `advertiser` | Необязательный `@username` рекламируемой цели; выбирает только рекламные посты с соответствующим `Mention` |
| `onlyViral` | `true` оставляет только вирусные посты по 30-дневной базовой линии канала; сочетается с остальными фильтрами |
| `onlySaved` | `true` оставляет только посты, сохранённые текущим пользователем в персональные закладки (`UserSavedPost`); сочетается с поиском и Ad Spy |
| `niche` | Ниша из `UserChannel` для обычной сессии или из `Channel` для мастер-сессии |
| `tag` | Необязательный персональный тег канала из `UserChannel.tags` (до 30 символов) |
| `days` | `7`, `14`, `30` или `90`; по умолчанию 30 в глобальном поиске |
| `includeCreatives` | `true` / `1` включает кластеризацию рекламных креативов по расширенной выборке (до 250 подходящих рекламных постов) независимо от текущей страницы пагинации |
| `creativesSortBy` | Сортировка `creativeClusters`: `placementsCount` (по умолчанию), `totalViews` или `avgErr` |

`posts[].text` - обычный текст или `null`. Для успешно собранной статьи это текст, извлечённый из `richMessage`, а не HTML и не набор блоков Telegram. Нового поля или отдельного endpoint статей нет. При неудачной догрузке сохраняется прежний текст, если он был; причина отсутствия текста отдельным полем не возвращается.

Ответ: `{posts,total,absoluteTotal}` (и `creativeClusters`, если активен `onlyAds`, `type=ads` или `includeCreatives`). `posts` содержит строковые messageId/groupedId, результат `detectAd` в `ad`, `reactionBreakdown` как массив `{emoji,count}` или `null`, а также `isViral`, `viralReasons`, `viralPrimaryReason` и `viralMultiplier`. Последний равен `null` без вирусной причины. total учитывает фильтры, absoluteTotal учитывает все посты канала. Поиск реализован Prisma `contains`, без полнотекстового ранжирования. Фильтр `ads` использует сохранённый флаг `Post.isAd`, как и `adShare`; при сборе этот флаг выставляется по `detectAd.isAd || detectAd.isPartner`. Поле `ad` описывает маркеры из текущего текста и может отличаться от сохранённого флага, если текст изменился после классификации.

Запросы страницы `/posts` передают `days` (а в режиме Ad Spy также `includeCreatives=true`) и получают `{posts,total,channels,niches,tags,creativeClusters?}`. В `creativeClusters` каждый элемент (`AdCreativeCluster`) содержит `clusterId`, `sampleText`, `normalizedPreview`, `advertisers`, `placementsCount`, `uniqueChannelsCount`, `totalViews`, `avgViews`, `avgEr`, `avgErr`, `maxErr`, `firstSeenAt`, `lastSeenAt`, `bestPlacement` и `posts`. В каждом посте есть источник, сохранённый `isAd`, ER/ERR, `hasImage`, уникальные `@упоминания` по `Mention`, поля закладок и контент-плана (`isSaved`, `savedNote`, `savedAt`, `savedStatus`, `savedPlannedFor`, `savedDraftText`), а также поля удержания и сохранённого охвата (`deletedAt`, `deletedAfterHours`, `retentionFormat`, `lastCapturedViews`). Посты доступны только из активных `UserChannel` текущего пользователя и активных `Channel`; мастер-сессия без `userId` видит все активные каналы. Без `onlyViral` сортировка ER/ERR выполняется в PostgreSQL до пагинации, с пустыми метриками в конце. При `onlyViral=true` поиск отбирает до 5000 последних подходящих постов-кандидатов (`publishedAt DESC, id DESC`), классифицирует их по 30-дневной базовой линии каждого канала, затем сортирует и применяет `offset`/`limit`; `total` отражает число вирусных результатов. Некорректные параметры дают 400. Старые запросы `RecentPosts` с `channelId`, `dateFrom`/`dateTo`, `minViews`/`maxViews`, `type` и прежними значениями `sortBy` сохраняют ответ `{posts,total,absoluteTotal}`, но также проходят проверку доступа к каналу.

`GET /api/posts/:id/image` требует доступ к активному каналу публикации и возвращает 404 для недоступного поста или отсутствующего изображения. Ответ с байтами изображения имеет `Cache-Control: private, no-store`.

`GET /api/posts/saved`, `POST /api/posts/saved`, `PATCH /api/posts/saved` и `DELETE /api/posts/saved` управляют персональными закладками, заметками и карточками контент-плана (`UserSavedPost`):
- `GET /api/posts/saved`: возвращает `{savedPosts: [{id, postId, note, status, plannedFor, draftText, createdAt, updatedAt}], recommendations: {slots, formatGuidance}}` для текущего пользователя (для мастер-сессии без `userId` - `{savedPosts: [], recommendations: {slots: [], formatGuidance: null}}`). Поле `recommendations.slots` содержит ближайшие свободные окна на 7 дней вперёд по `best-time`, а `formatGuidance` - ориентир оптимальной длины и структуры постов для «Моего канала».
- `POST` и `PATCH /api/posts/saved`: принимают `{postId, note?, status?, plannedFor?, draftText?}` (`note` - до 500 символов, `status` - `'idea' | 'in_progress' | 'ready' | 'published'`, `plannedFor` - ISO-дата или `null`, `draftText` - черновик адаптации до 4000 символов). При обновлении изменяются только переданные поля; при создании по умолчанию ставится `status: 'idea'`. Проверяют наличие активной подписки `UserChannel` пользователя на канал поста (иначе 403; при отсутствии поста - 404) и выполняют идемпотентный upsert по `[userId, postId]`, возвращая `{savedPost}`.
- `DELETE /api/posts/saved?postId=123` (или `{postId}` в теле): удаляет закладку текущего пользователя и возвращает `{success: true, postId}`.

`GET /api/posts/drafts`, `POST /api/posts/drafts`, `GET /api/posts/drafts/:id`, `PATCH /api/posts/drafts/:id` и `DELETE /api/posts/drafts/:id` управляют черновиками Студии автора (`PostDraft` + `PostDraftReference`) для «Моего канала»:
- `GET /api/posts/drafts`: поддерживает необязательные `?status=idea|in_progress|ready|published` и `?coverageDays=7|30|90`. Возвращает `{drafts, recommendations, coverage, voiceProfile}`, где каждый черновик может быть без референсов (пост с нуля) либо содержать от 1 до 5 референсных постов, варианты хуков/CTA (`variants`) и статус замеров `publicationResult`.
- `GET /api/posts/drafts/:id` возвращает `{draft}` с результатом связанной публикации без расчёта сводки, рекомендаций и профиля голоса. Для чужой карточки, другой ниши, отсутствующей записи или отсутствия активной ниши ответ одинаковый (404). Неверный ID даёт 400. Мастер-вход без пользователя получает пустой список и 403 при запросе карточки или записи.
- Во всех ответах с карточками есть `revision` (начиная с 1) и `brief` (по умолчанию `{}`). В `references` попадают только неудалённые посты активных каналов с действующим доступом через `UserChannel` в текущей нише. Отзыв доступа скрывает референс, сохраняя связь в БД.
- `GET /api/posts/drafts?scope=studio` для персональной сессии с активной нишей возвращает только `{userId, nicheId}`. Редактор проверяет контекст до чтения локальных копий. Для существующей карточки используются те же поля из GET по ID.
- Студия передаёт в POST и PATCH `X-Studio-User` и `X-Niche-Id`. Несовпадение переданного ID с авторизованным пользователем или разрешённой нишей блокирует запись (403). Эти заголовки не предоставляют доступ. При конфликте PATCH с `X-Studio-User` ответ 409 включает актуальный `draft` для сравнения под той же блокировкой.
- Необязательный `creationKey` в POST должен быть UUID v4 (иначе 400). Повтор для того же пользователя, ниши и ключа возвращает 200 и `{draft, replayed: true}` без повторного изменения данных или истории. Если текст или редакция разошлись, Студия предлагает сравнение. Для отдельной копии используется новый ключ.
- `POST /api/posts/drafts`: создаёт черновик `{creationKey?, brief?, title?, draftText?, status?, plannedFor?, note?, targetFormat?: 'text' | 'media', referencePostIds?: number[], variants?, sourceAnalysisId?, targetChannelId?}` (`201`, до 5 уникальных `referencePostIds`, `draftText` до 8000 симв.). Проверяет доступ к каждому референсу через `UserChannel` (`403`/`404`). Для `sourceAnalysisId` требуется сохранённый разбор `post_analysis` владельца в той же нише (иначе 404).
- `PATCH /api/posts/drafts/:id`: частично обновляет поля черновика и/или заменяет список `referencePostIds` или привязывает вышедший пост `publishedPostId` своего `isMine` канала (переносит 24ч/48ч точки сравнения с 30д истории аналогичных постов и переводит статус в `published`).
- Студия и доска передают в PATCH `expectedRevision` из открытой карточки (целое число от 1 до 2147483647, иначе 400). При несовпадении сервер отвечает 409 до изменения полей, референсов, замеров или связей. Ввод остаётся в редакторе. Успешный PATCH возвращает `{draft}` с увеличенной на 1 редакцией. Старые клиенты могут опустить `expectedRevision`, тогда запись проходит без проверки номера и также увеличивает его.
- `brief` в POST и PATCH принимает объект с необязательными строковыми полями. Лимиты в единицах UTF-16 после удаления пробелов по краям. Тема `topic`, цель `goal` и аудитория `audience` до 600, угол подачи `angle` и интонация `tone` до 300, желаемый объём `desiredLength` до 100, обязательные факты `requiredFacts` до 2000, основной тезис `thesis`, ограничения `constraints` и пожелания `additionalInstructions` до 1000. Неизвестное поле, неверный тип или превышение лимита дают 400. Формат `targetFormat`, личная заметка и варианты AI хранятся отдельно.
- В PATCH пропущенные поля брифа не меняются. Например, `{"expectedRevision":2,"brief":{"angle":null,"topic":"Разбор кейса"}}` удаляет угол и меняет тему. Пустая строка тоже очищает поле. `"brief":null` очищает весь бриф, `"brief":{}` сохраняет его. Пропущенный `referencePostIds` сохраняет все связи, явный массив заменяет их.
- `DELETE /api/posts/drafts/:id`: удаляет черновик текущего пользователя (`404` для чужих или отсутствующих записей).
- `POST /api/posts/drafts/preview` и `POST /api/posts/drafts/:id/preview`: безопасно отправляют двухшаговое тестовое HTML-превью (служебная строка + чистый пост) строго в личный диалог (`chat.type === 'private'`) текущего пользователя в Telegram-боте (`User.telegramChatId` либо `User.telegramSub`, без чтения `chatId` из тела и без fallback на `TELEGRAM_CHAT_ID`). Проверяют лимит `1024`/`4096`, корректность Telegram HTML и `getChat` (`400`, `403`, `404`, `422` если пользователь ещё не нажал `/start`, `502`/`503`). В Telegram-боте для этого также доступны личные команды `/drafts [ready|work|idea|all]` и `/preview <id>`.

#### История черновика

История загружается по запросу. Снимок хранит только `title`, `draftText` с Telegram HTML, `brief` и `targetFormat`. Редактор передаёт причину при сохранении. До принятия предложение AI остаётся в памяти редактора отдельно от рабочего текста.

- POST и PATCH черновика принимают `versionReason`. По умолчанию `manual`, включая сохранение текста с доски. Для генерации и альтернативы используется `ai_generation`, для правок, хука и CTA используется `ai_edit`. Режим `autosave` обновляет рабочую редакцию без снимка на каждую паузу. Неизвестная причина даёт 400.
- Первая содержательная запись создаёт исходную версию. Если у карточки ещё нет истории, перед первой заменой сохраняется исходное состояние, в том числе при PATCH с `autosave`. Перед заменой через AI сохраняется и изменившийся рабочий текст. Отдельное изменение плана, заметки, вариантов, референсов или привязки публикации не добавляет версий. Одинаковые соседние снимки не дублируются.
- `GET /api/posts/drafts/:id/versions` возвращает `{revision, limit: 50, versions}` от новых к старым. У каждой версии есть `id`, `number`, `createdAt` (ISO UTC), `reason` и четыре поля снимка. Причины в истории: `initial`, `manual`, `checkpoint`, `ai_generation`, `ai_edit`, `before_restore`, `restore`.
- `POST /api/posts/drafts/:id/versions` фиксирует контрольную точку. Тело `{expectedRevision, working?}`. Поле `working` принимает изменения четырёх полей снимка по правилам PATCH. Они сохраняются в рабочей карточке. Без `working` фиксируется состояние из БД.
- `POST /api/posts/drafts/:id/versions/:versionId/restore` принимает такое же тело. Сначала сохраняются отличающиеся рабочие данные из БД и редактора, затем выбранное содержимое целиком заменяет четыре поля и фиксируется в конце истории. Плановая дата, статус, заметка, варианты, референсы, связь с публикацией и замеры остаются прежними.
- Обе операции записи возвращают `{draft}` и увеличивают `revision` на 1 даже при совпадении снимков. Обязательный числовой `expectedRevision` проверяется под блокировкой карточки в той же транзакции, что запись и удаление лишних версий. Конфликт даёт 409 без изменений. Некорректные ID, редакция или содержимое дают 400, мастер-вход без пользователя получает 403. Недоступный черновик, другая ниша или версия другой карточки дают 404.
- `POST /api/posts/drafts` с единственным полем `{"copyFrom":{"draftId":7,"versionId":12}}` проверяет источник по владельцу, активной нише и обоим ID. Возвращает 201 и независимую идею с содержимым версии и собственным номером редакции 1. Канал выбирается как при обычном создании. План, референсы, публикация и результаты не копируются.

`GET /api/posts/advertisers?days=7|30&niche=...` требует авторизации. По умолчанию период 30 дней, `niche` необязательна. Ответ `{days,niche,advertisers}` содержит для каждого `@username` число размещений и каналов-доноров, их список, суммарный и средний известный охват, оценку `estimatedSpendUah`, первую и последнюю дату, а также `isTrackedChannel` и `channelId`. Источники ограничены активными каналами текущего пользователя; ID чужого отслеживаемого канала не возвращается. При неизвестных просмотрах охват и бюджет равны `null`.

`POST /api/posts/analyze` принимает `{ "postIds": number[] }` (`1..5` положительных целых ID), проверяет активную подписку `UserChannel` на канал каждого поста (`400`, `403`, `404`) и возвращает детерминированный `PostAnatomyResponse` без обращений к LLM: сравнение каждого поста с 30-дневной медианой того же канала и признака `isAd` (при `< 5` базовых постов возвращает `baseline.status = 'insufficient'`), кривую LTV до 72ч (`PostSnapshot` / `PostViewSnapshot` / `PostPerformanceCheckpoint`), 48-часовой импульс реакций/пересылок из `PostEngagementHour`, анатомию текста (UTF-16 длина, лимиты `1024`/`4096`, структурные сигналы) и сверку с форматом «Моего канала».

## AI-отчёты

Все тринадцать маршрутов используют **POST** и явно проверяют общий гард: UI-сессию или Bearer (через `withAiOperation`). Тело JSON. Все используют сохранённый в `SystemSetting` ключ OpenRouter с резервом `OPENROUTER_API_KEY` и сохранённую модель с резервом `z-ai/glm-5.3-flash`. Стандартный timeout `callOpenRouter` равен `60` секундам; для ресурсоёмких запросов рассуждающих моделей применяются `OPENROUTER_LONG_TIMEOUT_MS = 150` секунд (`/api/ai/post-analysis` и `/api/ai/post-studio/draft`) и `OPENROUTER_EDIT_TIMEOUT_MS = 120` секунд (`/api/ai/post-studio/transform`), ниже 180-секундного lease `AiProviderCall`.

| Путь | Тело | Выборка / основание | Успешный ответ | Тип в AiReport |
| --- | --- | --- | --- | --- |
| `/api/ai/metrics-explainer` | `{channelId, period?: "24h" \| "7d" \| "30d"}` | Рассчитанные метрики канала (`getChannelDetailStats`: подписчики, дельты, VR, ER, ERR, True ERR, CR, частота постинга, форматы, реакции, рекламная нагрузка, цитируемость, EP, антифрод и бенчмарк ниши) | `{explainer: string}` | `metrics_explainer` |
| `/api/ai/summary` | `{channelId, days?: 7}` | До 50 текстовых постов за период | `{summary: string}` | `summary` |
| `/api/ai/super-report` | `{channelId}` | Последние 50 текстовых постов канала | `{summary: string}` | `super_report` |
| `/api/ai/compare` | `{channelId, days?: 7}` | Целевой канал и «Мой канал», до 50 постов каждого | `{summary: string}` | `compare` |
| `/api/ai/trends` | Не требуется | До 10 текстовых постов на каждый активный канал из списка пользователя за 48 часов; мастер-сессия без `userId` использует все активные каналы | JSON-объект LLM | `trend` |
| `/api/ai/content-gap` | `{myChannelId?, days?: 14}` | До 40 постов «Моего канала» и топ-60 постов активных каналов-конкурентов пользователя за период (приоритет персональной нише при наличии от 2 конкурентов) | `{contentGap: string, reportId: number \| null}` | `content-gap` |
| `/api/ai/audience` | `{channelId, days?: 7}` | До 20 текстовых постов | `{audience: string}` | `audience` |
| `/api/ai/persona` | `{channelId}` | До 30 последних текстовых постов (только для роли `ADMIN`; для `USER` возвращает `403`) | `{persona: string}` | `persona` |
| `/api/ai/action-plan` | `{reportId}` | Существующий отчёт | `{summary: string}` | `action_plan` |
| `/api/ai/compare-reports` | `{reportId1, reportId2}` | Два существующих отчёта | `{summary: string}` | `evolution` |
| `/api/ai/post-analysis` | `{postIds: number[]}` (`1..5`) | Выбранные 1..5 постов + детерминированные отклонения от 30д нормы их каналов + ориентир «Моего канала» | `{analysis: PostAnalysisAiResult, meta: PostAnalysisReportMeta}` + заголовок `X-AI-Operation-Id` | `post_analysis` (сохраняется только явно через `POST /api/reports/post-analysis`) |
| `/api/ai/post-studio/draft` | `{draftId?, referencePostIds?, topic?, angle?, draftText?, brief?, dialogue?, proposal?, targetFormat?: 'text' \| 'media'}` | Профиль голоса «Моего канала» за 60д + анатомия `0..5` референсных постов | `{result: PostStudioDraftAiResult, inspection: TelegramTextInspection, voiceProfile}` | Не создаёт `AiReport` (идемпотентность `AiOperation` с `kind='post-draft'`) |
| `/api/ai/post-studio/transform` | `{draftId?, action?, draftText?, brief?, dialogue?, proposal?, mode?, selection?: {start, end}, targetFormat?: 'text' \| 'media', instruction?}` | Профиль голоса «Моего канала» + текущий текст черновика (`shorten` \| `punch_hook` \| `adapt_voice` \| `add_cta` \| `structure_bullets`) | `{result: PostStudioTransformAiResult \| StudioFragmentResult, inspection: TelegramTextInspection}` или `{result: StudioAdvice}` | Не создаёт `AiReport` (идемпотентность `AiOperation` с `kind='post-transform'`) |

Если `days` передан, он должен быть целым числом от 1 до 90. По умолчанию `summary`, `compare` и `audience` используют 7 дней, `content-gap` использует 14 дней и ограничивает выборку 30 днями. Обязательные `channelId`, `reportId`, `reportId1` и `reportId2` принимают положительный ID в диапазоне PostgreSQL `integer` числом или десятичной строкой. Некорректные значения возвращают `400` до резервирования AI-операции. Проверки доступа сохраняют `403` для недоступных данных и запрещённых ролей.

Статьи участвуют через `Post.text` наравне с обычными текстовыми публикациями. Дополнительно ограничивается длина контента в промпте: summary и trends - 30 000 символов, super-report - 80 000, compare - по 15 000 на канал. Это лимиты строк в коде, а не лимиты токенов. Audience/persona ограничивают число постов, без отдельного `substring` для всего контента. Восстановление текста не меняет существующие AiReport; новые отчёты запускаются отдельно.

Поля summary/audience/persona содержат **строку**, обычно с JSON от LLM; это не уже распарсенный объект. Ошибки обязательных параметров дают 400; отсутствие контента/канала/отчёта даёт 400 или 404 согласно конкретному обработчику. AbortError даёт 504, сбой соединения с OpenRouter даёт 503 с русским сообщением для повторной попытки, остальные сбои дают 500. Запрос генерации не повторяется автоматически, чтобы не создать второй платный запрос, если первый был обработан до обрыва соединения. `saveAiReport` перехватывает ошибку записи, поэтому 200 не гарантирует наличия отчёта в истории.

### Диалог Студии

- Оба маршрута принимают текущий `draftText` и отдельное непринятое `proposal` целиком, до 8000 символов UTF-16 каждый. `brief` проходит проверку полей брифа черновика. Для генерации нужна тема (`topic` или `brief.topic`, до 600) либо референсы. Угол подачи до 300 символов.
- `dialogue` содержит до четырёх последних пар `{instruction, summary}` с непустыми строками до 1000 и 2000 символов соответственно. Приложение передаёт в запрос только задание, редакционные поля и контекст. Заметка для себя не входит в промпт.
- Для `transform` передайте одно из пяти действий с текстом или предложением и необязательной инструкцией либо свободную `instruction` до 1000 символов без действия. По умолчанию `mode=edit` возвращает предложение, резюме, варианты и при наличии `channelVoiceNotes`. Для свободной правки ответ содержит `action=custom`. Режим `advice` принимает свободную инструкцию и возвращает только `{kind: 'advice', summary, channelVoiceNotes}` внутри `result`, без подмены текста и инспекции.
- Ошибки ввода дают 400 до резервирования. Студия фиксирует `X-Studio-User` и для персонального сеанса `X-Niche-Id`. Несовпадение с авторизованным контекстом или отсутствие доступа к источнику даёт 403. Лимит или блокирующий бюджет даёт 429.
- Студия всегда передаёт `dialogue`, в том числе пустой массив. Для запросов с `dialogue`, `proposal` или свободной инструкцией без действия журнал хранит хеш и служебные сведения без тела ответа. Повтор с тем же ключом возвращает 202 при выполнении, 409 при неизвестном исходе, 410 после завершения без повторного вызова модели. Прежние запросы генерации и пяти действий без контекста диалога сохраняют выдачу результата по ключу.

#### Правка выделенного фрагмента

`POST /api/ai/post-studio/transform` принимает `mode: "fragment"`, `instruction`, исходный `draftText`, `targetFormat` и `selection: {start, end}`. Границы считаются в UTF-16 исходной строки с разметкой, начиная с нуля, правая граница исключена. Команды панели передают готовые инструкции. При уточнении `proposal` содержит только предыдущую замену. Без режима фрагмента сохраняется прежний контракт целого поста.

- До резервирования проверяются режим, отсутствие `action`, целые индексы, видимый текст, целостность символов, тегов, атрибутов и сущностей, парность разметки исходника и выделения. Потерянный диапазон или `selection` вне режима фрагмента дают 400.
- В ответе `result` содержит только `{replacement, summary}`. Поле `inspection` относится ко всему итоговому посту. Сервер и браузер независимо собирают его через `draftText.slice(0, start) + replacement + draftText.slice(end)`. Пустая или некорректная замена, нарушение Telegram HTML, превышение 8000 символов с разметкой или 1024/4096 видимых символов для media/text дают 502. Автоматического обрезания нет.
- Результат хранится в памяти диалога до решения автора. Устаревший диапазон не переносится на новый текст. Принятие использует `ai_edit`. Создание, PATCH и восстановление сохраняют крайние пробелы и переносы `draftText`.

При принятии Студия завершает запись исходника через обычный POST или PATCH с `versionReason=autosave`, если это необходимо. Затем отправляет PATCH с последней подтверждённой `expectedRevision`, заголовком, текстом, вариантами и причиной `ai_edit` или `ai_generation`. Оба шага занимают одну очередь записи. Между ними другая вкладка может изменить карточку, тогда второй шаг вернёт 409. Клиент меняет рабочий текст только после подтверждения. Отдельная копия предложения использует POST с собственным `creationKey`, статусом `idea`, брифом, форматом, референсами и вариантами без связи с публикацией. Снимки и восстановление описаны в [истории черновика](#история-черновика).

### Экспорт и явное сохранение

`POST /api/reports/post-analysis` принимает `{ "operationId": string }`, проверяет завершённую операцию `AiOperation` (`kind = 'post-analysis'`, `status = 'SUCCEEDED'`) и принадлежность текущему пользователю (`400`, `403`, `404`), и идемпотентно сохраняет `AiReport` с типом `post_analysis` (`{ reportId, alreadySaved }`). Для одноканальной подборки проставляет `channelId`, для кросс-канальной оставляет `channelId = null`.

`GET /api/reports/:id/export` возвращает HTML-документ отчёта (`text/html`) после авторизации в middleware и проверки доступа к записи. После физического удаления канала отчёт остаётся доступен по прежним правилам. Архив, просмотр и экспорт показывают «Канал недоступен» при отсутствии названия, сохраняя особые подписи для трендов и подборок публикаций. Скачанный файл отображается без сети благодаря встроенным стилям. Название канала и строковые поля сохранённого JSON экранируются перед вставкой в HTML. Невалидный ID даёт 400 с текстом, отсутствующий отчёт даёт 404 с текстом, ошибка разбора/рендера даёт 500 с HTML. Это не PDF-endpoint; клиентский PDF-экспорт реализован отдельно.

`DELETE /api/reports/:id` физически удаляет запись `AiReport` после проверки UI-сессии или Bearer. Успех: 200 и `{success:true}`; некорректный ID: 400, отсутствующий отчёт: 404, ошибка БД: 500. После удаления страница отчёта и его HTML-экспорт недоступны. Уже скачанные пользователем файлы не затрагиваются.

## События

- `GET /api/events`: `{events}`, нескрытые события по дате с привязанными постами и каналами. Для пользовательской сессии Prisma выбирает только события и упоминания из активных каналов выбранной ниши. Пустая ниша возвращает `{events: []}`. Бот выбирает источники из активных каналов пользователя во всех его нишах. Архивные даты доступны в веб-календаре и при открытии карточки бота по ID. Упоминания из явно распознанных дайджестов исключены из ответа, а карточки без других упоминаний скрыты. Совпавшие карточки отображаются одной карточкой со ссылками на все исходные посты. `imageUrl` указывает на сохранённое изображение одного из видимых исходных постов или равен `null`; байты изображения в JSON не включаются. Данные в БД не удаляются. Доступ требует UI-сессию или Bearer через middleware. POST на этом пути не реализован.
- `POST /api/events/scan`: без тела; выбирает до 2000 постов за 14 дней без `eventMentions` и `eventsScannedAt`. Явные дайджесты отбрасывает до OpenRouter Decisions API и отмечает проверенными. Модель `~typesafe/jev-latest` оценивает анонс, пять признаков для ранжирования и отдельные условия: один основной будущий анонс (от 0.5), конкретная дата с условием участия (от 0.5), не отчёт о прошедшем событии (ниже 0.8), не дайджест (ниже 0.8). После успешного Jev отклонённые посты отмечаются проверенными. При ошибке Jev включается прежний фильтр по ключевым словам, не прошедшие его посты остаются для повторной проверки. До 100 отобранных постов передаются в генеративную модель (таймаут 120 секунд) для извлечения деталей; они отмечаются проверенными только после успешного сохранения результата. Сканер пропускает элементы ответа модели с некорректной датой, пустым заголовком или без действительного ID исходного поста из выборки. В `parsedEvents` входят события, для которых сохранены связи с исходными постами. После сохранения дубли с датой от полуночи UTC 60 дней назад транзакционно сливаются с переносом связей и персональных скрытий. Для подстрочного совпадения по заголовку короткий вариант должен содержать не менее 16 символов и двух информативных слов. Ответ: `{success:true,savedCount,parsedEvents,selectionMode}`, где `selectionMode` равен `jev`, `keyword_fallback` или `no_candidates`. Маршрут явно проверяет UI-сессию или Bearer. Серверный worker может вызвать этот же маршрут по расписанию `EVENTS_SCAN_CRON`; пустая настройка отключает cron.
- `PATCH /api/events/:id/dismiss`: без тела, для пользовательской сессии записывает персональное скрытие в `UserDismissedEvent` (или устанавливает `Event.dismissedAt` для мастер-сессии без `userId`) и возвращает `{success:true}`. Повторный вызов также возвращает успех. Некорректный ID даёт 400, отсутствующее событие даёт 404. Маршрут проверяет UI-сессию или Bearer; для cookie-запроса требуется совпадающий `Origin`. Связи EventMention остаются, поэтому прежние посты не сканируются снова, а новые анонсы могут привязаться к скрытому событию при совпадении даты и названия. Аналогичный механизм скрытия доступен через команду Telegram-бота `/dismiss <id>` (`/hide <id>`).
- `GET /api/posts/:id/image`: отдаёт сохранённое изображение поста с исходным `Content-Type`; 400 при некорректном ID, 404 при отсутствии изображения. Доступ требует UI-сессию или Bearer через middleware. Изображение появляется после прохода сборщика по соответствующему посту.

## Настройки

Сохранённый ключ OpenRouter имеет приоритет над `OPENROUTER_API_KEY`. Если расшифровка не удалась, `GET /api/settings` и AI-запросы используют ключ окружения. При отсутствии обоих ключей `hasToken` равен `false`, а `tokenSource` и `tokenPreview` равны `null` для ADMIN. Ни открытый ключ, ни шифротекст в ответ не попадают.

`GET /api/settings` возвращает `{settings}`; при первом чтении создаёт запись `global` с текущей моделью по умолчанию. Поле `aiToken` не возвращается. Вместо него доступны `hasToken`, `tokenPreview` (до четырёх последних символов, для коротких ключей скрыто полностью) и `tokenSource` (`saved`, `environment` или `null`). Полный объект доступен роли `ADMIN`, включая сервисный Bearer. Роль `USER` получает только `aiProvider`, `aiModel` и `hasToken`.

`POST /api/settings` принимает `{aiProvider,aiModel,aiToken,clearToken,digestEnabled,digestHour}` и возвращает `{success:true,settings}` без полного токена. Оба поля дайджеста необязательны: `digestEnabled` должен быть boolean, `digestHour` целым числом от 0 до 23 (UTC); неверные значения дают 400. Для ADMIN ответы GET и POST содержат `lastDigestAt` (время последней успешной отправки или `null`). Поддерживается `aiProvider: "openrouter"`; пустая модель выбирает `z-ai/glm-5.3-flash`. Пропущенный, пустой или маскированный `aiToken` не меняет сохранённый ключ. Для явного удаления сохранённого ключа передайте `clearToken: true`; если задан `OPENROUTER_API_KEY`, он продолжит работать как резерв. Успешная запись сбрасывает кэш конфигурации текущего web-процесса. Маршрут явно проверяет UI-сессию или Bearer; запись доступна только ADMIN.

Новый ключ шифруется до записи в БД. При чтении поддерживаются прежние открытые значения. Следующий успешный `POST /api/settings` шифрует прежний ключ даже при сохранении только модели или дайджеста. Уже зашифрованное значение без замены или очистки не перезаписывается. См. [порядок обновления и смены секрета](deployment.md#ai-и-настройки).

Глобальный дайджест в `SystemSetting` использует глобальные активные каналы (`Channel.isActive`) и глобальный `Channel.isMine`. Он включает число каналов, известную суммарную аудиторию, метрики «Моего канала», по три лидера роста и падения за 24 часа, число сохранённых антифрод-сигналов с `detectedAt` за последние 24 часа и текущее число каналов с `consecutiveErrors > 0`. Worker использует `TELEGRAM_BOT_TOKEN` и `TELEGRAM_CHAT_ID`; при ошибке доставки отметка `lastDigestAt` возвращается к прежнему значению для повторной попытки в выбранный час.

`GET /api/settings/digest` и `PATCH /api/settings/digest` (также `POST`) управляют **персональным ежедневным Telegram-дайджестом** текущего пользователя (`User.telegramChatId`, `User.digestEnabled`, `User.digestHour`, `User.lastDigestAt`) и доступны ролям `USER` и `ADMIN`. Для мастер-сессии без `userId` `GET` возвращает `{digest:null,available:false}`, а запись возвращает 403. Включение `digestEnabled: true` требует валидного `telegramChatId` (числовой ID чата или `@username`, иначе 400). Персональный дайджест формируется строго по активным `UserChannel` пользователя (с его персональным `isMine` и подсчётом антифрод-сигналов только по его каналам) и отправляется в `User.telegramChatId`; сбой доставки одному пользователю не блокирует рассылку остальным.

## Правила уведомлений

Все методы `/api/alerts` проверяют UI-сессию или Bearer в обработчике. В Web UI правила находятся на странице `/settings`.

| Метод | Вход | Ответ |
| --- | --- | --- |
| `GET /api/alerts` | Нет тела | `{rules,channels,metrics,deliveryConfigured}`; флаг показывает наличие `TELEGRAM_BOT_TOKEN` и `User.telegramChatId` (для пользователя) либо `TELEGRAM_CHAT_ID` (для мастер-сессии) без выдачи токена |
| `POST /api/alerts` | `{channelId:null,metric:"followers",operator:"gt",threshold:1000}` или `{channelId:null,metric:"keyword",keywordQuery:"биткоин, тон"}` | 201 и `{rule}`; 400 для неверного типа/порога/запроса, 404 для отсутствующего канала, 409 для уже существующего сочетания параметров |
| `PATCH /api/alerts` | `{id,enabled}` | 200 и `{rule}`; 404, если правило удалено |
| `DELETE /api/alerts` | `{id}` | 200 и `{success:true}`; 404, если правило не найдено |

`channelId:null` применяет правило отдельно к каждому активному каналу. Для пользовательского правила (`userId !== null`) нужна активная связь `UserChannel` владельца с каналом, статус `User.accessStatus === 'ACTIVE'` и валидный `User.telegramChatId` (уведомления доставляются строго в личный чат пользователя без отката на глобальный `TELEGRAM_CHAT_ID`); правило без `userId` работает по всем активным каналам и отправляется в глобальный `TELEGRAM_CHAT_ID`. Cooldown 24 часа для числовых метрик хранится для пары «правило и канал» в `AlertRuleFire`, а для `metric:"keyword"` и `metric:"viralPostMultiplier"` срабатывание фиксируется отдельно на каждый совпавший пост в `AlertRulePostFire`; `AlertRule.lastFiredAt` показывает последнюю успешную отправку по любому каналу. Поддерживаются `followers`, `delta24h`, `delta7d`, `er7d`, `err7d`, `vr7d`, `avgViews7d`, `posts7d`, `contentScore`, `keyword` и `viralPostMultiplier`. Для `keyword` поле `keywordQuery` обязательно (до 100 символов, список фраз через запятую, регистронезависимый поиск по новым постам за последние 24 часа). Для `viralPostMultiplier` поддерживается оператор `"gt"` и порог `threshold > 0` (множитель к 30-дневной медиане просмотров канала при минимум 5 постах с `views > 0` и охвате поста не менее 100 просмотров; проверяются свежие посты за 24 часа). Уведомления по постам включают сниппет до 200 символов и прямую ссылку на пост. Дельты измеряются числом подписчиков со знаком, ER/ERR/VR в процентах. `gt` и `lt` используют строгое сравнение; отсутствующая метрика пропускается. При неудачной доставке резервирование пары освобождается. Сообщение содержит тип правила и `@username` канала, если он известен.

## Сбор, health и кэш

### `POST /api/collect/run`

Доступен роли `ADMIN` по UI-сессии или сервисному Bearer. Роль `USER` получает 403, тело не требуется. Web передаёт задачу во внутренний API worker, ждёт завершения цикла и очищает оба кэша. Ответ:

```json
{
  "success": true,
  "message": "Цикл сбора успешно завершен",
  "result": {
    "totalChannels": 2,
    "successCount": 1,
    "errorCount": 1,
    "totalPosts": 20,
    "totalSnapshots": 1,
    "durationMs": 5000
  }
}
```

Это иллюстрация формы, не результат реального сбора. `success: true` не гарантирует успех каждого канала; проверяйте счётчики и SyncJob. `result.totalPosts` соответствует `SyncJob.postsAdded`. Если сбор уже выполняется или ожидает в очереди, маршрут возвращает 409 `{ "error": "Сбор уже выполняется" }`. При недоступном worker возвращает 503. После 20 минут ожидания ответа от worker возвращает 504. Сбор при этом может продолжаться, его состояние доступно в SyncJob. Активный SyncJob защищён транзакционной блокировкой PostgreSQL.

### `GET /api/health`

Проверяет соединение с БД через `SELECT 1`, читает последний SyncJob по startedAt и самый ранний активный канал, без Bearer:

| Условие | Статус |
| --- | --- |
| Нет активных каналов и нет зависшего SyncJob | 200, `{status:"idle"}` |
| SyncJob ещё нет, активный канал создан недавно или web запущен недавно | 200, `{status:"initializing"}` |
| SyncJob ещё нет, активные каналы есть, прошло больше HEALTH_STALE_THRESHOLD_MINUTES (720) с запуска web и создания самого раннего активного канала | 503, `sync job stale` |
| Нет `endedAt` и с последнего обновления `updatedAt` (при отсутствии поля с `startedAt`) прошло больше HEALTH_STUCK_THRESHOLD_MINUTES (120 минут) | 503, `sync job stuck` |
| После endedAt прошло больше HEALTH_STALE_THRESHOLD_MINUTES (720), есть активные каналы | 503, `sync job stale` |
| БД недоступна | 503, `database unavailable` |
| Остальное | 200, `{status:"ok",lastSyncStatus,lastSyncEndedAt,channelsSucceeded,channelsFailed}` |

Свежий FAILED/PARTIAL также может дать HTTP 200: handler проверяет давность, а не успешность сбора. Это не проверка lastCollectedAt каждого канала. Окно `initializing` отсчитывается заново при перезапуске web.

### `GET /api/ops/status` и `POST /api/ops/status`

Оба метода требуют сессию или Bearer с ролью `ADMIN`; для `USER` возвращают 403. GET возвращает `{latestJob,jobs,summary,problemChannels}`. `jobs` содержит до 20 последних `SyncJob` по `startedAt` убыванию. `summary.lastSuccessfulAt` берётся из последнего `COMPLETED`, `successRate7dPercent` равен доле `COMPLETED` среди `COMPLETED`/`PARTIAL`/`FAILED` за последние 7 дней; `RUNNING` не входит в знаменатель, отсутствие завершённых запусков даёт `null`. `disabledWithErrors` считает отключённые каналы, у которых есть счётчик ошибок или `lastError`. `problemChannels` включает и активные каналы с ошибками.

В новых циклах `latestJob.postsAdded` и `jobs[].postsAdded` показывают число подтверждённых новых записей `Post`, по одной на альбом. Циклы до #129 включают в этот счётчик все обработанные сообщения.

POST принимает `{ "action": "reset-channel-errors", "channelId": 123 }`, где `channelId` является положительным целым числом. Для существующего проблемного канала он сбрасывает `consecutiveErrors` и `lastError`, включает `Channel.isActive`, активирует существующий `UserChannel` администратора и очищает кэши метрик и времени публикации. Новая пользовательская подписка не создаётся. Ответ 200: `{success:true,channel}`; неверное тело даёт 400, отсутствующий канал 404, канал без ошибок 409. Восстановление действует со следующего цикла сбора. Если канал был выключен вручную и у него осталась ошибка, явное действие администратора тоже включит его.

### `POST /api/internal/invalidate-cache`

Явная проверка Bearer, пустое тело. Очищает `metricsCache` и `bestTimeCache` **текущего web-процесса**. Ответ `{ "success": true }` с HTTP 200. Worker вызывает маршрут после основного цикла и успешной команды `/add` в боте, если заданы `WEB_INTERNAL_URL` и `COLLECT_API_TOKEN`. Вызов ограничен 5 секундами. HTTP-отказ или сетевой сбой записывается как предупреждение.

## Дополнительные сведения о достаточности (#85)

Контракты метрик расширены необязательным `fraudCoverage`: `status`, `evaluatedChecks`, `checks[]` с названием, доступностью и причиной, размером выборки и границами периода. Необязательность сохраняет чтение старых данных; отсутствие поля означает неизвестную полноту. Баллы и сохранённые сигналы остаются прежними.

Best-time, слоты и ориентир формата могут содержать `evidence` (`status`, `source`, `sampleSize`, `periodStart`, `periodEnd`, `reason`, необязательное время сбора `updatedAt`) и `isFallback`. Границы относятся к публикациям, не ко времени успешного сбора. В `comparison.coverageWarnings` возвращаются ограничения сопоставимости. Проверки доступа не изменены. Новых таблиц, миграций и настроек нет.

`POST /api/events/scan`: значение `selectionMode` дополнено `gemini` при успешном отборе Gemini Decision 1. `jev`, `keyword_fallback`, `no_candidates` сохраняются. В обоих успешных режимах применяется одинаковый путь извлечения и проверки исходных постов. Модель отбора выбирается `EVENT_DECISION_MODEL`, отдельно от модели извлечения.

## AI-операции, идемпотентность и использование (#87)

Все POST `/api/ai/*` и `/api/events/scan` принимают `Idempotency-Key` (8-128 букв/цифр/`_`/`-`). Область ключа: инициатор и тип операции. Сервисный Bearer (`system:bearer`), мастер-вход (`admin:master`) и пользователи (`user:N`) разделены. Повтор с другими параметрами или изменившимся доступом даёт 409. Доступ к каналам/отчётам проверяется до повторной выдачи. Persona остаётся ADMIN-only; пользовательское сканирование выбирает посты только связанных каналов.

Активный повтор получает 202, `Retry-After: 2`, `X-AI-Operation-Id`, `X-AI-Operation-Key` и `X-AI-Operation-State`. Если запрос присоединился к уже выполняемой операции с другим ключом, клиент должен использовать возвращённый ключ. Для [диалога Студии](#диалог-студии) ключ остаётся в памяти редактора и завершённый повтор даёт 410 без новой оплаты. Для остальных запросов завершённый повтор возвращает сохранённый ответ без повторной оплаты. Ответ хранится 7 дней, затем возвращается 410; ключ и метаданные остаются. UNKNOWN возвращает 409 и не запускается заново. Вне диалога клиент хранит незавершённый ключ в sessionStorage, сохраняет предыдущий отчёт при ошибке и запрашивает явное решение перед новой генерацией после UNKNOWN.

Без ключа создаётся новый ключ. Одновременно выполняющиеся одинаковые запросы одного инициатора объединяются. После завершения новый запрос без ключа является новой операцией. Глобальный лимит одновременных запросов к AI-провайдеру применяется ко всем инициаторам.

Для `POST /api/events/scan` допускается один активный скан на все ниши, пользователей, мастер-вход и worker. Сначала проверяется собственный ключ по общим правилам. С новым ключом тот же инициатор присоединяется к своему активному скану даже при смене ниши и получает 202 с `Retry-After: 2`. Другой инициатор получает 409 с `Retry-After: 15` и телом `{"error":"Сканирование событий уже выполняется. Повторите попытку позже."}` без заголовков `X-AI-Operation-*`. Запрос не создаёт операцию и не вызывает провайдера. Worker при 202 или 409 пропускает текущий запуск без повтора.

429 означает лимит частоты/параллелизма; 503 означает невозможность подтвердить состояние/резервирование. При недоступности БД до резервирования провайдер не вызывается. Неизвестный исход транспорта не приводит к автоматическому повтору генерации. Штатные повторы Decisions 429/529 учитываются отдельными строками. Ограничение запросов не превращается в keyword fallback.

`GET /api/admin/ai-usage` только ADMIN: `days=1..90` (7), `page=0..10000` (по 25 операций), необязательные точные фильтры `actor` и `kind`. Возвращает метаданные операций, вложенные вызовы, известную сумму USD и число вызовов без стоимости. Содержимое результатов, промптов и ключей не возвращается. Токены нормализуются из chat/Decisions; неизвестное значение равно null, а не нулю.

`POST /api/admin/ai-usage` только ADMIN принимает `aiHourlyLimit` (0..10000), `aiConcurrentLimit` (0..100), `aiProviderConcurrency` (1..32). Первые два лимита действуют на инициатора; 0 отключает. Третий глобальный, по умолчанию 4. Частота считается по созданным операциям в скользящем окне 60 минут, повтор существующего ключа не расходует лимит. Настройки читаются из БД при резервировании без процессного кэша.

## Фактическая публикация контент-плана (#88)

POST/PATCH `/api/posts/saved` и `PATCH /api/posts/drafts/:id` (для черновиков Студии `PostDraft`) поддерживают необязательный `publishedPostId`: ID уже собранного поста текущего активного «Моего канала», либо null для отвязки. Исходный `postId` закладки (или `PostDraftReference` черновика) остаётся референсом. Привязка устанавливает status=published; отвязка не меняет статус, черновик и plannedFor. Старый ручной published без связи допустим. Чужая/удалённая/не относящаяся к своему каналу публикация отклоняется с 403. Проверяется доступ к исходному референсу и целевому посту.

GET `/api/posts/saved` и GET `/api/posts/drafts` возвращают `publishedPostId`, `publicationLinkedAt` и `publicationResult`: linked/unavailable/unlinked/removed. Для доступной связи передаются фактическая дата, данные ссылки, признак удаления и точки 24/48 часов. При смене «Моего канала» существующая связь сохраняется, пока у пользователя есть активный доступ к прежнему каналу. При снятии доступа данные публикации не возвращаются. Физическое удаление целевого Post обнуляет FK, сохраняя карточку и признак потерянной связи.

GET `/api/posts/publication-candidates` требует персональную учётную запись. `page` от 0, страницы по 20; `q` до 200 символов. Выбираются только неудалённые посты активного собственного канала. Ответ: posts (ID, дата, фрагмент до 180 символов), hasMore, noMyChannel. Мастер-вход без userId не поддерживает персональную привязку.

## Полнота замеров публикаций (#90)

GET `/api/posts/saved?coverageDays=30` и GET `/api/posts/drafts?coverageDays=30` возвращают `coverage`; допустимы 7, 30, 90 дней. Период скользящий, по фактической дате выхода, границы и calculatedAt передаются ISO UTC. Уникальный Post считается один раз по обеим таблицам (`PostDraft` и `UserSavedPost`) независимо от числа карточек и пагинации доски. Доступ проверяется к референсам и целевой публикации. Недоступные и физически удалённые связи не входят в выборку.

Для окон 24/48 часов возвращаются pending, measured, missed, deleted, denominator, completenessPercent. Последний показатель считает измеренные / (измеренные + пропущенные) только после закрытия окна. Ожидающие и удалённые без точки исключены из знаменателя; при нулевом знаменателе процент null. deletedPublications включает и удалённые публикации с сохранёнными точками. Историческая причина пропуска неизвестна.

GET `/api/ops/status` для ADMIN дополнен `publicationRuns`: последние 20 адресных проходов, времена начала/обновления/окончания, статус, кандидаты, обработанные публикации, реальные вставки точек, ошибки, остаток за лимитом, подтверждённые удаления, отсутствие ответа и невалидные просмотры. Это агрегаты прохода, а не причины пропуска отдельных публикаций. Отсутствие endedAt означает отсутствие сохранённого итога, причина не устанавливается автоматически.

## Сводка эффективности контент-плана (#91)

`GET /api/posts/saved?summaryOnly=true&coverageDays=30` возвращает `{summary}` без рекомендаций и карточек, агрегируя уникальные `publishedPostId` по обеим таблицам (`PostDraft` и `UserSavedPost`). Периоды: 7/30/90, неверный период даёт 400. Персональная авторизация обязательна для данных пользователя; вход без userId получает пустую сводку.

`summary` содержит `coverage` по контракту #90, `timeZone` приложения, `groups` по contentType/isAd. В каждой группе: publications и windows (hours, measured, comparable, above, equal, below, withoutBaseline). Публикации уникальны по Post.id независимо от числа карточек и пагинации. Смена собственного канала не отменяет действующие связи при сохранении активного доступа. Доступ проверяется и к референсу, и к целевому каналу.

`unavailable` считает уникальные недоступные цели без возврата их метаданных. `removedLinks` считает карточки с физически потерянной связью. Их дата неизвестна, поэтому эти счётчики относятся ко всем сохранённым доступным карточкам, исключены из периода и знаменателей. Отвязанные карточки не учитываются.

## Бюджеты AI (#93)

ADMIN-only `/api/admin/ai-usage` дополнительно принимает `aiDailyBudget` и `aiMonthlyBudget`: null отключает, иначе положительная десятичная строка (до 10 знаков до и после точки). Числа JSON, ноль, отрицательные значения и экспоненциальная запись отклоняются. `aiBudgetMode`: `WARN` (по умолчанию) или `BLOCK`; `aiBudgetWarning`: целый процент 1..99 (80 по умолчанию), общий для дня и месяца. Порог 100% действует всегда. `aiBudgetTelegram`: false по умолчанию. Старый POST трёх лимитов сохраняет бюджетные настройки.

GET дополнительно возвращает `budget.periods` (start/end UTC, budget, knownCostUsd, unknownCostCalls, reached) и последние 30 `budget.notices`. Бюджеты глобальные, фильтры журнала actor/kind/days на них не влияют. Денежные значения передаются строками. Дневной и месячный интервалы полуоткрытые, календарные UTC; стоимость относится к `AiProviderCall.startedAt`, включая поздние завершения. Старые строки с неизвестной стоимостью остаются null. Сумма известных расходов может быть нулевой при наличии неизвестных вызовов.

BLOCK отклоняет новую операцию с 429 при известной сумме >= хотя бы одного включённого бюджета. Проверка и запись стоимости используют общий advisory lock допуска. Существующие ключи обрабатываются прежде бюджета; уже допущенная операция продолжает все этапы с прежними provider slots. Это не абсолютный потолок: выполняющиеся вызовы и неизвестные цены допускают перерасход. CLI оценки и обращения вне trackedProviderFetch автоматически не входят.

Уведомление уникально по дню/месяцу, началу периода, значению бюджета/проценту предупреждения и порогу. Изменённая конфигурация пересчитывает текущий период; повторное сохранение той же конфигурации не создаёт дубль. История остаётся после отключения бюджета. Ошибка регистрации уведомления после provider-вызова логируется отдельно и не отменяет AI-результат; просмотр журнала повторно оценивает текущие периоды.
