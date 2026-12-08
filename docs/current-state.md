# Текущее состояние проекта

Дата снимка: 2026-12-08

Ветка: `main` (базовая ревизия старта: `c0313aa`)

## Реализовано

1. **Выполнена задача [#113](https://github.com/liquidsyntes/tg_mons/issues/113) (адресная доставка персональных `AlertRule` в `User.telegramChatId`):**
   - Расширен контракт `AlertSender` в [src/lib/alerts/types.ts](../src/lib/alerts/types.ts) до `(message: string, chatIdOverride?: string | null) => Promise<boolean>`; в [src/worker/retry-policy.ts](../src/worker/retry-policy.ts) `sendTelegramRuleAlert` запрещён откат на `TELEGRAM_CHAT_ID` при явно переданном `null` или пустом `chatIdOverride`.
   - В [src/lib/alerts/evaluate.ts](../src/lib/alerts/evaluate.ts) и [src/lib/alerts/delivery.ts](../src/lib/alerts/delivery.ts) правила загружаются с `user: { select: { telegramChatId: true, accessStatus: true } }`. Персональные правила (`userId !== null`) требуют `accessStatus === 'ACTIVE'` и валидного `normalizeTelegramChatId(user.telegramChatId)` (без резервирования cooldown и без fallback на `TELEGRAM_CHAT_ID`); глобальные правила (`userId === null`) направляются в `TELEGRAM_CHAT_ID`.
   - В [src/worker/collector.ts](../src/worker/collector.ts) запуск `checkChannelAlertRules` теперь требует только `TELEGRAM_BOT_TOKEN`, а в [src/app/api/alerts/route.ts](../src/app/api/alerts/route.ts) `GET /api/alerts` вычисляет `deliveryConfigured` по `User.telegramChatId` для пользовательских сессий и по `TELEGRAM_CHAT_ID` для мастер-сессии.
   - Добавлены регрессионные unit-тесты в [alerts.test.ts](../src/lib/__tests__/alerts.test.ts), [rule-alert.test.ts](../src/worker/__tests__/rule-alert.test.ts), [alert-collection.test.ts](../src/worker/__tests__/alert-collection.test.ts) и [route.test.ts](../src/app/api/alerts/__tests__/route.test.ts); актуализирован [docs/api-reference.md](api-reference.md).

2. **Закрыта задача [#112](https://github.com/liquidsyntes/tg_mons/issues/112) (`c0313aa`, безопасность сессий и изоляция `AiReport`) и база `35f20ed` / `f617ecd` (`feat/multi-niche-workspaces`).**

## Выполненные проверки

- Таргетированные unit-тесты задачи #113 (`npx vitest run` по 5 файлам: `alerts.test.ts`, `alert-collection.test.ts`, `rule-alert.test.ts`, `app/api/alerts/__tests__/route.test.ts`, `digest.test.ts`): `5 passed (5)`, `69 passed (69)` (exit 0).
- `npx tsc --noEmit` и `npx eslint src`: пройдены без ошибок (exit 0).
- `npm test`: `217 passed | 3 skipped (220)`, `1371 passed | 11 skipped (1382)` (exit 0; пропущены 3 env-gated интеграционных файла без `DATABASE_URL`).
- `npm run build`: успешен (`prisma generate` v6.19.3 + `next build`, `23/23` статических страниц сгенерированы, exit 0).
- Проверка Docker Compose (`docker compose -f docker-compose.yml -f docker-compose.dev.yml ps`): не выполнена, так как локальный демон Docker Desktop не запущен (`pipe/dockerDesktopLinuxEngine` недоступен); обновление контейнеров (`docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build web worker`) и runtime-проверка не проводились.

## Незавершённые работы и риски

- Остаток очереди аудита по волнам:
  - Волна 1: [#114](https://github.com/liquidsyntes/tg_mons/issues/114), [#116](https://github.com/liquidsyntes/tg_mons/issues/116), [#117](https://github.com/liquidsyntes/tg_mons/issues/117), [#115](https://github.com/liquidsyntes/tg_mons/issues/115), [#118](https://github.com/liquidsyntes/tg_mons/issues/118), [#119](https://github.com/liquidsyntes/tg_mons/issues/119).
  - Волна 2: [#120](https://github.com/liquidsyntes/tg_mons/issues/120), [#121](https://github.com/liquidsyntes/tg_mons/issues/121), [#122](https://github.com/liquidsyntes/tg_mons/issues/122), [#123](https://github.com/liquidsyntes/tg_mons/issues/123), [#124](https://github.com/liquidsyntes/tg_mons/issues/124), [#125](https://github.com/liquidsyntes/tg_mons/issues/125).
  - Волна 3: [#126](https://github.com/liquidsyntes/tg_mons/issues/126), [#127](https://github.com/liquidsyntes/tg_mons/issues/127), [#128](https://github.com/liquidsyntes/tg_mons/issues/128), [#129](https://github.com/liquidsyntes/tg_mons/issues/129).
- Также открыта [#90](https://github.com/liquidsyntes/tg_mons/issues/90).
- Остаточный риск: работа `tgmon-web` и `tgmon-worker` в Docker-контейнерах после правок #112 и #113 не проверялась вживую до запуска Docker Desktop.

## Следующий конкретный шаг

Выполнить задачу [#114](https://github.com/liquidsyntes/tg_mons/issues/114) (порядок обработки альбомов `groupedId`, сохранение реакций/пересылок и флага `isAd` в `collector.ts`), а после запуска Docker Desktop пересобрать и проверить `web` и `worker`.
