# Текущее состояние проекта

Дата снимка: 2026-12-04  
Ветка: `feat/multi-niche-workspaces` (ответвлена от `main` на коммите `c952443`)

## Реализовано (Итерация 1: Мульти-нишевые рабочие пространства)

1. **Модель данных и миграция (`feat(db)`):**
   - Добавлена модель `UserNiche` и поле `User.activeNicheId` в `prisma/schema.prisma` (33 модели Prisma, 39 миграций).
   - К `UserChannel`, `UserSavedPost`, `PostDraft`, `AiReport`, `AlertRule`, `AdPlacement` добавлен внешний ключ `nicheId`, обновлены уникальные ключи (`@@unique([nicheId, channelId])` и др.).
   - Миграция `20261204080000_multi_niche_workspaces` добавила частичный уникальный индекс `user_channels_one_mine_per_niche_idx` (не более одного `isMine = true` на нишу) и перенесла данные существующих пользователей в автоматически созданную «Основную нишу».
   - Реализован модуль `src/lib/user-niches.ts` (разрешение ниши по приоритету `x-niche-id` -> `?nicheId=` -> cookie `tgmon_niche` -> `User.activeNicheId`), обновлены `user-channels.ts`, `dashboard.ts`, `metrics/queries.ts`, `metrics/best-time.ts`, `pricing.ts`, `nicheBenchmarks.ts` и `src/worker/index.ts` при сохранении единого MTProto-пула сбора.

2. **API ниш и изоляция статистики (`feat(api)`):**
   - Добавлены маршруты `/api/niches`, `/api/niches/[id]`, `/api/niches/[id]/activate`, `/api/niches/deactivate`.
   - Маршруты `/api/stats/overview`, `/api/stats/dashboard`, `/api/stats/best-time` и `/api/stats/channel/[id]` переведены на строгую фильтрацию по нише и ключи кэша формата `*:${userId}:${nicheId}`.

3. **Хаб ниш `/niches`, навигация и клиентский контекст (`feat(ui)`):**
   - Реализованы `NicheProvider` / `useNiche` (`sessionStorage['tgmon:niche-id']` + заголовок `x-niche-id`), страница `/niches`, компоненты `NichesHubClient`, `NicheModal`, `niche-theme.ts`.
   - Обновлены `Header.tsx` (переключатель ниш и кнопка «Все ниши»), `AddChannelModal.tsx`, `src/app/page.tsx`, `PostSelectionContext.tsx` (очистка выбора на `/niches` и при событии `tgmon:niche-changed`).
   - Обновлены `src/middleware.ts` и auth-маршруты (`/api/auth/login`, `/api/auth/telegram/callback`, `/api/auth/logout`): пользовательские входы ведут на `/niches`, старая cookie `tgmon_niche` очищается.

## Выполненные проверки

- Миграция `20261204080000_multi_niche_workspaces` применена в dev БД `tgmon` и тестовой БД `tgmon_ai87_test`.
- `npx prisma generate`: успешно (exit 0).
- `npx tsc --noEmit` и `npm run lint`: пройдены без ошибок.
- `npx vitest run --maxWorkers=2`: `212 passed | 3 skipped (215)`, `1300 passed | 10 skipped (1310)` (пропущены 3 env-gated интеграционных файла).
- Интеграционные тесты PostgreSQL на `tgmon_ai87_test` (`--fileParallelism=false --maxWorkers=1`): `3 passed (3)`, `10 passed (10)` (`user-niches.integration.test.ts`, `store.integration.test.ts`, `publication-performance.integration.test.ts`).
- Production-сборка `NODE_ENV=production npm run build`: успешна (`23/23` страниц сгенерированы).
- Проверка отсутствия `U+2014` в текстовых файлах (`src/`, `docs/`, `prisma/`, `scripts/`, `README.md`): `0` вхождений.
- Локальный `tgmon-web`: `GET http://localhost:4000/api/health?scope=web` -> HTTP 200, `/login` -> HTTP 200, `/niches` без сессии -> `307 /login` (общий `/api/health` возвращает 503 `sync job stale`, так как `tgmon-worker` не запущен).

## Незавершённые работы и риски

- Итерация 2: полная нишевая изоляция маршрутов `/posts`, Студии поста (`PostDraft`), `/reports`, `/events`, AI-маршрутов и `AlertRule`.
- Итерация 3: перенос и копирование каналов между нишами.
- Итерация 4: команда бота `/niche` и секционный ежедневный дайджест по нишам.
- Режим `ADMIN` без `userId` работает вне пользовательских ниш как глобальный мастер-просмотр.

## Следующий конкретный шаг

Проверить Хаб `/niches` и переключение ниш в браузере (`http://localhost:4000/niches`), после чего приступить к Итерации 2.
