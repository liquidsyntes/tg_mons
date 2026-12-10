# Текущее состояние проекта

Дата снимка: 2026-12-10

Ветка: `main` (базовая ревизия старта: `0951c57`)

## Реализовано

- [#120](https://github.com/liquidsyntes/tg_mons/issues/120) добавляет индексы `mentions(source_post_id)` и `mentions(target_tg_id, created_at)` для поиска по посту, каскадного удаления и запросов по Telegram ID. В миграции `20261210210000_index_mentions` две команды `CREATE INDEX`.
- Задачи волны 1 с [#112](https://github.com/liquidsyntes/tg_mons/issues/112) по [#119](https://github.com/liquidsyntes/tg_mons/issues/119) закрыты.

## Выполненные проверки

- `npx prisma validate`, `npx prisma generate`, 99 профильных тестов, `npx tsc --noEmit` и `npx eslint src` прошли.
- `npm test -- --maxWorkers=4 --testTimeout=15000`: 218 файлов и 1405 тестов прошли. 12 тестов из 3 файлов, пропущенных в обычном прогоне, прошли отдельно на тестовой PostgreSQL.
- На тестовой PostgreSQL сохранились 20 004 синтетических упоминания. Проверены граница даты, `NULL` в целевых полях, удаление по посту и каскад. `EXPLAIN` показал `Index Scan` для поиска по посту и Telegram ID, `BitmapOr` для запроса по ID или имени с датой. `prisma migrate status` и `prisma migrate diff --exit-code` подтвердили совпадение структуры БД со схемой Prisma.
- В локальном Docker Compose миграция применена, оба индекса присутствуют. Клиенты Prisma сгенерированы в `web` и `worker`, после перезапуска обоих сервисов health-маршруты вернули HTTP 200.

## Незавершённые работы и риски

- Остаток очереди аудита по волнам:
  - Волна 2: [#121](https://github.com/liquidsyntes/tg_mons/issues/121), [#122](https://github.com/liquidsyntes/tg_mons/issues/122), [#123](https://github.com/liquidsyntes/tg_mons/issues/123), [#124](https://github.com/liquidsyntes/tg_mons/issues/124), [#125](https://github.com/liquidsyntes/tg_mons/issues/125).
  - Волна 3: [#126](https://github.com/liquidsyntes/tg_mons/issues/126), [#127](https://github.com/liquidsyntes/tg_mons/issues/127), [#128](https://github.com/liquidsyntes/tg_mons/issues/128), [#129](https://github.com/liquidsyntes/tg_mons/issues/129).
- Также открыта [#90](https://github.com/liquidsyntes/tg_mons/issues/90).

## Следующий конкретный шаг

Выполнить [#121](https://github.com/liquidsyntes/tg_mons/issues/121) по ограничению частоты входа и отключению повторного захвата глобальных данных.
