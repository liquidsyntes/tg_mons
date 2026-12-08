# Текущее состояние проекта

Дата снимка: 2026-12-08

Ветка: `main` (базовая ревизия старта: `e557849`)

## Реализовано

1. **Выполнена задача [#117](https://github.com/liquidsyntes/tg_mons/issues/117) (транзакционный `saveMentions`, очистка удалённых ссылок при редактировании постов и безопасное сохранение упоминаний альбомов):**
   - В [src/worker/persister.ts](../src/worker/persister.ts) функция `saveMentions` переведена на `prisma.$transaction`: всегда выполняет `tx.mention.deleteMany({ where: { sourcePostId: postId } })` и (при непустом списке) `tx.mention.createMany(...)` атомарно с откатом при сбое вставки, а также поддерживает режим `preserveExisting` для дозаписи недостающих упоминаний без удаления существующих записей при частичном срезе альбома.
   - В [src/worker/collector.ts](../src/worker/collector.ts) для одиночных постов с `content.available === true` синхронизация `saveMentions` очищает устаревшие записи после удаления ссылок при редактировании; для альбомов (`groupedId`) упоминания аккумулируются и дедуплицируются по всем доступным кадрам пакета (с сохранением корневого `targetMessageId` при пересылке альбома и обновлением прямой ссылки поста) и записываются один раз на последнем кадре группы без затирания пустыми дочерними кадрами или окном без корневого сообщения.
   - Обновлён мок `$transaction` и добавлены unit-тесты в [collector.test.ts](../src/worker/__tests__/collector.test.ts) и [article-collection.test.ts](../src/worker/__tests__/article-collection.test.ts); уточнён пункт о синхронизации `Mention` в [docs/architecture.md](architecture.md).

2. **Закрыты ранее:** [#116](https://github.com/liquidsyntes/tg_mons/issues/116) (`e557849`, проброс ошибок `fetchChannelMessages` и сохранение 30-дневного бэкфилла), [#114](https://github.com/liquidsyntes/tg_mons/issues/114) (`f11ca36`, порядок обхода сообщений и сведение альбомов `groupedId`), [#113](https://github.com/liquidsyntes/tg_mons/issues/113) (`3214050`, адресная доставка персональных `AlertRule` в `User.telegramChatId`) и [#112](https://github.com/liquidsyntes/tg_mons/issues/112) (`c0313aa`, безопасность сессий и изоляция `AiReport`).

## Выполненные проверки

- Таргетированные unit-тесты воркера (`npx vitest run src/worker/__tests__/collector.test.ts src/worker/__tests__/article-collection.test.ts src/worker/__tests__/post-mentions.test.ts`): `3 passed (3)`, `34 passed (34)` (exit 0).
- `npx tsc --noEmit` и `npx eslint src`: пройдены без ошибок (exit 0).
- `npm test`: `216 passed | 1 failed | 3 skipped (220)`, `1385 passed | 1 failed | 11 skipped (1397)` (единственный таймаут 5000 мс под параллельной CPU-нагрузкой в несвязанном jsdom-тесте `src/app/help/__tests__/page.test.ts`; изолированный запуск `npx vitest run src/worker/__tests__/events-scan-schedule.test.ts src/app/help/__tests__/page.test.ts` прошёл `2 passed (2)`, `9 passed (9)`, exit 0; пропущены 3 env-gated интеграционных файла без `DATABASE_URL` на хосте).
- Локальный Docker Compose (`docker compose -f docker-compose.yml -f docker-compose.dev.yml ps`): `tgmon-postgres` (`healthy`), `tgmon-web` (`Up`), `tgmon-worker` (`Up`, bind-mount с `tsx watch`); `GET http://127.0.0.1:4001/health` внутри `tgmon-worker` вернул `200 {"status":"ok"}`.
- `npm run build` на хосте не запускался (изменения не затрагивают Next.js App Router и клиентскую сборку; остаточный риск: проверка production-сборки отложена до соответствующей задачи).

## Незавершённые работы и риски

- Остаток очереди аудита по волнам:
  - Волна 1: [#115](https://github.com/liquidsyntes/tg_mons/issues/115), [#118](https://github.com/liquidsyntes/tg_mons/issues/118), [#119](https://github.com/liquidsyntes/tg_mons/issues/119).
  - Волна 2: [#120](https://github.com/liquidsyntes/tg_mons/issues/120), [#121](https://github.com/liquidsyntes/tg_mons/issues/121), [#122](https://github.com/liquidsyntes/tg_mons/issues/122), [#123](https://github.com/liquidsyntes/tg_mons/issues/123), [#124](https://github.com/liquidsyntes/tg_mons/issues/124), [#125](https://github.com/liquidsyntes/tg_mons/issues/125).
  - Волна 3: [#126](https://github.com/liquidsyntes/tg_mons/issues/126), [#127](https://github.com/liquidsyntes/tg_mons/issues/127), [#128](https://github.com/liquidsyntes/tg_mons/issues/128), [#129](https://github.com/liquidsyntes/tg_mons/issues/129).
- Также открыта [#90](https://github.com/liquidsyntes/tg_mons/issues/90).
- Остаточный риск: живой MTProto-сбор реальных каналов и реальная PostgreSQL-транзакция `saveMentions` на хосте не запускались (интеграционные тесты пропущены без `DATABASE_URL`); отсутствие индекса `mentions(source_post_id)` до выполнения [#120](https://github.com/liquidsyntes/tg_mons/issues/120) сохраняет последовательное сканирование при `deleteMany`.

## Следующий конкретный шаг

Выполнить задачу [#115](https://github.com/liquidsyntes/tg_mons/issues/115) (локальная генерация SVG QR-кода в `src/worker/auth.ts` без отправки токена `tg://login` на внешний сервис `api.qrserver.com`).
