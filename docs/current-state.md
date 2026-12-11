# Текущее состояние проекта

Дата снимка: 2026-12-11

Ветка: `main` (базовая ревизия старта: `30d806a`)

## Реализовано

- [#122](https://github.com/liquidsyntes/tg_mons/issues/122) переносит отбор событий и их источников по доступным каналам в SQL для веб-афиши и бота. Архив остаётся доступен.
- Скан событий пропускает записи с некорректной датой или заголовком. Для подстрочного совпадения нужен информативный заголовок. Слияние в БД охватывает последние 60 календарных дней UTC и будущие даты. Миграций нет.

## Выполненные проверки

- В Docker прошли 89 профильных тестов, `npx tsc --noEmit --incremental false` и `npx eslint src`. `evaluation.test.ts` прошёл до и после изменения. На 200 размеченных примерах v2 показатели ложных слияний и пропущенных дублей совпали с базой.
- `npm test -- --maxWorkers=4 --testTimeout=15000`: прошли 1419 тестов из 218 файлов, 12 интеграционных тестов PostgreSQL пропущены в unit-конфигурации.
- `npm run build`: Prisma Client сгенерирован, production-сборка Next.js прошла в отдельном Docker-контейнере без доступа к сети.
- Локальный `web` использует bind mount. Локальный `worker` перезапущен через Compose. `/api/health?scope=web` и `/health` воркера вернули `200`.

## Незавершённые работы и риски

- Перед выкладкой #121 проверить в Nginx правила передачи адреса клиента из [инструкции по эксплуатации](deployment.md#поведение-и-границы-доступа).
- Скан с реальным вызовом OpenRouter и команду в реальном чате Telegram для #122 не запускали. Изменения проверены локально.
- Остаток очереди аудита по волнам:
  - Волна 2: [#123](https://github.com/liquidsyntes/tg_mons/issues/123), [#124](https://github.com/liquidsyntes/tg_mons/issues/124), [#125](https://github.com/liquidsyntes/tg_mons/issues/125).
  - Волна 3: [#126](https://github.com/liquidsyntes/tg_mons/issues/126), [#127](https://github.com/liquidsyntes/tg_mons/issues/127), [#128](https://github.com/liquidsyntes/tg_mons/issues/128), [#129](https://github.com/liquidsyntes/tg_mons/issues/129).
- Также открыта [#90](https://github.com/liquidsyntes/tg_mons/issues/90).

## Следующий конкретный шаг

Выполнить [#123](https://github.com/liquidsyntes/tg_mons/issues/123) по таймаутам web и worker и экранированию уведомлений.
