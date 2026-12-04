import { prisma } from './prisma';
import { logger } from './logger';
import { inspectTelegramPostText } from './telegram-post-limits';
import type { PostDraftTargetFormat, TelegramTextInspection } from './types';

const STRICT_PRIVATE_CHAT_ID_RE = /^[1-9]\d{0,19}$/;
const TELEGRAM_API_TIMEOUT_MS = 10_000;

export type TelegramPreviewErrorCode =
  | 'bot_not_configured'
  | 'forbidden_user'
  | 'draft_not_found'
  | 'telegram_not_linked'
  | 'non_private_chat'
  | 'bot_not_started'
  | 'invalid_draft_text'
  | 'limit_exceeded'
  | 'invalid_html'
  | 'telegram_html_rejected'
  | 'telegram_unavailable';

export interface TelegramPreviewSuccessResult {
  ok: true;
  chatIdMasked: string;
  messageId: number | null;
  inspection: TelegramTextInspection;
}

export interface TelegramPreviewErrorResult {
  ok: false;
  status: 400 | 403 | 404 | 422 | 502 | 503;
  code: TelegramPreviewErrorCode;
  error: string;
  inspection?: TelegramTextInspection;
}

export type TelegramPreviewResult = TelegramPreviewSuccessResult | TelegramPreviewErrorResult;

interface TelegramBotApiResponse<T> {
  ok?: boolean;
  error_code?: number;
  description?: string;
  result?: T;
}

export function isStrictPrivateTelegramChatId(value: unknown): value is string {
  return typeof value === 'string' && STRICT_PRIVATE_CHAT_ID_RE.test(value.trim());
}

export function redactTelegramBotSecret(message: string, token?: string): string {
  let masked = message.replace(/(api\.telegram\.org\/bot)([^\s/?]+)/gi, '$1[REDACTED]');
  const trimmedToken = token?.trim();
  if (trimmedToken && trimmedToken.length >= 4) {
    masked = masked.replaceAll(trimmedToken, '[REDACTED]');
  }
  return masked;
}

export function maskChatId(chatId: string): string {
  const trimmed = chatId.trim();
  if (trimmed.length <= 4) return `...${trimmed}`;
  return `***${trimmed.slice(-4)}`;
}

export function resolveUserPrivateTelegramChatId(user: {
  telegramChatId: string | null;
  telegramSub: string | null;
}):
  | { ok: true; chatId: string }
  | { ok: false; status: 400; code: 'telegram_not_linked' | 'non_private_chat'; error: string } {
  const rawChatId = typeof user.telegramChatId === 'string' ? user.telegramChatId.trim() : '';
  const rawSub = typeof user.telegramSub === 'string' ? user.telegramSub.trim() : '';
  const hasNonPrivateChatId = rawChatId.length > 0;

  if (isStrictPrivateTelegramChatId(rawChatId)) {
    return { ok: true, chatId: rawChatId };
  }

  if (isStrictPrivateTelegramChatId(rawSub)) {
    return { ok: true, chatId: rawSub };
  }

  if (hasNonPrivateChatId) {
    return {
      ok: false,
      status: 400,
      code: 'non_private_chat',
      error:
        'Для безопасного превью в Настройках должен быть указан числовой личный Telegram Chat ID (не @username и не ID канала/группы).',
    };
  }

  return {
    ok: false,
    status: 400,
    code: 'telegram_not_linked',
    error:
      'Сначала привяжите личный Telegram в Настройках и отправьте /start вашему боту.',
  };
}

function buildPreviewServiceHeader(
  title: string | null | undefined,
  inspection: TelegramTextInspection,
): string {
  const formatLabel =
    inspection.targetFormat === 'media' ? 'Пост с медиа (до 1024)' : 'Текстовый пост (до 4096)';
  const safeTitle = title?.trim() ? title.trim().slice(0, 120) : 'Без заголовка';
  return [
    `Тестовое превью черновика: ${safeTitle}`,
    `Формат: ${formatLabel} · ${inspection.visibleLength}/${inspection.limit} симв.`,
    'Ниже отправлено чистое сообщение для проверки рендера и копирования:',
  ].join('\n');
}

async function callBotApi<T>(
  token: string,
  method: 'getChat' | 'sendMessage',
  body: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<{ httpStatus: number; payload: TelegramBotApiResponse<T> | null }> {
  const response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TELEGRAM_API_TIMEOUT_MS),
  });
  let payload: TelegramBotApiResponse<T> | null = null;
  try {
    payload = (await response.json()) as TelegramBotApiResponse<T>;
  } catch {
    payload = null;
  }
  return { httpStatus: response.status, payload };
}

export async function deliverDraftPreviewToPrivateChat(params: {
  chatId: string;
  title?: string | null;
  draftText: string;
  targetFormat: PostDraftTargetFormat;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<TelegramPreviewResult> {
  const chatId = typeof params.chatId === 'string' ? params.chatId.trim() : '';
  if (!isStrictPrivateTelegramChatId(chatId)) {
    return {
      ok: false,
      status: 400,
      code: 'non_private_chat',
      error: 'Отправка превью допускается только по положительному числовому ID личного чата.',
    };
  }

  const normalizedDraft = typeof params.draftText === 'string' ? params.draftText.trim() : '';
  const inspection = inspectTelegramPostText(normalizedDraft, params.targetFormat);
  if (!normalizedDraft || inspection.visibleLength === 0) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_draft_text',
      error: 'Добавьте текст черновика перед отправкой превью в бот.',
      inspection,
    };
  }
  if (!inspection.fitsLimit) {
    return {
      ok: false,
      status: 400,
      code: 'limit_exceeded',
      error: `Текст превышает лимит Telegram (${inspection.visibleLength}/${inspection.limit} видимых символов).`,
      inspection,
    };
  }
  if (!inspection.isValidHtml) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_html',
      error: `Исправьте разметку Telegram HTML: ${inspection.issues[0]?.message ?? 'некорректный тег'}`,
      inspection,
    };
  }

  const token = (params.token ?? process.env.TELEGRAM_BOT_TOKEN ?? '').trim();
  if (!token) {
    return {
      ok: false,
      status: 503,
      code: 'bot_not_configured',
      error: 'Telegram-бот не настроен на сервере (отсутствует TELEGRAM_BOT_TOKEN).',
      inspection,
    };
  }

  const fetchImpl = params.fetchImpl ?? fetch;

  try {
    const getChatRes = await callBotApi<{ id?: number; type?: string }>(
      token,
      'getChat',
      { chat_id: chatId },
      fetchImpl,
    );

    if (getChatRes.httpStatus === 400 || getChatRes.httpStatus === 403 || getChatRes.payload?.ok === false && (getChatRes.payload.error_code === 400 || getChatRes.payload.error_code === 403)) {
      return {
        ok: false,
        status: 422,
        code: 'bot_not_started',
        error: 'Бот не может написать вам первым. Откройте Telegram-бота, отправьте /start и повторите отправку превью.',
        inspection,
      };
    }

    if (getChatRes.httpStatus < 200 || getChatRes.httpStatus >= 300 || !getChatRes.payload?.ok) {
      return {
        ok: false,
        status: 502,
        code: 'telegram_unavailable',
        error: 'Не удалось проверить личный чат через Telegram Bot API.',
        inspection,
      };
    }

    if (getChatRes.payload.result?.type !== 'private') {
      logger.warn('Blocked Telegram preview attempt to non-private chat', {
        chatIdMasked: maskChatId(chatId),
        chatType: getChatRes.payload.result?.type ?? 'unknown',
      });
      return {
        ok: false,
        status: 403,
        code: 'non_private_chat',
        error: 'Отправка превью разрешена строго в личный диалог (private) с ботом.',
        inspection,
      };
    }

    const headerText = buildPreviewServiceHeader(params.title, inspection);
    const headerRes = await callBotApi<{ message_id?: number }>(
      token,
      'sendMessage',
      { chat_id: chatId, text: headerText },
      fetchImpl,
    );

    if (headerRes.httpStatus === 403 || headerRes.payload?.error_code === 403) {
      return {
        ok: false,
        status: 422,
        code: 'bot_not_started',
        error: 'Бот не может написать вам первым. Откройте Telegram-бота, отправьте /start и повторите отправку превью.',
        inspection,
      };
    }

    if (headerRes.httpStatus < 200 || headerRes.httpStatus >= 300 || headerRes.payload?.ok === false) {
      return {
        ok: false,
        status: 502,
        code: 'telegram_unavailable',
        error: 'Telegram Bot API отклонил служебное сообщение превью.',
        inspection,
      };
    }

    const previewRes = await callBotApi<{ message_id?: number }>(
      token,
      'sendMessage',
      {
        chat_id: chatId,
        text: normalizedDraft,
        parse_mode: 'HTML',
        disable_web_page_preview: false,
      },
      fetchImpl,
    );

    if (previewRes.httpStatus === 400 || previewRes.payload?.error_code === 400) {
      const detail = previewRes.payload?.description
        ? redactTelegramBotSecret(String(previewRes.payload.description), token)
        : 'невалидная разметка Telegram HTML';
      return {
        ok: false,
        status: 400,
        code: 'telegram_html_rejected',
        error: `Telegram отклонил форматирование поста: ${detail}`,
        inspection,
      };
    }

    if (previewRes.httpStatus === 403 || previewRes.payload?.error_code === 403) {
      return {
        ok: false,
        status: 422,
        code: 'bot_not_started',
        error: 'Бот заблокирован или диалог не начат. Отправьте /start боту и повторите попытку.',
        inspection,
      };
    }

    if (previewRes.httpStatus < 200 || previewRes.httpStatus >= 300 || previewRes.payload?.ok === false) {
      return {
        ok: false,
        status: 502,
        code: 'telegram_unavailable',
        error: 'Не удалось доставить текст превью в Telegram.',
        inspection,
      };
    }

    return {
      ok: true,
      chatIdMasked: maskChatId(chatId),
      messageId:
        typeof previewRes.payload?.result?.message_id === 'number'
          ? previewRes.payload.result.message_id
          : null,
      inspection,
    };
  } catch (error: unknown) {
    const safeError = redactTelegramBotSecret(
      error instanceof Error ? error.message : String(error),
      token,
    );
    logger.warn('Telegram preview delivery error', {
      chatIdMasked: maskChatId(chatId),
      error: safeError,
    });
    return {
      ok: false,
      status: 502,
      code: 'telegram_unavailable',
      error: `Ошибка соединения с Telegram Bot API: ${safeError}`,
      inspection,
    };
  }
}

export async function sendDraftPreviewForUser(
  userId: number,
  input: {
    nicheId?: number | null;
    draftId?: number | null;
    title?: string | null;
    draftText?: string;
    targetFormat?: PostDraftTargetFormat;
  },
  deps?: {
    token?: string;
    fetchImpl?: typeof fetch;
  },
): Promise<TelegramPreviewResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      accessStatus: true,
      telegramChatId: true,
      telegramSub: true,
    },
  });

  if (!user || user.accessStatus !== 'ACTIVE') {
    return {
      ok: false,
      status: 403,
      code: 'forbidden_user',
      error: 'Отправка превью доступна только для активной учётной записи.',
    };
  }

  let storedTitle: string | null = null;
  let storedText = '';
  let storedFormat: PostDraftTargetFormat = 'text';

  if (input.draftId !== undefined && input.draftId !== null) {
    const draft = await prisma.postDraft.findFirst({
      where: {
        id: input.draftId,
        userId,
        ...(input.nicheId !== undefined
          ? { nicheId: input.nicheId !== null ? input.nicheId : -1 }
          : {}),
      },
      select: {
        id: true,
        title: true,
        draftText: true,
        targetFormat: true,
      },
    });
    if (!draft) {
      return {
        ok: false,
        status: 404,
        code: 'draft_not_found',
        error: 'Черновик не найден',
      };
    }
    storedTitle = draft.title;
    storedText = draft.draftText;
    storedFormat = draft.targetFormat === 'media' ? 'media' : 'text';
  }

  const chatResolved = resolveUserPrivateTelegramChatId(user);
  if (!chatResolved.ok) {
    return chatResolved;
  }

  const finalTitle = input.title !== undefined ? input.title : storedTitle;
  const finalText = input.draftText !== undefined ? input.draftText : storedText;
  const finalFormat = input.targetFormat ?? storedFormat;

  return deliverDraftPreviewToPrivateChat({
    chatId: chatResolved.chatId,
    title: finalTitle,
    draftText: finalText,
    targetFormat: finalFormat,
    token: deps?.token,
    fetchImpl: deps?.fetchImpl,
  });
}
