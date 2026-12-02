# Текущее состояние проекта

Обновлено: **2026-12-02** (ветка `main`, завершены Итерации 1 и 2 контура автора: точечный анализ 1..5 публикаций и Студия постов для «Моего канала» на базе `PostDraft`).

## Реализованная работа (Итерации 1 и 2 контура автора)

1. **Итерация 1 - точечный анализ 1..5 выбранных постов**:
   - `src/lib/metrics/post-anatomy.ts` + `POST /api/posts/analyze`: сравнение с 30-дневной медианой канала, LTV до 72ч, 48-часовой импульс, UTF-16 длина, лимиты `1024`/`4096` и 7 структурных сигналов.
   - `POST /api/ai/post-analysis` (`withAiOperation`), `POST /api/reports/post-analysis`, `PostSelectionContext`, `PostSelectionTray`, `PostAnalysisModal` и точки входа в `/posts`, карточке канала и `NewsjackingWidget`.
2. **Итерация 2 - модель черновиков и Студия подготовки поста**:
   - **Схема БД и миграция (`20261202213000_post_drafts`)**: модели `PostDraft` (`post_drafts`) и `PostDraftReference` (`post_draft_references`) с M:N связью `0..5` референсов, форматами `text` (`4096`) / `media` (`1024`), JSON вариантов (`hooks`, `ctas`, `alternatives`), привязкой `publishedPostId` и переносом активных карточек `user_saved_posts` в `post_drafts`; обновлены `publication-performance.ts`, `publication-summary.ts`, `publication-results.ts` и `/api/posts/saved`.
   - **Инспектор Telegram HTML и голос канала**: `src/lib/telegram-post-limits.ts` (чистый AST-парсер Telegram HTML, UTF-16 счётчик лимитов `1024`/`4096`, блокировка `javascript:`/`data:` и неподдерживаемых тегов) и `src/lib/my-channel-voice.ts` (автопрофиль органических постов «Моего канала» за 60 дней).
   - **CRUD и AI Студии**: `GET/POST /api/posts/drafts`, `PATCH/DELETE /api/posts/drafts/[id]`, а также `POST /api/ai/post-studio/draft` (`kind: 'post-draft'`) и `POST /api/ai/post-studio/transform` (`kind: 'post-transform'`) с проверкой владения `draftId` и доступа `UserChannel` к `referencePostIds`.
   - **Интерфейс и мосты**: двухпанельное окно `PostStudioModal`, безопасное AST-превью `TelegramHtmlPreview` (без `dangerouslySetInnerHTML`), доска `ContentPlanBoard` на `PostDraftItem[]` («Новый пост с нуля», «Открыть в Студии»), кнопки входа в `PostSelectionTray` («В студию (K)»), `PostAnalysisModal` и `/posts`, раздел справки `post-studio`.

## Проверенные результаты на `2026-12-02`

- Миграция `20261202213000_post_drafts` применена к `tgmon_ai87_test` и `tgmon`, `prisma generate` выполнен.
- `docker compose exec -T web npx tsc --noEmit`: пройдено (`0` ошибок).
- `docker compose exec -T web npx eslint src --max-warnings=0`: пройдено (`0` ошибок и `0` предупреждений).
- Проверка `U+2014` в `src/`, `prisma/`, `docs/`, `scripts/`: пройдено (`U+2014 files: 0`).
- Полный прогон `vitest` на `tgmon_ai87_test` (`RUN_DB_INTEGRATION_TESTS=true npx vitest run --maxWorkers=1`): пройдено `205 passed (205)` тест-файлов, `1267 passed (1267)` тестов (`0` пропущено, включая `store.integration.test.ts` и `publication-performance.integration.test.ts`).
- `docker compose -f docker-compose.yml -f docker-compose.dev.yml run --rm --no-deps -e NODE_ENV=production web npm run build`: пройдено (`22/22` static pages, `65` API-маршрутов).
- `curl.exe -s http://localhost:4000/api/health?scope=web`: `{"status":"ok","scope":"web"}`.

## Текущее состояние и следующий шаг

- **Блокеры**: отсутствуют.
- **Следующий шаг**: Итерация 3 контура автора - безопасное личное превью черновика в привязанный Telegram-бот (`/preview`) без риска отправки в публичный канал, а также актуальная задача `#90`.
