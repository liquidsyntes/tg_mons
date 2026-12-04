import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockUserFindUnique = vi.hoisted(() => vi.fn());
const mockDraftFindFirst = vi.hoisted(() => vi.fn());

vi.mock('../prisma', () => ({
  prisma: {
    user: { findUnique: mockUserFindUnique },
    postDraft: { findFirst: mockDraftFindFirst },
  },
}));

import {
  deliverDraftPreviewToPrivateChat,
  isStrictPrivateTelegramChatId,
  redactTelegramBotSecret,
  resolveUserPrivateTelegramChatId,
  sendDraftPreviewForUser,
} from '../telegram-preview';

describe('telegram-preview', () => {
  const originalBotChat = process.env.TELEGRAM_CHAT_ID;
  const originalBotToken = process.env.TELEGRAM_BOT_TOKEN;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.TELEGRAM_CHAT_ID = '-1009999999999';
    process.env.TELEGRAM_BOT_TOKEN = '12345:SECRET_TOKEN_XYZ';
  });

  afterAll(() => {
    process.env.TELEGRAM_CHAT_ID = originalBotChat;
    process.env.TELEGRAM_BOT_TOKEN = originalBotToken;
  });

  it('strictly accepts only positive numeric chat IDs and rejects channels/usernames', () => {
    expect(isStrictPrivateTelegramChatId('123456789')).toBe(true);
    expect(isStrictPrivateTelegramChatId('-1001234567890')).toBe(false);
    expect(isStrictPrivateTelegramChatId('@mychannel')).toBe(false);
    expect(isStrictPrivateTelegramChatId('0')).toBe(false);
    expect(isStrictPrivateTelegramChatId('')).toBe(false);
  });

  it('never falls back to process.env.TELEGRAM_CHAT_ID and resolves personal sub when chatId is channel handle', () => {
    expect(
      resolveUserPrivateTelegramChatId({ telegramChatId: null, telegramSub: null }),
    ).toMatchObject({ ok: false, status: 400, code: 'telegram_not_linked' });

    expect(
      resolveUserPrivateTelegramChatId({ telegramChatId: '@public_channel', telegramSub: null }),
    ).toMatchObject({ ok: false, status: 400, code: 'non_private_chat' });

    expect(
      resolveUserPrivateTelegramChatId({ telegramChatId: '-100555666', telegramSub: '987654321' }),
    ).toEqual({ ok: true, chatId: '987654321' });
  });

  it('redacts bot tokens from URLs and raw strings', () => {
    const raw = 'Fetch https://api.telegram.org/bot12345:SECRET_TOKEN_XYZ/sendMessage failed: 12345:SECRET_TOKEN_XYZ';
    const clean = redactTelegramBotSecret(raw, '12345:SECRET_TOKEN_XYZ');
    expect(clean).not.toContain('SECRET_TOKEN_XYZ');
    expect(clean).toContain('[REDACTED]');
  });

  it('blocks delivery when Bot API getChat reports non-private chat', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      json: async () => ({ ok: true, result: { id: 12345, type: 'supergroup' } }),
    });

    const res = await deliverDraftPreviewToPrivateChat({
      chatId: '123456789',
      title: 'Тест',
      draftText: '<b>Привет</b>',
      targetFormat: 'text',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res).toMatchObject({ ok: false, status: 403, code: 'non_private_chat' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns 422 bot_not_started when user has not started the bot yet', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 400,
      json: async () => ({ ok: false, error_code: 400, description: 'Bad Request: chat not found' }),
    });

    const res = await deliverDraftPreviewToPrivateChat({
      chatId: '123456789',
      draftText: 'Текст поста',
      targetFormat: 'text',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res).toMatchObject({ ok: false, status: 422, code: 'bot_not_started' });
  });

  it('sends two-step preview (service header + HTML message) after verifying private chat', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        status: 200,
        json: async () => ({ ok: true, result: { id: 123456789, type: 'private' } }),
      })
      .mockResolvedValueOnce({
        status: 200,
        json: async () => ({ ok: true, result: { message_id: 1001 } }),
      })
      .mockResolvedValueOnce({
        status: 200,
        json: async () => ({ ok: true, result: { message_id: 1002 } }),
      });

    mockUserFindUnique.mockResolvedValue({
      id: 7,
      accessStatus: 'ACTIVE',
      telegramChatId: '123456789',
      telegramSub: null,
    });

    const res = await sendDraftPreviewForUser(
      7,
      {
        title: 'Мой заголовок',
        draftText: '<b>Хук</b>\nОсновной текст',
        targetFormat: 'media',
      },
      { fetchImpl: fetchMock as unknown as typeof fetch },
    );

    expect(res).toMatchObject({
      ok: true,
      chatIdMasked: '***6789',
      messageId: 1002,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const secondCallBody = JSON.parse(String((fetchMock.mock.calls[2][1] as RequestInit).body));
    expect(secondCallBody.parse_mode).toBe('HTML');
    expect(secondCallBody.chat_id).toBe('123456789');
  });

  it('rejects overflow or invalid HTML before calling Telegram Bot API', async () => {
    const fetchMock = vi.fn();
    mockUserFindUnique.mockResolvedValue({
      id: 7,
      accessStatus: 'ACTIVE',
      telegramChatId: '123456789',
      telegramSub: null,
    });

    const overflow = await sendDraftPreviewForUser(
      7,
      { draftText: 'а'.repeat(1025), targetFormat: 'media' },
      { fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect(overflow).toMatchObject({ ok: false, status: 400, code: 'limit_exceeded' });

    const invalidHtml = await sendDraftPreviewForUser(
      7,
      { draftText: '<div>Плохой тег</div>', targetFormat: 'text' },
      { fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect(invalidHtml).toMatchObject({ ok: false, status: 400, code: 'invalid_html' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 404 when draftId does not belong to current user or niche', async () => {
    mockUserFindUnique.mockResolvedValue({
      id: 7,
      accessStatus: 'ACTIVE',
      telegramChatId: '123456789',
      telegramSub: null,
    });
    mockDraftFindFirst.mockResolvedValue(null);

    const res = await sendDraftPreviewForUser(7, { draftId: 999, nicheId: 4 });
    expect(res).toMatchObject({ ok: false, status: 404, code: 'draft_not_found' });
    expect(mockDraftFindFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 999, userId: 7, nicheId: 4 },
    }));
  });
});
