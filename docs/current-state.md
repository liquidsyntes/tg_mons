# Текущее состояние проекта

Дата снимка: 2026-12-08

Ветка: `main` (базовая ревизия старта: `f617ecd`)

## Реализовано

1. **Закрыта задача [#112](https://github.com/liquidsyntes/tg_mons/issues/112) (безопасность сессий и изоляция `AiReport`):**
   - В [src/lib/auth.ts](../src/lib/auth.ts) и [src/lib/users.ts](../src/lib/users.ts) удалены RegExp-парсинг `Cookie` и fallback к `{ userId: null, role: 'ADMIN' }`: `extractRequestSession` делегирует в `verifyBearerToken` на `NextRequest`, а `getActiveSession` возвращает `SessionIdentity | null`.
   - Защищённые `GET`-маршруты (`channels`, `channels/[id]`, `events`, `reports/[id]/export`, `stats/{best-time,channel/[id],compare,dashboard,overview,trends}`) переведены на `verifyBearerToken` с возвратом `401` при отсутствии или невалидности сессии.
   - В `/api/reports/[id]/export` и на странице `/reports/[id]` закрыта утечка `AiReport` с `userId = null` для пользователей с `userId !== null` и добавлена проверка наличия валидной сессии.
   - Добавлены и обновлены регрессионные unit-тесты (включая [users.test.ts](../src/lib/__tests__/users.test.ts) и [page.test.ts](../src/app/reports/%5Bid%5D/__tests__/page.test.ts)).

2. **Предшествующая база (`35f20ed`, `f617ecd`):**
   - Влита ветка `feat/multi-niche-workspaces` (модель `UserNiche`, изоляция по `nicheId`, перенос и копирование каналов между нишами, справочник `/help`).

## Выполненные проверки

- `npm run prisma:generate`: успешен (`Prisma Client v6.19.3`, exit 0).
- Таргетированные unit-тесты задачи #112 (`npx vitest run` по 15 файлам): `15 passed (15)`, `83 passed (83)` (exit 0).
- `npx tsc --noEmit` и `npx eslint src`: пройдены без ошибок (exit 0).
- `npm test`: `217 passed | 3 skipped (220)`, `1361 passed | 11 skipped (1372)` (exit 0; пропущены 3 env-gated интеграционных файла без `DATABASE_URL`).
- `npm run build`: успешен (`23/23` страниц сгенерированы, exit 0).
- Проверка Docker Compose (`docker compose -f docker-compose.yml -f docker-compose.dev.yml ps`): не выполнена, так как локальный демон Docker Desktop не запущен (`pipe/dockerDesktopLinuxEngine` недоступен); runtime-проверка `tgmon-web` и `GET http://localhost:4000/api/health?scope=web` не проводилась.

## Незавершённые работы и риски

- Остаток очереди аудита по волнам:
  - Волна 1: [#113](https://github.com/liquidsyntes/tg_mons/issues/113), [#114](https://github.com/liquidsyntes/tg_mons/issues/114), [#116](https://github.com/liquidsyntes/tg_mons/issues/116), [#117](https://github.com/liquidsyntes/tg_mons/issues/117), [#115](https://github.com/liquidsyntes/tg_mons/issues/115), [#118](https://github.com/liquidsyntes/tg_mons/issues/118), [#119](https://github.com/liquidsyntes/tg_mons/issues/119).
  - Волна 2: [#120](https://github.com/liquidsyntes/tg_mons/issues/120), [#121](https://github.com/liquidsyntes/tg_mons/issues/121), [#122](https://github.com/liquidsyntes/tg_mons/issues/122), [#123](https://github.com/liquidsyntes/tg_mons/issues/123), [#124](https://github.com/liquidsyntes/tg_mons/issues/124), [#125](https://github.com/liquidsyntes/tg_mons/issues/125).
  - Волна 3: [#126](https://github.com/liquidsyntes/tg_mons/issues/126), [#127](https://github.com/liquidsyntes/tg_mons/issues/127), [#128](https://github.com/liquidsyntes/tg_mons/issues/128), [#129](https://github.com/liquidsyntes/tg_mons/issues/129).
- Дополнительно: в `POST /api/ai/action-plan` и `POST /api/ai/compare-reports` сохраняется условие `report.userId !== null` (вне рамок #112); также открыта [#90](https://github.com/liquidsyntes/tg_mons/issues/90).
- Остаточный риск: работа `tgmon-web` в Docker-контейнере после изменений #112 не проверялась вживую до запуска Docker Desktop.

## Следующий конкретный шаг

Выполнить задачу [#113](https://github.com/liquidsyntes/tg_mons/issues/113) (доставка персональных `AlertRule` строго в `User.telegramChatId`), а после запуска Docker Desktop проверить `tgmon-web` на `http://localhost:4000/api/health?scope=web`.
