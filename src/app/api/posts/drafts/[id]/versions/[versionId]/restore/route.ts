import type { NextRequest, NextResponse } from 'next/server';
import { writeVersion } from '../../write';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; versionId: string }> },
): Promise<NextResponse> {
  return writeVersion(request, params, (await params).versionId);
}
