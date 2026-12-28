import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mockVerifyBearerToken = vi.hoisted(() => vi.fn());
const mockResolveRequestNiche = vi.hoisted(() => vi.fn());
const mockSendDraftPreviewForUser = vi.hoisted(() => vi.fn());
const mockLoggerError = vi.hoisted(() => vi.fn());

vi.mock('@/lib/auth', () => ({
  verifyBearerToken: mockVerifyBearerToken,
}));

vi.mock('@/lib/user-niches', () => ({
  resolveRequestNiche: mockResolveRequestNiche,
}));

vi.mock('@/lib/telegram-preview', () => ({
  sendDraftPreviewForUser: mockSendDraftPreviewForUser,
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: mockLoggerError },
}));

import { POST } from '../route';

describe('POST /api/posts/drafts/preview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifyBearerToken.mockResolvedValue({ authorized: true, userId: 7 });
    mockResolveRequestNiche.mockResolvedValue({ userId: 7, nicheId: 4, niche: { id: 4 } });
  });

  it('passes through 401 when unauthorized', async () => {
    mockVerifyBearerToken.mockResolvedValue({
      authorized: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    });
    const req = new NextRequest('http://localhost/api/posts/drafts/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draftText: 'Текст' }),
    });
    expect((await POST(req)).status).toBe(401);
  });

  it('rejects shared-secret session without userId with 403', async () => {
    mockVerifyBearerToken.mockResolvedValue({ authorized: true, userId: null });
    const req = new NextRequest('http://localhost/api/posts/drafts/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draftText: 'Текст' }),
    });
    expect((await POST(req)).status).toBe(403);
  });

  it('validates body fields and empty draftText without draftId', async () => {
    const reqEmpty = new NextRequest('http://localhost/api/posts/drafts/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draftText: '   ' }),
    });
    expect((await POST(reqEmpty)).status).toBe(400);

    const reqBadFormat = new NextRequest('http://localhost/api/posts/drafts/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draftText: 'Текст', targetFormat: 'video' }),
    });
    expect((await POST(reqBadFormat)).status).toBe(400);
  });

  it('ignores malicious client chatId and forwards sanitized payload to sendDraftPreviewForUser', async () => {
    mockSendDraftPreviewForUser.mockResolvedValue({
      ok: true,
      chatIdMasked: '***4321',
      messageId: 501,
      inspection: {
        rawLength: 10,
        visibleLength: 10,
        limit: 1024,
        targetFormat: 'media',
        remainingChars: 1014,
        fitsLimit: true,
        isValidHtml: true,
        issues: [],
      },
    });

    const req = new NextRequest('http://localhost/api/posts/drafts/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chatId: '@public_channel',
        draftId: 12,
        title: 'Превью',
        draftText: '<b>Тест</b>',
        targetFormat: 'media',
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toMatchObject({ ok: true, chatIdMasked: '***4321', messageId: 501 });
    expect(mockSendDraftPreviewForUser).toHaveBeenCalledWith(7, {
      nicheId: 4,
      draftId: 12,
      title: 'Превью',
      draftText: '<b>Тест</b>',
      targetFormat: 'media',
    });
  });

  it('returns 404 draft_not_found when draftId is set and niche is missing', async () => {
    mockResolveRequestNiche.mockResolvedValue({ userId: 7, nicheId: null, niche: null });

    const req = new NextRequest('http://localhost/api/posts/drafts/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draftId: 12 }),
    });
    const res = await POST(req);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Черновик не найден', code: 'draft_not_found' });
    expect(mockSendDraftPreviewForUser).not.toHaveBeenCalled();
  });

  it('does not resolve niche when draftId is omitted and preserves optional inspection on error', async () => {
    const inspection = {
      rawLength: 10,
      visibleLength: 10,
      limit: 4096,
      targetFormat: 'text',
      remainingChars: 4086,
      fitsLimit: true,
      isValidHtml: false,
      issues: [],
    };
    mockSendDraftPreviewForUser.mockResolvedValue({
      ok: false,
      status: 400,
      code: 'invalid_html',
      error: 'Некорректная разметка',
      inspection,
    });

    const req = new NextRequest('http://localhost/api/posts/drafts/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draftText: '<b>Текст' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'Некорректная разметка',
      code: 'invalid_html',
      inspection,
    });
    expect(mockResolveRequestNiche).not.toHaveBeenCalled();
  });

  it('returns exact upstream status codes like 422 bot_not_started', async () => {
    mockSendDraftPreviewForUser.mockResolvedValue({
      ok: false,
      status: 422,
      code: 'bot_not_started',
      error: 'Откройте бота и отправьте /start',
    });

    const req = new NextRequest('http://localhost/api/posts/drafts/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draftText: 'Текст' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'bot_not_started' });
  });

  it('returns safe 500 without leaking error.message on unexpected failure', async () => {
    const failure = new Error('sensitive db secret');
    mockSendDraftPreviewForUser.mockRejectedValue(failure);

    const req = new NextRequest('http://localhost/api/posts/drafts/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draftText: 'Текст' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Не удалось отправить превью в Telegram-бот' });
    expect(mockLoggerError).toHaveBeenCalledWith('POST /api/posts/drafts/preview error:', undefined, failure);
  });
});
