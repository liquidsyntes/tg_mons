import { NextRequest, NextResponse } from 'next/server';
import { isSecureRequest, verifyBearerToken } from '@/lib/auth';
import { ACTIVE_NICHE_COOKIE_NAME } from '@/lib/user-niches';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const auth = await verifyBearerToken(request);
  if (!auth.authorized) return auth.response;

  const response = NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
  response.cookies.set({
    name: ACTIVE_NICHE_COOKIE_NAME,
    value: '',
    httpOnly: true,
    secure: isSecureRequest(request),
    sameSite: 'strict',
    expires: new Date(0),
    path: '/',
  });
  return response;
}
