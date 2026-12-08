# Текущее состояние проекта

Дата снимка: 2026-12-09

Ветка: `main` (базовая ревизия старта: `2f2e26b`)

## Реализовано

1. **Выполнена задача [#115](https://github.com/liquidsyntes/tg_mons/issues/115) (локальная генерация SVG QR-кода в `src/worker/auth.ts` без отправки токена `tg://login` на `api.qrserver.com` и защита локального HTTP-сервера авторизации):**
   - Добавлен автономный модуль [src/worker/qr-svg.ts](../src/worker/qr-svg.ts): кодирование QR-матрицы по ISO/IEC 18004 в Byte mode (`0100`, версии 1..12, уровни коррекции `M` и `L`, полином `GF(256)` с `0x11d`, Reed-Solomon ECC, выбор оптимальной из 8 масок по 4 правилам штрафов, format/version info) и рендер масштабируемого `<svg>` с quiet zone >= 4 модулей и `shape-rendering="crispEdges"` без сторонних npm-зависимостей.
   - В [src/worker/auth.ts](../src/worker/auth.ts) удалено обращение к `https://api.qrserver.com/...` и выделен контроллер `createQrAuthServer`: страница на `127.0.0.1:4099` не выполняет внешних сетевых запросов (добавлен строгий `Content-Security-Policy` и `Cache-Control: no-store`), локальный `qrSvg` отдаётся через `/state` в `<img src="data:image/svg+xml;charset=utf-8,...">`, запросы к `/state` и `/password` защищены одноразовым заголовком `X-Auth-Token` (`403` при отсутствии/несовпадении через `timingSafeEqual`), а тело `POST /password` ограничено `1024` байтами (`413`).
   - Добавлены unit-тесты в [qr-svg.test.ts](../src/worker/__tests__/qr-svg.test.ts) (независимое декодирование матрицы, проверка BCH format/version info, нулевых синдромов Reed-Solomon, finder/timing patterns, quiet zone, ошибок граничных входов и HTTP/CSRF/body-limit контрактов `createQrAuthServer`), обновлена строка `Telegram worker` в [docs/project-map.md](project-map.md).

2. **Закрыты ранее:** [#117](https://github.com/liquidsyntes/tg_mons/issues/117) (`2f2e26b`, транзакционный `saveMentions` и очистка удалённых ссылок), [#116](https://github.com/liquidsyntes/tg_mons/issues/116) (`e557849`, проброс ошибок `fetchChannelMessages` и сохранение 30-дневного бэкфилла), [#114](https://github.com/liquidsyntes/tg_mons/issues/114) (`f11ca36`, порядок обхода сообщений и сведение альбомов `groupedId`), [#113](https://github.com/liquidsyntes/tg_mons/issues/113) (`3214050`, адресная доставка персональных `AlertRule` в `User.telegramChatId`) и [#112](https://github.com/liquidsyntes/tg_mons/issues/112) (`c0313aa`, безопасность сессий и изоляция `AiReport`).

## Выполненные проверки

- Таргетированные unit-тесты (`npx vitest run src/worker/__tests__/qr-svg.test.ts`): `1 passed (1)`, `6 passed (6)` (exit 0).
- Проверка прямого CLI-запуска `npx tsx src/worker/auth.ts --local --qr` с тестовыми переменными окружения: компиляция `tsx` и входная ветка `isDirectExecution()` отработали штатно без сетевых вызовов.
- `npx tsc --noEmit` и `npx eslint src`: пройдены без ошибок (exit 0).
- `npm test`: `218 passed | 3 skipped (221)`, `1392 passed | 11 skipped (1403)` (exit 0; пропущены 3 env-gated интеграционных файла без `DATABASE_URL` на хосте).
- Локальный Docker Compose (`docker compose -f docker-compose.yml -f docker-compose.dev.yml ps`): `tgmon-postgres` (`healthy`), `tgmon-web` (`Up`), `tgmon-worker` (`Up`, bind-mount с `tsx watch`); `GET http://127.0.0.1:4001/health` внутри `tgmon-worker` вернул `200 {"status":"ok"}`.
- `npm run build` на хосте не запускался (изменения затрагивают только CLI-авторизацию воркера и не меняют Next.js App Router, клиентскую сборку или `package.json`; остаточный риск минимален).

## Незавершённые работы и риски

- Остаток очереди аудита по волнам:
  - Волна 1: [#118](https://github.com/liquidsyntes/tg_mons/issues/118), [#119](https://github.com/liquidsyntes/tg_mons/issues/119).
  - Волна 2: [#120](https://github.com/liquidsyntes/tg_mons/issues/120), [#121](https://github.com/liquidsyntes/tg_mons/issues/121), [#122](https://github.com/liquidsyntes/tg_mons/issues/122), [#123](https://github.com/liquidsyntes/tg_mons/issues/123), [#124](https://github.com/liquidsyntes/tg_mons/issues/124), [#125](https://github.com/liquidsyntes/tg_mons/issues/125).
  - Волна 3: [#126](https://github.com/liquidsyntes/tg_mons/issues/126), [#127](https://github.com/liquidsyntes/tg_mons/issues/127), [#128](https://github.com/liquidsyntes/tg_mons/issues/128), [#129](https://github.com/liquidsyntes/tg_mons/issues/129).
- Также открыта [#90](https://github.com/liquidsyntes/tg_mons/issues/90).
- Остаточный риск: живое интерактивное сканирование QR камерой мобильного клиента Telegram против реальных серверов MTProto в рамках автоматических проверок не выполнялось (корректность матрицы подтверждена независимым декодером ISO/IEC 18004 и проверкой синдромов Reed-Solomon в unit-тестах).

## Следующий конкретный шаг

Выполнить задачу [#118](https://github.com/liquidsyntes/tg_mons/issues/118) (разграничение `USER` / `ADMIN` в `GET /api/settings`, `POST /api/collect/run` и блокировке `events-scan`).
