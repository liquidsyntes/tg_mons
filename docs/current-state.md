# Текущее состояние проекта

Дата снимка: 2026-12-10

Ветка: `main` (базовая ревизия старта: `c6ab197`)

## Реализовано

- [#118](https://github.com/liquidsyntes/tg_mons/issues/118) ограничивает общие настройки и сбор. `GET /api/settings` возвращает роли `USER` только `aiProvider`, `aiModel` и `hasToken`. Полный административный ответ доступен в том числе сервисному Bearer. Страница настроек применяет административные поля только для `ADMIN`.
- `POST /api/collect/run` возвращает пользователю 403 до вызова worker и очистки кэшей. Меню показывает сообщение API о требуемой роли.
- Активный `events-scan` объединяется с повторным запросом того же инициатора по паре `actor` и `kind`. Пользовательские и системные сканы резервируются независимо, а лимит запросов к провайдеру остаётся общим. Миграции и изменения данных не требуются.
- Ранее закрыты [#112](https://github.com/liquidsyntes/tg_mons/issues/112), [#113](https://github.com/liquidsyntes/tg_mons/issues/113), [#114](https://github.com/liquidsyntes/tg_mons/issues/114), [#115](https://github.com/liquidsyntes/tg_mons/issues/115), [#116](https://github.com/liquidsyntes/tg_mons/issues/116) и [#117](https://github.com/liquidsyntes/tg_mons/issues/117).

## Выполненные проверки

- Профильные unit-тесты настроек, ручного сбора, сканирования событий, AI-маршрутов, авторизации и worker: 62 из 62.
- Интеграционные тесты AI-операций (`AI_OPERATIONS_INTEGRATION=1 npx vitest run src/lib/ai-operations/__tests__/store.integration.test.ts`) на выделенной PostgreSQL после применения существующих миграций: 9 из 9.
- `npx tsc --noEmit`, `npx eslint src` и `npm run build` прошли. Проверки выполнены в отдельном каталоге с зависимостями из lock-файла, установленными под Linux.
- Полный набор `npm test -- --maxWorkers=4 --testTimeout=15000`: 218 файлов и 1399 тестов прошли, 3 файла и 12 тестов с отдельными условиями запуска пропущены. При стандартном таймауте в полном прогоне падал тест страницы справки. При отдельном запуске с тем же таймаутом прошли все 3 теста страницы.
- В локальном Docker Compose web и worker вернули HTTP 200 на health-проверках. Web получил изменения через bind mount, пересборка и перезапуск сервиса не требовались. Реальный сбор Telegram и запросы к OpenRouter для проверки не запускались.

## Незавершённые работы и риски

- Остаток очереди аудита по волнам:
  - Волна 1: [#119](https://github.com/liquidsyntes/tg_mons/issues/119).
  - Волна 2: [#120](https://github.com/liquidsyntes/tg_mons/issues/120), [#121](https://github.com/liquidsyntes/tg_mons/issues/121), [#122](https://github.com/liquidsyntes/tg_mons/issues/122), [#123](https://github.com/liquidsyntes/tg_mons/issues/123), [#124](https://github.com/liquidsyntes/tg_mons/issues/124), [#125](https://github.com/liquidsyntes/tg_mons/issues/125).
  - Волна 3: [#126](https://github.com/liquidsyntes/tg_mons/issues/126), [#127](https://github.com/liquidsyntes/tg_mons/issues/127), [#128](https://github.com/liquidsyntes/tg_mons/issues/128), [#129](https://github.com/liquidsyntes/tg_mons/issues/129).
- Также открыта [#90](https://github.com/liquidsyntes/tg_mons/issues/90).

## Следующий конкретный шаг

Выполнить [#119](https://github.com/liquidsyntes/tg_mons/issues/119) по учёту `UserChannel.isMine` в еженедельном сборе демографии.
