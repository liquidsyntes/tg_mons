# Текущее состояние проекта

Дата снимка: 2026-12-08

Ветка: `main` (базовая ревизия старта: `3214050`)

## Реализовано

1. **Выполнена задача [#114](https://github.com/liquidsyntes/tg_mons/issues/114) (хронологический порядок обхода `messages` и безопасное сведение альбомов `groupedId` в MTProto-сборщике):**
   - В [src/worker/collector.ts](../src/worker/collector.ts) сообщения перед обработкой фильтруются по валидному `id` и сортируются по возрастанию `Number(msg.id)`; состояние альбома агрегируется в `AlbumGroupState` с объединением данных БД и текущего пакета. Пустые дочерние кадры альбома передают `isAd: undefined`, `contentType: undefined`, `text: null`, `reactions: null`, `reactionBreakdown: null`, `forwards: null`, не затирая поля корневого поста, но обогащая пустой корневой пост, если подпись, реклама или реакции находятся на дочернем элементе; также для дочерних кадров с уже существующим текстом корневого поста пропускаются пустые вызовы `saveMentions`.
   - В [src/worker/persister.ts](../src/worker/persister.ts) `getExistingGroupPost` упорядочен по `messageId: 'asc'`, а `upsertPostWithReactions` защищён от перезаписи `Post.text` пустой или пробельной строкой при `update`.
   - Добавлены регрессионные unit-тесты в [article-collection.test.ts](../src/worker/__tests__/article-collection.test.ts) и [collector.test.ts](../src/worker/__tests__/collector.test.ts); уточнён п. 4 раздела сбора в [docs/architecture.md](architecture.md).

2. **Закрыты ранее:** [#113](https://github.com/liquidsyntes/tg_mons/issues/113) (`3214050`, адресная доставка персональных `AlertRule` в `User.telegramChatId`) и [#112](https://github.com/liquidsyntes/tg_mons/issues/112) (`c0313aa`, безопасность сессий и изоляция `AiReport`).

## Выполненные проверки

- Таргетированные unit-тесты задачи #114 (`npx vitest run src/worker/__tests__/article-collection.test.ts src/worker/__tests__/collector.test.ts`): `2 passed (2)`, `23 passed (23)` (exit 0).
- `npx tsc --noEmit` и `npx eslint src`: пройдены без ошибок (exit 0).
- `npm test`: `217 passed | 3 skipped (220)`, `1375 passed | 11 skipped (1386)` (exit 0; пропущены 3 env-gated интеграционных файла без `DATABASE_URL` на хосте).
- Локальный Docker Compose: `tgmon-worker` пересоздан из Windows-окружения (`docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --force-recreate --no-deps worker`, исправлен устаревший WSL bind-mount `/mnt/c/TgMon`), `GET http://127.0.0.1:4001/health` внутри `tgmon-worker` вернул `200 {"status":"ok"}`, `tgmon-web` (`GET http://127.0.0.1:4000/about`) вернул `200`, `tgmon-postgres` в статусе `healthy`.
- `npm run build` на хосте не запускался (изменения не затрагивают Next.js App Router и клиентскую сборку; остаточный риск: проверка production-сборки отложена до соответствующей задачи).

## Незавершённые работы и риски

- Остаток очереди аудита по волнам:
  - Волна 1: [#116](https://github.com/liquidsyntes/tg_mons/issues/116), [#117](https://github.com/liquidsyntes/tg_mons/issues/117), [#115](https://github.com/liquidsyntes/tg_mons/issues/115), [#118](https://github.com/liquidsyntes/tg_mons/issues/118), [#119](https://github.com/liquidsyntes/tg_mons/issues/119).
  - Волна 2: [#120](https://github.com/liquidsyntes/tg_mons/issues/120), [#121](https://github.com/liquidsyntes/tg_mons/issues/121), [#122](https://github.com/liquidsyntes/tg_mons/issues/122), [#123](https://github.com/liquidsyntes/tg_mons/issues/123), [#124](https://github.com/liquidsyntes/tg_mons/issues/124), [#125](https://github.com/liquidsyntes/tg_mons/issues/125).
  - Волна 3: [#126](https://github.com/liquidsyntes/tg_mons/issues/126), [#127](https://github.com/liquidsyntes/tg_mons/issues/127), [#128](https://github.com/liquidsyntes/tg_mons/issues/128), [#129](https://github.com/liquidsyntes/tg_mons/issues/129).
- Также открыта [#90](https://github.com/liquidsyntes/tg_mons/issues/90).
- Остаточный риск: живой MTProto-сбор реальных каналов в `tgmon-worker` не запускался; поведение проверено unit-тестами и health-проверкой запущенного dev-контейнера.

## Следующий конкретный шаг

Выполнить задачу [#116](https://github.com/liquidsyntes/tg_mons/issues/116) (отказ от поглощения ошибок `fetchChannelMessages` и сохранение 30-дневного бэкфилла в `src/worker/collector.ts`).
