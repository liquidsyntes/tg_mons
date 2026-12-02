# Текущее состояние проекта

Обновлено: **2026-12-02** (ветка `main`, по итогам Итерации 1 контура автора: точечный анализ 1..5 выбранных публикаций).

## Реализованная работа (Итерация 1: Точечный анализ 1..5 постов)

1. **Детерминированная анатомия публикаций (`src/lib/metrics/post-anatomy.ts`)**:
   - Сравнение каждого выбранного поста (`1..5` ID) с 30-дневной медианой того же канала и признака `isAd` (`viewsMultiplier`, `viewsPercentile`, `erDelta`, `errDelta`, `forwardRatePer1k`, `commentRatePer1k`, защита от `< 5` постов и нулевых знаменателей + `DataEvidence`).
   - Объединение кривой LTV до 72ч (`PostSnapshot`, `PostViewSnapshot`, `PostPerformanceCheckpoint`) и 48-часового импульса реакций/пересылок (`PostEngagementHour`).
   - Анатомия текста: UTF-16 длина, лимиты Telegram (`<=1024` подпись к медиа / `<=4096` текст), абзацы, 7 структурных сигналов и сверка с форматом «Моего канала».
2. **API и AI-контур (`withAiOperation` + `callOpenRouter`)**:
   - `POST /api/posts/analyze`: детерминированный разбор `1..5` постов с проверкой активной подписки `UserChannel`.
   - `src/lib/ai-operations/route.ts`: расширена `checkOperationAccess` на `postId` / `postIds` и добавлена предпроверка схемы `post-analysis` до резервирования `AiOperation`.
   - `POST /api/ai/post-analysis` (`kind: 'post-analysis'`): AI-разбор хука, структуры, триггеров, слабых мест, сравнительного синтеза (`> 1` поста) и идей адаптации с анти-сикофансией и санитизацией `U+2014`.
3. **Явное сохранение в `/reports` и экспорт**:
   - `POST /api/reports/post-analysis`: идемпотентное сохранение подтверждённого ответа `AiOperation` в `AiReport` (`type: 'post_analysis'`) только по клику пользователя, поддержка в `/reports`, `/reports/[id]`, Markdown и HTML-экспорте.
4. **UI-контур и точки входа**:
   - Сквозная корзина отбора `PostSelectionContext` (`sessionStorage`, до 5 постов) + `PostSelectionTray` + двухслойное окно `PostAnalysisModal` (графики Recharts с `radius={[3, 3, 0, 0]}`, передача идеи в `/api/posts/saved` с подтверждением перезаписи существующего черновика).
   - Кнопки «Разобрать», «+ В подборку» и «Разобрать сюжет» в `/posts`, `ContentPlanBoard`, `AdCreativesPanel`, `RecentPosts`, `PostReaderModal` и `NewsjackingClusterCard`, а также раздел справки `post-analysis` в `/help`.

## Проверенные результаты на `2026-12-02`

- `docker compose exec -T web npx tsc --noEmit`: пройдено (`0` ошибок).
- `docker compose exec -T web npx eslint src --max-warnings=0`: пройдено (`0` ошибок и `0` предупреждений).
- Проверка `U+2014` в `src/`, `docs/`, `scripts/`: пройдено (`OK: 0 U+2014`).
- `docker compose exec -T -e DATABASE_URL="postgresql://postgres:password@postgres:5432/tgmon_ai87_test?schema=public" -e RUN_DB_INTEGRATION_TESTS=true web npm test -- --maxWorkers=1`: пройдено `198 passed (198)` тест-файлов, `1233 passed (1233)` тестов (`0` пропущено, включая PostgreSQL интеграционные тесты).
- `docker compose -f docker-compose.yml -f docker-compose.dev.yml run --rm --no-deps -e NODE_ENV=production web npm run build`: пройдено (`22/22` static pages, `61` API-маршрут).
- `curl.exe -s http://localhost:4000/api/health?scope=web`: `{"status":"ok","scope":"web"}`.

## Текущее состояние и следующий шаг

- **Блокеры**: отсутствуют.
- **Следующий шаг**: Итерация 2 - модель черновиков `PostDraft` + `PostDraftReference` (`0..5` референсов, миграция карточек контент-плана и замеров `publishedPostId`) и Студия «Моего канала» с авто-профилем голоса и контролем Telegram HTML (`1024`/`4096`), а также актуальная задача `#90`.
