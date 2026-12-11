# Текущее состояние проекта

Дата снимка: 2026-12-11

Ветка: `main` (базовая ревизия старта: `fadc281`)

## Реализовано

- [#121](https://github.com/liquidsyntes/tg_mons/issues/121) ограничивает оба способа входа до 10 неудачных попыток с одного IP за 15 минут. Следующая попытка получает `429` до проверки учётных данных. Штатный вход администратора больше не переносит глобальные записи. Перенос выполняется при первой регистрации администратора.

## Выполненные проверки

- В проверочном Docker-контейнере прошли 30 профильных тестов входа, регистрации, сессий и кэша, `npx tsc --noEmit` и `npx eslint src`.
- `npm test -- --maxWorkers=4 --testTimeout=15000`: прошли 1412 тестов из 218 файлов, 12 интеграционных тестов PostgreSQL пропущены в unit-конфигурации.
- `npm run build`: Prisma Client сгенерирован, production-сборка Next.js прошла.
- Локальный `web` подхватил исходники через bind mount. `/api/health?scope=web` вернул `200`, вход с тестового IP вернул 10 ответов `401`, затем `429` с `Retry-After` и `Cache-Control: no-store`.

## Незавершённые работы и риски

- Перед выкладкой #121 проверить в Nginx правила передачи адреса клиента из [инструкции по эксплуатации](deployment.md#поведение-и-границы-доступа).
- Остаток очереди аудита по волнам:
  - Волна 2: [#122](https://github.com/liquidsyntes/tg_mons/issues/122), [#123](https://github.com/liquidsyntes/tg_mons/issues/123), [#124](https://github.com/liquidsyntes/tg_mons/issues/124), [#125](https://github.com/liquidsyntes/tg_mons/issues/125).
  - Волна 3: [#126](https://github.com/liquidsyntes/tg_mons/issues/126), [#127](https://github.com/liquidsyntes/tg_mons/issues/127), [#128](https://github.com/liquidsyntes/tg_mons/issues/128), [#129](https://github.com/liquidsyntes/tg_mons/issues/129).
- Также открыта [#90](https://github.com/liquidsyntes/tg_mons/issues/90).

## Следующий конкретный шаг

Выполнить [#122](https://github.com/liquidsyntes/tg_mons/issues/122) по SQL-фильтрации афиши и корректности скана событий.
