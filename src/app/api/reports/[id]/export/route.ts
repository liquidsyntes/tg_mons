import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyBearerToken } from '@/lib/auth';
import { AI_REPORT_TITLES, resolveReportChannelSubtitle } from '@/lib/ai-reports';
import { renderAiReportErrorHtml, renderAiReportHtml } from '@/lib/ai-report-html';
import { parsePositiveIntId } from '@/lib/utils';

function errorResponse(kind: 'format' | 'render'): NextResponse {
  const headers = new Headers();
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Content-Disposition', 'attachment; filename="error.html"');
  return new NextResponse(renderAiReportErrorHtml(kind), { status: 500, headers });
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await verifyBearerToken(req);
    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const reportId = parsePositiveIntId(id);
    if (reportId === null) return new NextResponse('Invalid ID', { status: 400 });

    const report = await prisma.aiReport.findUnique({
      where: { id: reportId },
      include: { channel: true },
    });

    if (
      !report ||
      (report.type === 'persona' && auth.role !== 'ADMIN') ||
      (auth.userId !== null && report.userId !== auth.userId)
    ) {
      return new NextResponse('Report not found', { status: 404 });
    }

    let html: string;
    try {
      html = renderAiReportHtml({
        type: report.type,
        content: report.content,
        channelTitle: resolveReportChannelSubtitle(report),
        createdAt: report.createdAt,
        reportTitle: AI_REPORT_TITLES[report.type] || 'Отчет',
      });
    } catch (error) {
      if (error instanceof SyntaxError) return errorResponse('format');
      throw error;
    }

    const headers = new Headers();
    headers.set('Content-Type', 'text/html; charset=utf-8');
    const safeType = report.type.replace(/[^a-zA-Z0-9_-]/g, '_');
    headers.set('Content-Disposition', `attachment; filename="report_${report.id}_${safeType}.html"`);
    return new NextResponse(html, { status: 200, headers });
  } catch (error) {
    logger.error('Export HTML Error:', undefined, error);
    return errorResponse('render');
  }
}
