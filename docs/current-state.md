# Текущее состояние проекта

Обновлено: **2026-12-03** (ветка `main`, базовый коммит `c91d4ef` + актуализация документации).

## Реализованная работа

1. **Итерация 1 - точечный анализ 1..5 выбранных постов**:
   - `src/lib/metrics/post-anatomy.ts`, `POST /api/posts/analyze`, `POST /api/ai/post-analysis` (`withAiOperation`), `POST /api/reports/post-analysis`, `PostSelectionContext`, `PostSelectionTray`, `PostAnalysisModal`.
2. **Итерация 2 - модель `PostDraft` и Студия «Моего канала»**:
   - Миграция `20261202213000_post_drafts` (`post_drafts`, `post_draft_references`, `32` модели в `schema.prisma`), перенос активных карточек `user_saved_posts`, поддержка `draftPublications` в замерах 24ч/48ч.
   - `src/lib/telegram-post-limits.ts` (AST-инспектор `1024`/`4096`), `src/lib/my-channel-voice.ts` (профиль голоса за 60 дней), CRUD `/api/posts/drafts`, AI-операции `/api/ai/post-studio/draft` и `transform`, двухпанельная `PostStudioModal`, `TelegramHtmlPreview`, обновлённая доска `ContentPlanBoard`.
3. **Итерация 3 - безопасное личное Telegram-превью, команды бота и экспорт Markdown**:
   - `src/lib/telegram-preview.ts`: 4-уровневая защита отправки превью без MTProto, без `chatId` из тела и без fallback на `TELEGRAM_CHAT_ID`; строгий фильтр `/^[1-9]\d{0,19}$/`, проверка `getChat.type === 'private'` и двухшаговое HTML-превью (`422 bot_not_started` при отсутствии `/start`).
   - `POST /api/posts/drafts/preview` и `POST /api/posts/drafts/[id]/preview`.
   - `src/lib/telegram-bot/`: приватные команды `/drafts [ready|work|idea|all]` (`/plan`) и `/preview <id>` (`/draft <id>`), плюс авторизация личного чата по `User.telegramSub`.
   - `telegramHtmlToMarkdown` в `telegram-post-limits.ts`, кнопки «Тест в Telegram-бот» и «Скачать .md» в `PostStudioModal`, кнопка «В бот» в `ContentPlanBoard`, обновление `/help`.
4. **Таймауты длительной генерации AI (`c91d4ef`) и полная синхронизация документации**:
   - В `src/lib/openrouter.ts` выделены `OPENROUTER_LONG_TIMEOUT_MS = 150_000` (для `post-analysis` и `post-studio/draft`) и `OPENROUTER_EDIT_TIMEOUT_MS = 120_000` (для `post-studio/transform`), ниже 180-секундного lease `AiProviderCall`, и ограничена многословность служебных полей в `src/lib/ai-studio-prompts.ts`.
   - Синхронизированы с кодовой базой `README.md`, `docs/overview.md`, `docs/architecture.md`, `docs/analytics-formulas.md`, `docs/database.md` (также исправлена склейка `5a. AdPlacement` / `5b. PostDraft`), `docs/api-reference.md` и `docs/deployment.md`.

## Проверки в текущей сессии (`2026-12-03`)

- В рамках документационной задачи (коммит `c91d4ef` с правками таймаутов проверен перед этим: `tsc --noEmit` `0` ошибок, `eslint` `0` ошибок, `vitest run src/app/api/ai src/lib` - `690 passed | 9 skipped`):
  - Проверка отсутствия `U+2014` во всех 620 текстовых файлах (`README.md`, `src/`, `prisma/`, `docs/`, `scripts/`): пройдено (`EMDASH_TEXT_FILES=0`).
  - Проверка локальных относительных markdown-ссылок в `README.md` и изменённых документах `docs/*.md`: все ссылки в обновлённых файлах разрешаются к существующим путям (единственная битая ссылка обнаружена в нетронутом историческом `docs/adr/0001-anti-fraud-detection-architecture.md` на перенесённый `src/lib/citationIndex.ts`).
  - Инспекция `git diff --stat` (8 обновлённых файлов, без секретов и посторонних правок).
  - Docker-образы для документационных правок по правилам `AGENTS.md` не пересобирались; полный набор тестов и `next build` в рамках этого документационного шага не запускались.

## Текущее состояние и следующий шаг

- **Блокеры**: отсутствуют (остаётся проверить в UI генерацию черновика в Студии под текущей рассуждающей моделью).
- **Следующий шаг**: подтвердить работу кнопки «Сгенерировать черновик AI» в живой Студии и далее переходить к задачам бэклога, включая `#90`.
