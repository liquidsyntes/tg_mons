# Текущее состояние проекта

Дата снимка: 2026-12-10

Ветка: `main` (базовая ревизия старта: `7f29d18`)

## Реализовано

- [#119](https://github.com/liquidsyntes/tg_mons/issues/119): еженедельный worker отбирает активные каналы с глобальным `Channel.isMine` или хотя бы одной активной подпиской с `UserChannel.isMine`. Каналы со снимком за текущую неделю пропускаются. Миграции не требуются.
- `GET /api/stats/demographics/:id` проверяет принадлежность канала к активной нише пользователя до чтения снимка. Сервисный Bearer сохраняет доступ без привязки к нише.
- Задачи [#112](https://github.com/liquidsyntes/tg_mons/issues/112) по [#118](https://github.com/liquidsyntes/tg_mons/issues/118) закрыты.

## Выполненные проверки

- Профильные тесты сбора демографии, расписания, парсинга и API: 57 из 57.
- `npx tsc --noEmit`, `npx eslint src` и `npm run build` прошли в отдельном каталоге с Linux-зависимостями из lock-файла.
- Полный набор `npm test -- --maxWorkers=4 --testTimeout=15000`: 218 файлов и 1405 тестов прошли, 3 файла и 12 тестов с отдельными условиями запуска пропущены.
- В локальном Docker Compose код доступен через bind mount. После перезапуска только worker оба health-маршрута вернули 200. Запрос демографии без сессии вернул 401. Живой вызов `BroadcastStats` для проверки не запускался.

## Незавершённые работы и риски

- Остаток очереди аудита по волнам:
  - Волна 2: [#120](https://github.com/liquidsyntes/tg_mons/issues/120), [#121](https://github.com/liquidsyntes/tg_mons/issues/121), [#122](https://github.com/liquidsyntes/tg_mons/issues/122), [#123](https://github.com/liquidsyntes/tg_mons/issues/123), [#124](https://github.com/liquidsyntes/tg_mons/issues/124), [#125](https://github.com/liquidsyntes/tg_mons/issues/125).
  - Волна 3: [#126](https://github.com/liquidsyntes/tg_mons/issues/126), [#127](https://github.com/liquidsyntes/tg_mons/issues/127), [#128](https://github.com/liquidsyntes/tg_mons/issues/128), [#129](https://github.com/liquidsyntes/tg_mons/issues/129).
- Также открыта [#90](https://github.com/liquidsyntes/tg_mons/issues/90).

## Следующий конкретный шаг

Выполнить [#120](https://github.com/liquidsyntes/tg_mons/issues/120) по индексам таблицы `mentions`.
