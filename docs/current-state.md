# Текущее состояние проекта

Дата снимка: 2026-12-13

Ветка: `main` (базовая ревизия старта: `555501a`)

## Реализовано

- [#124](https://github.com/liquidsyntes/tg_mons/issues/124) проверяет `days` и обязательные ID в AI-маршрутах до резервирования `AiOperation`. После ответа `400` исправленный запрос может использовать тот же ключ идемпотентности. Контракт описан в [API-справочнике](api-reference.md#ai-отчёты). Миграций и новых зависимостей нет.

## Выполненные проверки

- В Docker на Node 22 прошли 99 профильных тестов, `npx tsc --noEmit` и `npx eslint src`.
- В полном прогоне `npm test -- --maxWorkers=4 --testTimeout=15000` прошли 1462 теста из 220 файлов. В unit-конфигурации пропущены 12 интеграционных тестов PostgreSQL.
- `npm run build` прошёл в отдельном Docker-контейнере без доступа к сети.
- Локальный `web` подхватил код через bind mount. `/api/health?scope=web` вернул `200`.

## Незавершённые работы и риски

- Перед выкладкой #121 проверить в Nginx правила передачи адреса клиента из [инструкции по эксплуатации](deployment.md#поведение-и-границы-доступа).
- В #124 проверяли вызовы к БД и OpenRouter через моки. Запросы к OpenRouter для проверки не отправляли.
- Для #123 использовали моки Telegram и внутреннего HTTP. Тестовое уведомление в реальный чат не отправляли. Для #122 также остаются непроверенными живые вызовы OpenRouter и команды бота.
- Остаток очереди аудита по волнам:
  - Волна 2: [#125](https://github.com/liquidsyntes/tg_mons/issues/125).
  - Волна 3: [#126](https://github.com/liquidsyntes/tg_mons/issues/126), [#127](https://github.com/liquidsyntes/tg_mons/issues/127), [#128](https://github.com/liquidsyntes/tg_mons/issues/128), [#129](https://github.com/liquidsyntes/tg_mons/issues/129).
- Также открыта [#90](https://github.com/liquidsyntes/tg_mons/issues/90).

## Следующий конкретный шаг

Выполнить [#125](https://github.com/liquidsyntes/tg_mons/issues/125) по удалению рабочих пространств ниш.
