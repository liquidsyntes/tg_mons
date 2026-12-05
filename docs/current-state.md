# Текущее состояние проекта

Дата снимка: 2026-12-05

Ветка: `feat/multi-niche-workspaces` (ответвлена от `main` на коммите `c952443`)

## Исправление сравнения каналов

- [#111](https://github.com/liquidsyntes/tg_mons/issues/111), база `ce8d145`. В графике подписчиков линии привязаны к общей оси Y при сравнении трёх и более участников и в режиме относительного роста.
- UI-тест воспроизвёл исключение Recharts до исправления. После исправления прошли 6 тестов страницы сравнения и ESLint изменённых файлов. Локальный web вернул `status: ok`.

## Реализовано (Итерации 1-2: Мульти-нишевые рабочие пространства и полная нишевая изоляция)

1. **Итерация 1: Модель `UserNiche`, API `/api/niches` и Хаб `/niches` (`6e2f985`, `8b60243`, `b333353`):**
   - В `prisma/schema.prisma` добавлена модель `UserNiche` и поле `User.activeNicheId` (33 модели Prisma, 39 миграций), внешний ключ `nicheId` добавлен к `UserChannel`, `UserSavedPost`, `PostDraft`, `AiReport`, `AlertRule`, `AdPlacement`.
   - Миграция `20261204080000_multi_niche_workspaces` перенесла существующие данные пользователей в «Основную нишу» и добавила частичный уникальный индекс `user_channels_one_mine_per_niche_idx` (единый пул сбора MTProto сохранён без дублирования).
   - Реализован Хаб `/niches`, переключатель ниш в `Header.tsx`, клиентский контекст `NicheContext` (`sessionStorage['tgmon:niche-id']` + `x-niche-id`) и нишевая изоляция `/api/stats/{overview,dashboard,best-time,channel/[id]}` с ключами кэша `*:${userId}:${nicheId}`.

2. **Итерация 2, этап 1: Посты, закладки, рекламодатели и Студия поста (`3917fbd`):**
   - `posts-search.ts`, `metrics/advertisers.ts`, `metrics/post-anatomy.ts`, `metrics/publication-summary.ts`, `my-channel-voice.ts`, `post-drafts.ts`, `publication-results.ts`, `telegram-preview.ts` и API `/api/posts/{search,advertisers,analyze,saved,publication-candidates,drafts,drafts/[id],drafts/preview,drafts/[id]/preview}` переведены на строгую изоляцию по `nicheId` (0..1 целевой `isMine` на нишу).

3. **Итерация 2, этап 2: AI-операции, отчёты, тренды, аналитика, события и правила алертов (`5691681`):**
   - `ai-operations/route.ts` (`checkOperationAccess`, выборка `access` и `canonicalHash` с `nicheId`), `ai-request.ts` (`tgmon:niche-id` в клиентском `Idempotency-Key`), `ai-reports.ts` (`saveAiReport(..., nicheId)`) и все пользовательские AI-маршруты (`/api/ai/{trends,content-gap,compare,metrics-explainer,summary,super-report,audience,persona,action-plan,compare-reports,post-analysis,post-studio/*}`, `/api/reports/post-analysis`, `/api/stats/trends`) изолированы по текущей нише.
   - Аналитика и канальные маршруты (`/api/analytics/newsjacking`, `/api/stats/compare`, `/api/stats/citation-network`, `/api/stats/channel/[id]/activity`, `/api/channels/[id]/{network,ad-attribution,ad-placements,export}`, `adAttribution.ts`), `/api/events`, `/api/events/scan`, `/api/alerts` и оценщик `src/lib/alerts/evaluate.ts` переведены на фильтр по `nicheId`.

4. **Итерация 2, этап 3: Реактивная синхронизация UI при смене ниши (`feat(ui)`):**
   - `/posts`, `TopAdvertisersPanel`, `NewsjackingWidget`, `/compare`, `/events`, `AlertRulesSettings` подписаны на `useNiche().activeNicheId` и событие `tgmon:niche-changed` со сбросом устаревших фильтров/выбора и перезагрузкой данных.
   - Серверная страница `/reports` по умолчанию показывает отчёты активной ниши с переключателем `/reports?scope=all` («Все ниши аккаунта»), `ReportsListClient` отображает бейдж ниши и обновляется при `tgmon:niche-changed`, а `/reports/[id]` передаёт `report.nicheId` в `findUserMyChannel`.

## Выполненные проверки

- `npx tsc --noEmit` и `npm run lint` в `tgmon-web`: пройдены без ошибок (exit 0).
- `npx vitest run --maxWorkers=2` в `tgmon-web`: `212 passed | 3 skipped (215)`, `1323 passed | 10 skipped (1333)` (пропущены 3 env-gated интеграционных файла).
- Интеграционные тесты PostgreSQL на `tgmon_ai87_test` (`--fileParallelism=false --maxWorkers=1`): `3 passed (3)`, `10 passed (10)` (`user-niches.integration.test.ts`, `store.integration.test.ts`, `publication-performance.integration.test.ts`).
- Production-сборка `NODE_ENV=production npm run build`: успешна (`23/23` страниц сгенерированы, exit 0).
- Проверка отсутствия `U+2014` в текстовых файлах (`src/`, `docs/`, `prisma/`, `scripts/`, `README.md`): `0` вхождений.
- Локальный `tgmon-web`: `GET http://localhost:4000/api/health?scope=web` -> HTTP 200 (`{"status":"ok","scope":"web"}`).

## Незавершённые работы и риски

- Итерация 3: перенос и копирование каналов между нишами (`POST /api/channels/[id]/transfer` или расширение UI-переноса).
- Итерация 4: команда бота `/niche` и секционный ежедневный дайджест по нишам.
- Режим `ADMIN` без `userId` работает вне пользовательских ниш как глобальный мастер-просмотр.
- Фоновый `tgmon-worker` не запущен локально в рамках проверки web-контура.

## Следующий конкретный шаг

Проверить изоляцию `/posts`, Студии постов, `/compare`, `/events`, `/reports` (включая «Все ниши аккаунта») и `/settings` при переключении ниш, затем приступить к Итерации 3 (перенос/копирование каналов между нишами).
