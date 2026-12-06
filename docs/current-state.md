# Текущее состояние проекта

Дата снимка: 2026-12-06

Ветка: `main` (базовая ревизия: `c952443`, влита ветка `feat/multi-niche-workspaces` по коммит `35f20ed`)

## Реализовано (Итерации 1-3: Мульти-нишевые рабочие пространства, изоляция и распределение каналов)

1. **Итерация 1: Модель `UserNiche`, API `/api/niches` и Хаб `/niches` (`6e2f985`, `8b60243`, `b333353`):**
   - В `prisma/schema.prisma` добавлена модель `UserNiche` и поле `User.activeNicheId` (33 модели Prisma, 39 миграций), внешний ключ `nicheId` добавлен к `UserChannel`, `UserSavedPost`, `PostDraft`, `AiReport`, `AlertRule`, `AdPlacement`.
   - Миграция `20261204080000_multi_niche_workspaces` перенесла существующие данные пользователей в «Основную нишу» и добавила частичный уникальный индекс `user_channels_one_mine_per_niche_idx` (единый пул сбора MTProto сохранён без дублирования).
   - Реализован Хаб `/niches`, переключатель ниш в `Header.tsx`, клиентский контекст `NicheContext` (`sessionStorage['tgmon:niche-id']` + `x-niche-id`) и нишевая изоляция `/api/stats/{overview,dashboard,best-time,channel/[id]}` с ключами кэша `*:${userId}:${nicheId}`.

2. **Итерация 2: Полная нишевая изоляция постов, Студии поста, AI, аналитики и синхронизация UI (`3917fbd`, `5691681`, `65b7b5c`) + исправление сравнения 3+ каналов (`03e2390`, [#111](https://github.com/liquidsyntes/tg_mons/issues/111)):**
   - Посты, закладки, рекламодатели и Студия поста (`/api/posts/*`, `PostDraft`), а также `ai-operations/route.ts` (`canonicalHash` с `nicheId`), `ai-request.ts`, все пользовательские AI-маршруты, аналитика, `/api/events`, `/api/alerts` и оценщик `alerts/evaluate.ts` переведены на строгую изоляцию по `nicheId`.
   - Страницы `/posts`, `/compare`, `/events`, `/reports` (с переключателем `/reports?scope=all`) и `/settings` подписаны на `useNiche().activeNicheId` и событие `tgmon:niche-changed`.

3. **Итерация 3: Перенос и копирование каналов между нишами (`82c854d`, `35f20ed`):**
   - Реализованы `src/lib/niche-channel-transfer.ts` и маршрут `POST /api/niches/transfer-channels` (72/72 API-маршрутов с соседними `route.test.ts`): транзакционный перенос (`move`) и копирование (`copy`) 1..200 каналов между нишами пользователя с сохранением тегов, избранного и ставок, слиянием дублей, соблюдением ограничения не более одного `isMine = true` на нишу и переносом канальных `AlertRule` / `AiReport` при `move`.
   - Реализованы модальное окно `src/components/niches/TransferChannelsModal.tsx` (включая создание новой целевой ниши прямо из диалога), режим группового отбора «Распределить по нишам» в `ChannelsTable.tsx` (`ChannelsDesktopTable.tsx`, `ChannelsMobileList.tsx`) с отбором отфильтрованных папок/тегов, кнопка одиночного переноса «В другую нишу» в `ChannelHeader.tsx` и реактивное обновление `ChannelDetailClient.tsx` при `tgmon:niche-changed`.

## Выполненные проверки

- `npx tsc --noEmit` и `npm run lint` в `tgmon-web`: пройдены без ошибок (exit 0).
- `npx vitest run --maxWorkers=2` в `tgmon-web`: `215 passed | 3 skipped (218)`, `1335 passed | 11 skipped (1346)` (включая прогон при недоступной `DATABASE_URL` как в CI; пропущены 3 env-gated интеграционных файла).
- Интеграционные тесты PostgreSQL на `tgmon_ai87_test` (`--fileParallelism=false --maxWorkers=1`): `3 passed (3)`, `11 passed (11)` (`user-niches.integration.test.ts`, `store.integration.test.ts`, `publication-performance.integration.test.ts`).
- Production-сборка `NODE_ENV=production npm run build`: успешна (`23/23` страниц сгенерированы, exit 0).
- Проверка отсутствия `U+2014` в текстовых файлах (`src/`, `docs/`, `prisma/`, `scripts/`, `README.md`): `0` вхождений.
- Локальный `tgmon-web`: `GET http://localhost:4000/api/health?scope=web` -> HTTP 200 (`{"status":"ok","scope":"web"}`).

## Незавершённые работы и риски

- Итерация 4: команда Telegram-бота `/niche` (`/niches`), нишевый контекст команд `/add`, `/status`, `/events`, `/drafts` и секционный ежедневный дайджест `digest.ts` по нишам пользователя.
- Режим `ADMIN` без `userId` работает вне пользовательских ниш как глобальный мастер-просмотр.

## Следующий конкретный шаг

Проверить в браузере распределение каналов («Распределить по нишам» в таблице на `/` и кнопку «В другую нишу» на `/channel/[id]`), после чего приступить к Итерации 4 (Telegram-бот `/niche` и секционный дайджест).
