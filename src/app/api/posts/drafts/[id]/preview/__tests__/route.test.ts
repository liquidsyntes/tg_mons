import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mockVerifyBearerToken = vi.hoisted(() => vi.fn());
const mockResolveRequestNiche = vi.hoisted(() => vi.fn());
const mockSendDraftPreviewForUser = vi.hoisted(() => vi.fn());

vi.mock('@/lib/auth', () => ({
  verifyBearerToken: mockVerifyBearerToken,
}));

vi.mock('@/lib/user-niches', () => ({
  resolveRequestNiche: mockResolveRequestNiche,
}));

vi.mock('@/lib/telegram-preview', () => ({
  sendDraftPreviewForUser: mockSendDraftPreviewForUser,
}));

import { POST } from '../route';

describe('POST /api/posts/drafts/[id]/preview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifyBearerToken.mockResolvedValue({ authorized: true, userId: 7 });
    mockResolveRequestNiche.mockResolvedValue({ userId: 7, nicheId: 4, niche: { id: 4 } });
  });

  it('rejects invalid draft id with 400', async () => {
    const req = new NextRequest('http://localhost/api/posts/drafts/bad/preview', {
      method: 'POST',
    });
    const res = await POST(req, { params: Promise.resolve({ id: 'bad' }) });
    expect(res.status).toBe(400);
  });

  it('rejects master session without userId with 403', async () => {
    mockVerifyBearerToken.mockResolvedValue({ authorized: true, userId: null });
    const req = new NextRequest('http://localhost/api/posts/drafts/12/preview', {
      method: 'POST',
    });
    const res = await POST(req, { params: Promise.resolve({ id: '12' }) });
    expect(res.status).toBe(403);
  });

  it('delivers saved draft preview by draftId and returns 404 when not owned', async () => {
    mockSendDraftPreviewForUser.mockResolvedValueOnce({
      ok: false,
      status: 404,
      code: 'draft_not_found',
      error: 'Черновик не найден',
    });
    const reqMissing = new NextRequest('http://localhost/api/posts/drafts/99/preview', {
      method: 'POST',
    });
    expect((await POST(reqMissing, { params: Promise.resolve({ id: '99' }) })).status).toBe(404);

    mockSendDraftPreviewForUser.mockResolvedValueOnce({
      ok: true,
      chatIdMasked: '***4321',
      messageId: 800,
      inspection: {
        rawLength: 12,
        visibleLength: 12,
        limit: 4096,
        targetFormat: 'text',
        remainingChars: 4084,
        fitsLimit: true,
        isValidHtml: true,
        issues: [],
      },
    });
    const reqOk = new NextRequest('http://localhost/api/posts/drafts/12/preview', {
      method: 'POST',
    });
    const resOk = await POST(reqOk, { params: Promise.resolve({ id: '12' }) });
    expect(resOk.status).toBe(200);
    expect(mockSendDraftPreviewForUser).toHaveBeenCalledWith(7, { draftId: 12, nicheId: 4 });
  });
});
