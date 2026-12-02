# Текущее состояние проекта

Обновлено: **2026-12-02** (ветка `main`, завершены Итерации 1, 2 и 3 контура автора Telegram-канала).

## Реализованная работа (Итерации 1-3 контура автора)

1. **Итерация 1 - точечный анализ 1..5 выбранных постов**:
   - `src/lib/metrics/post-anatomy.ts`, `POST /api/posts/analyze`, `POST /api/ai/post-analysis` (`withAiOperation`), `POST /api/reports/post-analysis`, `PostSelectionContext`, `PostSelectionTray`, `PostAnalysisModal`.
2. **Итерация 2 - модель `PostDraft` и Студия «Моего канала»**:
   - Миграция `20261202213000_post_drafts` (`post_drafts`, `post_draft_references`, `32` модели в `schema.prisma`), перенос активных карточек `user_saved_posts`, поддержка `draftPublications` в замерах 24ч/48ч.
   - `src/lib/telegram-post-limits.ts` (AST-инспектор `1024`/`4096`), `src/lib/my-channel-voice.ts` (профиль голоса за 60 дней), CRUD `/api/posts/drafts`, AI-операции `/api/ai/post-studio/draft` и `transform`, двухпанельная `PostStudioModal`, `TelegramHtmlPreview`, обновлённая доска `ContentPlanBoard`.
3. **Итерация 3 - безопасное личное Telegram-превью, команды бота и экспорт Markdown**:
   - `src/lib/telegram-preview.ts`: 4-уровневая защита отправки превью без MTProto, без `chatId` из тела и без fallback на `TELEGRAM_CHAT_ID`; строгий фильтр `/^[1-9]\d{0,19}$/`, проверка `getChat.type === 'private'` и двухшаговое HTML-превью (`422 bot_not_started` при отсутствии `/start`).
   - `POST /api/posts/drafts/preview` и `POST /api/posts/drafts/[id]/preview`.
   - `src/lib/telegram-bot/`: приватные команды `/drafts [ready|work|idea|all]` и `/preview <id>`, плюс авторизация личного чата по `User.telegramSub`.
   - `telegramHtmlToMarkdown` в `telegram-post-limits.ts`, кнопки «Тест в Telegram-бот» и «Скачать .md» в `PostStudioModal`, кнопка «В бот» в `ContentPlanBoard`, обновление `/help` и `docs/`.

## Проверенные результаты на `2026-12-02`

- `docker compose exec -T web npx tsc --noEmit`: пройдено (`0` ошибок).
- `docker compose exec -T web npx eslint src --max-warnings=0`: пройдено (`0` ошибок и `0` предупреждений).
- Проверка `U+2014` в `src/`, `prisma/`, `docs/`, `scripts/`: пройдено (`U+2014 files: 0`).
- Полный прогон `vitest` на `tgmon_ai87_test` (`RUN_DB_INTEGRATION_TESTS=true npx vitest run --maxWorkers=1`): пройдено `208 passed (208)` тест-файлов, `1289 passed (1289)` тестов (`0` пропущено, включая PostgreSQL интеграционные тесты).
- `docker compose -f docker-compose.yml -f docker-compose.dev.yml run --rm --no-deps -e NODE_ENV=production web npm run build`: пройдено (`22/22` static pages, `67` API-маршрутов).
- `curl.exe -s http://localhost:4000/api/health?scope=web`: `{"status":"ok","scope":"web"}`.

## Текущее состояние и следующий шаг

- **Блокеры**: отсутствуют.
- **Следующий шаг**: рабочий контур автора Telegram-канала (Итерации 1-3) полностью завершён; далее актуальны задачи бэклога, включая `#90`.
