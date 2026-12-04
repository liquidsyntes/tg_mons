import React from 'react';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { FileText } from 'lucide-react';
import { Header } from '@/components/Header';
import { HelpPopover } from '@/components/help/HelpPopover';
import { ReportsListClient } from '@/components/ReportsListClient';
import { cookies } from 'next/headers';
import { parseSessionCookieValue, SESSION_COOKIE_NAME } from '@/lib/auth';
import { resolveReportChannelSubtitle } from '@/lib/ai-reports';
import { resolveServerNiche } from '@/lib/user-niches';

export const revalidate = 0;

export default async function ReportsPage({
  searchParams,
}: {
  searchParams?: Promise<{ scope?: string }>;
}) {
  const cookieStore = await cookies();
  const session = await parseSessionCookieValue(cookieStore.get(SESSION_COOKIE_NAME)?.value);
  const isAdmin = session?.role === 'ADMIN';
  const resolvedParams = searchParams ? await searchParams : undefined;
  const showAllNiches = resolvedParams?.scope === 'all';
  const nicheCtx = session?.userId ? await resolveServerNiche(session.userId) : null;

  const whereClause = {
    ...(session?.userId ? { userId: session.userId } : {}),
    ...(session?.userId && !showAllNiches ? { nicheId: nicheCtx?.nicheId ?? -1 } : {}),
    ...(!isAdmin ? { type: { not: 'persona' } } : {}),
  };

  const reports = await prisma.aiReport.findMany({
    where: Object.keys(whereClause).length > 0 ? whereClause : undefined,
    orderBy: { createdAt: 'desc' },
    include: {
      channel: true,
      userNiche: { select: { id: true, name: true, color: true } },
    },
  });

  // Convert dates to strings to pass to client component safely
  const plainReports = reports.map(r => ({
    id: r.id,
    type: r.type,
    createdAt: r.createdAt.toISOString(),
    channel: { title: resolveReportChannelSubtitle(r) },
    niche: r.userNiche
      ? { id: r.userNiche.id, name: r.userNiche.name, color: r.userNiche.color }
      : null,
  }));

  return (
    <div className="min-h-screen flex flex-col bg-background text-slate-100">
      <Header />
      <main className="flex-1 site-shell w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 flex flex-col gap-[6px]">
        <div className="bg-surface border border-border rounded-2xl p-4 sm:p-6 shadow-sm flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-white mb-2 flex items-center gap-2">
              <FileText className="w-6 h-6 text-accent" />
              <span>Архив AI-отчетов</span>
              <HelpPopover sectionId="ai-reports-compare" />
            </h1>
            <p className="text-sm text-slate-400">
              Все сгенерированные контент-анализы и сравнения. Выберите два отчета галочками, чтобы проанализировать динамику изменений.
            </p>
          </div>
          {session?.userId ? (
            <div
              className="inline-flex shrink-0 items-center rounded-xl border border-border bg-slate-900 p-1 gap-1 self-start lg:self-auto"
              role="group"
              aria-label="Фильтр отчетов по нишам"
            >
              <Link
                href="/reports"
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  !showAllNiches
                    ? 'bg-accent text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {nicheCtx?.niche ? `Текущая ниша: ${nicheCtx.niche.name}` : 'Текущая ниша'}
              </Link>
              <Link
                href="/reports?scope=all"
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  showAllNiches
                    ? 'bg-accent text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Все ниши аккаунта
              </Link>
            </div>
          ) : null}
        </div>

        <ReportsListClient reports={plainReports} />
      </main>
    </div>
  );
}
