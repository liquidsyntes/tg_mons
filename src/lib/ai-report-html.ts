export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Only the local JSON tree is mutated; keys and non-string values keep their shape.
function escapeReportData(value: unknown): void {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      const item: unknown = value[index];
      if (typeof item === 'string') value[index] = escapeHtml(item);
      else escapeReportData(item);
    }
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (typeof item === 'string') Reflect.set(value, key, escapeHtml(item));
      else escapeReportData(item);
    }
  }
}

interface AiReportHtmlInput {
  type: string;
  content: string;
  channelTitle: string;
  createdAt: Date;
  reportTitle: string;
}

const REPORT_STYLES = String.raw`
    * { box-sizing: border-box; border: 0 solid; }
    body, h1, h2, h3, p, ul { margin: 0; }
    ul { padding: 0; }
    body {
      background-color: #07111f;
      color: #edf4fb;
      font-family: system-ui, -apple-system, sans-serif;
      line-height: 1.5;
      overflow-wrap: anywhere;
      padding: clamp(1rem, 4vw, 2rem);
    }
    .max-w-4xl { max-width: 56rem; margin: 0 auto; }
    .header { margin-bottom: 2rem; border-bottom: 1px solid #1b3552; padding-bottom: 1rem; }
    .title { font-size: 1.5rem; font-weight: 700; margin-bottom: 0.5rem; }
    .subtitle { color: #91a6bc; font-size: 0.875rem; }

    .block { display: block; }
    .flex { display: flex; }
    .grid { display: grid; }
    .grid-cols-1 { grid-template-columns: minmax(0, 1fr); }
    .grid-cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .col-span-1 { grid-column: span 1 / span 1; }
    .items-center { align-items: center; }
    .justify-between { justify-content: space-between; }
    .justify-center { justify-content: center; }
    .shrink-0 { flex-shrink: 0; }
    .gap-4 { gap: 1rem; }
    .gap-6 { gap: 1.5rem; }
    .h-12 { height: 3rem; }
    .w-12 { width: 3rem; }
    .w-full { width: 100%; }
    .border-collapse { border-collapse: collapse; }

    .mb-1 { margin-bottom: 0.25rem; }
    .mb-2 { margin-bottom: 0.5rem; }
    .mb-3 { margin-bottom: 0.75rem; }
    .mb-4 { margin-bottom: 1rem; }
    .mb-6 { margin-bottom: 1.5rem; }
    .mb-8 { margin-bottom: 2rem; }
    .mt-1 { margin-top: 0.25rem; }
    .mt-2 { margin-top: 0.5rem; }
    .mt-4 { margin-top: 1rem; }
    .mt-8 { margin-top: 2rem; }
    .p-3 { padding: 0.75rem; }
    .p-4 { padding: 1rem; }
    .p-5 { padding: 1.25rem; }
    .p-6 { padding: 1.5rem; }
    .pb-2 { padding-bottom: 0.5rem; }
    .pl-4 { padding-left: 1rem; }
    .pt-2 { padding-top: 0.5rem; }
    .space-y-1 > :not([hidden]) ~ :not([hidden]) { margin-block: 0.25rem 0; }
    .space-y-2 > :not([hidden]) ~ :not([hidden]) { margin-block: 0.5rem 0; }
    .space-y-3 > :not([hidden]) ~ :not([hidden]) { margin-block: 0.75rem 0; }
    .space-y-4 > :not([hidden]) ~ :not([hidden]) { margin-block: 1rem 0; }
    .space-y-6 > :not([hidden]) ~ :not([hidden]) { margin-block: 1.5rem 0; }
    .space-y-8 > :not([hidden]) ~ :not([hidden]) { margin-block: 2rem 0; }

    .list-disc { list-style-type: disc; }
    .text-left { text-align: left; }
    .italic { font-style: italic; }
    .uppercase { text-transform: uppercase; }
    .font-mono { font-family: ui-monospace, monospace; }
    .font-medium { font-weight: 500; }
    .font-semibold { font-weight: 600; }
    .font-bold { font-weight: 700; }
    .font-extrabold { font-weight: 800; }
    .font-black { font-weight: 900; }
    .text-\[10px\] { font-size: 10px; }
    .text-xs { font-size: 0.75rem; line-height: 1rem; }
    .text-sm { font-size: 0.875rem; line-height: 1.25rem; }
    .text-base { font-size: 1rem; line-height: 1.5rem; }
    .text-lg { font-size: 1.125rem; line-height: 1.75rem; }
    .text-xl { font-size: 1.25rem; line-height: 1.75rem; }
    .text-2xl { font-size: 1.5rem; line-height: 2rem; }
    .text-3xl { font-size: 1.875rem; line-height: 2.25rem; }
    .text-5xl { font-size: 3rem; line-height: 1; }

    .text-\[\#79abd6\] { color: #79abd6; }
    .text-\[\#91a6bc\] { color: #91a6bc; }
    .text-\[\#a39fcc\] { color: #a39fcc; }
    .text-\[\#edf4fb\] { color: #edf4fb; }
    .text-\[\#fbebf0\] { color: #fbebf0; }
    .text-amber-100 { color: #fef3c7; }
    .text-amber-200 { color: #fde68a; }
    .text-amber-300 { color: #fcd34d; }
    .text-amber-400 { color: #fbbf24; }
    .text-amber-500 { color: #f59e0b; }
    .text-cyan-100 { color: #cffafe; }
    .text-cyan-200 { color: #a5f3fc; }
    .text-cyan-300 { color: #67e8f9; }
    .text-cyan-400 { color: #22d3ee; }
    .text-cyan-500 { color: #06b6d4; }
    .text-emerald-100 { color: #d1fae5; }
    .text-emerald-200 { color: #a7f3d0; }
    .text-emerald-300 { color: #6ee7b7; }
    .text-emerald-400 { color: #34d399; }
    .text-emerald-500 { color: #10b981; }
    .text-purple-100 { color: #f3e8ff; }
    .text-purple-300 { color: #d8b4fe; }
    .text-purple-400 { color: #c084fc; }
    .text-rose-100 { color: #ffe4e6; }
    .text-rose-200 { color: #fecdd3; }
    .text-rose-300 { color: #fda4af; }
    .text-rose-400 { color: #fb7185; }
    .text-rose-500 { color: #f43f5e; }
    .text-sky-100 { color: #e0f2fe; }
    .text-sky-200 { color: #bae6fd; }
    .text-sky-300 { color: #7dd3fc; }
    .text-sky-400, .text-accent { color: #38bdf8; }
    .text-sky-500 { color: #0ea5e9; }
    .text-slate-400 { color: #94a3b8; }
    .text-violet-300 { color: #c4b5fd; }
    .text-violet-400 { color: #a78bfa; }
    .text-white { color: #fff; }

    .bg-\[\#07111f\] { background-color: #07111f; }
    .bg-\[\#0a192f\] { background-color: #0a192f; }
    .bg-\[\#0a1f16\] { background-color: #0a1f16; }
    .bg-\[\#0d1c2f\] { background-color: #0d1c2f; }
    .bg-\[\#0f0a10\] { background-color: #0f0a10; }
    .bg-\[\#100d2f\] { background-color: #100d2f; }
    .bg-\[\#183b62\]\/20 { background-color: rgb(24 59 98 / 20%); }
    .bg-\[\#1a110a\] { background-color: #1a110a; }
    .bg-\[\#1f0a12\] { background-color: #1f0a12; }
    .bg-\[\#521b2b\] { background-color: #521b2b; }
    .bg-amber-950\/20 { background-color: rgb(69 26 3 / 20%); }
    .bg-amber-950\/30 { background-color: rgb(69 26 3 / 30%); }
    .bg-cyan-900\/20 { background-color: rgb(22 78 99 / 20%); }
    .bg-cyan-900\/30 { background-color: rgb(22 78 99 / 30%); }
    .bg-cyan-950\/30 { background-color: rgb(8 51 68 / 30%); }
    .bg-emerald-950\/20 { background-color: rgb(2 44 34 / 20%); }
    .bg-purple-900\/20 { background-color: rgb(88 28 135 / 20%); }
    .bg-purple-950\/20 { background-color: rgb(59 7 100 / 20%); }
    .bg-rose-950\/10 { background-color: rgb(76 5 25 / 10%); }
    .bg-rose-950\/20 { background-color: rgb(76 5 25 / 20%); }
    .bg-slate-800 { background-color: #1e293b; }
    .bg-slate-800\/70 { background-color: rgb(30 41 59 / 70%); }
    .bg-violet-900\/20 { background-color: rgb(76 29 149 / 20%); }

    .rounded, .rounded-xl, .rounded-2xl, .rounded-3xl { border-radius: 3px; }
    .rounded-full { border-radius: 9999px; }
    .border { border-width: 1px; }
    .border-b { border-bottom-width: 1px; }
    .border-l-2 { border-left-width: 2px; }
    .border-t { border-top-width: 1px; }
    .border-\[\#1b3552\] { border-color: #1b3552; }
    .border-\[\#1b4652\] { border-color: #1b4652; }
    .border-\[\#1b5241\] { border-color: #1b5241; }
    .border-\[\#231b52\] { border-color: #231b52; }
    .border-\[\#521b2b\] { border-color: #521b2b; }
    .border-\[\#52321b\] { border-color: #52321b; }
    .border-\[\#523d1b\] { border-color: #523d1b; }
    .border-\[\#5c9ee8\] { border-color: #5c9ee8; }
    .border-amber-500\/30 { border-color: rgb(245 158 11 / 30%); }
    .border-amber-900\/30 { border-color: rgb(120 53 15 / 30%); }
    .border-cyan-500\/20 { border-color: rgb(6 182 212 / 20%); }
    .border-emerald-500\/30 { border-color: rgb(16 185 129 / 30%); }
    .border-emerald-900\/30 { border-color: rgb(6 78 59 / 30%); }
    .border-purple-500\/20 { border-color: rgb(168 85 247 / 20%); }
    .border-purple-500\/30 { border-color: rgb(168 85 247 / 30%); }
    .border-purple-900\/30 { border-color: rgb(88 28 135 / 30%); }
    .border-rose-500 { border-color: #f43f5e; }
    .border-rose-500\/30 { border-color: rgb(244 63 94 / 30%); }
    .border-rose-900\/20 { border-color: rgb(136 19 55 / 20%); }
    .border-rose-900\/30 { border-color: rgb(136 19 55 / 30%); }
    .border-violet-500\/20 { border-color: rgb(139 92 246 / 20%); }

    @media (min-width: 768px) {
      .md\:grid-cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .md\:grid-cols-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .md\:grid-cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
      .md\:col-span-2 { grid-column: span 2 / span 2; }
    }
`;

export function renderAiReportHtml({ type, content, channelTitle, createdAt, reportTitle }: AiReportHtmlInput): string {
  const parsedData = JSON.parse(content);
  escapeReportData(parsedData);
  const safeChannelTitle = escapeHtml(channelTitle);
  const safeReportTitle = escapeHtml(reportTitle);
    let contentHtml = '';

    // Генерируем HTML чистыми строками, чтобы избежать конфликтов Client/Server компонентов (lucide-react) в Next.js
    if (type === 'summary') {
      contentHtml = `
        <div class="bg-[#07111f] rounded-3xl p-6 border border-[#1b3552] text-[#edf4fb] space-y-8">
          <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
            ${(parsedData.stats || []).map((s: Record<string, unknown>) => `
              <div class="bg-[#0d1c2f] border border-[#1b3552] rounded-2xl p-5">
                <div class="text-3xl font-extrabold">${s.value}</div>
                <div class="text-[#91a6bc] text-sm mt-1">${s.label}</div>
              </div>
            `).join('')}
          </div>

          <h2 class="text-xl font-bold mt-8 mb-4">1. Основные темы</h2>
          <div class="bg-[#0d1c2f] border border-[#1b3552] rounded-2xl p-6">
            ${(parsedData.themes?.bars || []).map((b: Record<string, unknown>) => `<div class="mb-2"><strong>${b.label}</strong>: ${b.percent}%</div>`).join('')}
            ${parsedData.themes?.quote ? `<div class="mt-4 p-4 border-l-2 border-[#5c9ee8] bg-[#183b62]/20 italic">«${parsedData.themes.quote}»</div>` : ''}
          </div>

          <h2 class="text-xl font-bold mt-8 mb-4">2. Тональность и подача</h2>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            ${(parsedData.tone || []).map((t: Record<string, unknown>) => `
              <div class="bg-[#0d1c2f] border border-[#1b3552] rounded-2xl p-5">
                <div class="text-[#79abd6] text-xs uppercase font-bold mb-1">${t.kicker}</div>
                <div class="font-bold mb-2">${t.title}</div>
                <div class="text-sm text-[#91a6bc]">${t.text}</div>
              </div>
            `).join('')}
          </div>

          <h2 class="text-xl font-bold mt-8 mb-4">3. Вывод</h2>
          <div class="bg-[#0d1c2f] border border-[#1b3552] rounded-2xl p-6">
            <p class="text-lg">${parsedData.conclusion?.main || ''}</p>
            <p class="text-sm text-accent mt-2">Приоритет: ${parsedData.conclusion?.priority || ''}</p>
          </div>
        </div>
      `;
    } else if (type === 'action_plan') {
      contentHtml = `
        <div class="bg-[#07111f] rounded-3xl p-6 border border-[#231b52] text-[#edf4fb]">
          <h2 class="text-2xl font-bold mb-2">${parsedData.title}</h2>
          <div class="text-cyan-400 mb-6">Сроки: ${parsedData.estimatedTime}</div>
          <div class="space-y-6">
            ${(parsedData.steps || []).map((s: Record<string, unknown>) => `
              <div class="bg-[#100d2f] border border-[#231b52] rounded-2xl p-6 flex gap-4">
                <div class="w-12 h-12 rounded-xl bg-cyan-900/30 text-cyan-400 flex items-center justify-center font-bold text-xl shrink-0">${s.stepNumber}</div>
                <div>
                  <h3 class="font-bold text-lg mb-2">${s.title}</h3>
                  <p class="text-sm text-[#a39fcc] mb-4">${s.description}</p>
                  <div class="bg-cyan-900/20 p-4 rounded-xl text-sm"><strong class="text-cyan-500 block mb-1">Ожидаемый результат:</strong> ${s.expectedResult}</div>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    } else if (type === 'trend') {
      contentHtml = `
        <div class="bg-[#07111f] rounded-3xl p-6 border border-[#231b52] text-[#edf4fb]">
          <div class="bg-purple-900/20 p-5 rounded-2xl mb-6 border border-purple-500/20">${parsedData.summary}</div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            ${(parsedData.trends || []).map((t: Record<string, unknown>) => `
              <div class="bg-[#100d2f] border border-[#231b52] rounded-2xl p-5">
                <h3 class="font-bold text-lg mb-2 text-purple-400">${t.topic}</h3>
                <p class="text-sm mb-4 text-[#a39fcc]">${t.description}</p>
                ${t.quote ? `<div class="italic text-xs bg-slate-800 p-3 rounded mb-4">«${t.quote}»</div>` : ''}
                <div class="text-[10px] uppercase text-slate-400">Каналы: ${(Array.isArray(t.channels) ? t.channels.join(', ') : '')}</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    } else if (type === 'evolution') {
      contentHtml = `
        <div class="bg-[#07111f] rounded-3xl p-6 border border-[#231b52] text-[#edf4fb]">
          <div class="flex gap-6 mb-8">
            <div class="text-5xl font-black text-emerald-400">${parsedData.progressScore}/10</div>
            <div class="text-lg">${parsedData.summary}</div>
          </div>

          <h2 class="text-xl font-bold mb-4">Метрики</h2>
          <div class="grid grid-cols-2 gap-4 mb-8">
            ${(parsedData.metricsComparison || []).map((m: Record<string, unknown>) => `
              <div class="bg-[#100d2f] p-4 rounded-xl border border-[#231b52]">
                <div class="text-[#a39fcc] text-sm">${m.metric}</div>
                <div class="font-bold text-lg mt-1">${m.oldValue} &rarr; ${m.newValue}</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    } else if (type === 'audience') {
      contentHtml = `
        <div class="bg-[#07111f] rounded-3xl p-6 border border-[#1b5241] text-[#edf4fb]">
          <h2 class="text-2xl font-bold mb-4 text-emerald-400">Анализ Целевой Аудитории</h2>
          <p class="text-lg mb-8 text-emerald-100">${parsedData.summary}</p>

          <h3 class="text-xl font-bold mb-3 text-emerald-300">Демография</h3>
          <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
            <div class="bg-[#0a1f16] p-4 rounded-xl border border-[#1b5241]">
              <div class="text-[10px] uppercase text-emerald-500 mb-1">Возраст</div>
              <div class="font-medium text-emerald-100">${parsedData.demographics?.age || '-'}</div>
            </div>
            <div class="bg-[#0a1f16] p-4 rounded-xl border border-[#1b5241]">
              <div class="text-[10px] uppercase text-emerald-500 mb-1">Пол</div>
              <div class="font-medium text-emerald-100">${parsedData.demographics?.gender || '-'}</div>
            </div>
            <div class="bg-[#0a1f16] p-4 rounded-xl border border-[#1b5241]">
              <div class="text-[10px] uppercase text-emerald-500 mb-1">Доход</div>
              <div class="font-medium text-emerald-100">${parsedData.demographics?.income || '-'}</div>
            </div>
            <div class="bg-[#0a1f16] p-4 rounded-xl border border-[#1b5241]">
              <div class="text-[10px] uppercase text-emerald-500 mb-1">География</div>
              <div class="font-medium text-emerald-100">${parsedData.demographics?.geo || '-'}</div>
            </div>
          </div>

          <h3 class="text-xl font-bold mb-3 text-sky-300">Поведенческие факторы</h3>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
            <div class="bg-[#0a192f] p-4 rounded-xl border border-[#1b3552]">
              <div class="text-[10px] uppercase text-sky-500 mb-1">Потребление контента</div>
              <div class="text-sm text-sky-100">${parsedData.behavior?.contentConsumption || '-'}</div>
            </div>
            <div class="bg-[#0a192f] p-4 rounded-xl border border-[#1b3552]">
              <div class="text-[10px] uppercase text-sky-500 mb-1">Причина подписки</div>
              <div class="text-sm text-sky-100">${parsedData.behavior?.engagementReason || '-'}</div>
            </div>
          </div>

          <h3 class="text-xl font-bold mb-3 text-purple-300">Психографика</h3>
          <div class="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
            <div class="bg-purple-950/20 p-4 rounded-xl border border-purple-900/30">
              <div class="text-[10px] uppercase text-purple-400 mb-2">Интересы</div>
              <ul class="list-disc pl-4 text-sm text-purple-100">
                ${(parsedData.psychographics?.interests || []).map((i: string) => `<li>${i}</li>`).join('')}
              </ul>
            </div>
            <div class="bg-purple-950/20 p-4 rounded-xl border border-purple-900/30">
              <div class="text-[10px] uppercase text-purple-400 mb-2">Ценности</div>
              <ul class="list-disc pl-4 text-sm text-purple-100">
                ${(parsedData.psychographics?.values || []).map((v: string) => `<li>${v}</li>`).join('')}
              </ul>
            </div>
            <div class="bg-rose-950/10 p-4 rounded-xl border border-rose-900/20">
              <div class="text-[10px] uppercase text-rose-400 mb-2">Боли и страхи</div>
              <ul class="list-disc pl-4 text-sm text-rose-100">
                ${(parsedData.psychographics?.fears || []).map((f: string) => `<li>${f}</li>`).join('')}
              </ul>
            </div>
          </div>
        </div>
      `;
    } else if (type === 'persona') {
      contentHtml = `
        <div class="bg-[#0f0a10] rounded-3xl p-6 border border-[#521b2b] text-[#fbebf0]">
          <h2 class="text-2xl font-bold mb-4 text-rose-400">Психологический портрет</h2>
          ${parsedData.summary ? `<p class="text-lg mb-8 text-rose-100 italic">"${parsedData.summary}"</p>` : ''}

          <h3 class="text-xl font-bold mb-3 text-rose-300">Ядро личности</h3>
          <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
            <div class="bg-[#1f0a12] p-4 rounded-xl border border-[#521b2b]">
              <div class="text-[10px] uppercase text-rose-500 mb-1">Архетип</div>
              <div class="font-medium text-rose-100">${parsedData.corePersonality?.archetype || '-'}</div>
            </div>
            <div class="bg-[#1f0a12] p-4 rounded-xl border border-[#521b2b]">
              <div class="text-[10px] uppercase text-rose-500 mb-1">BDSM Роль</div>
              <div class="font-medium text-rose-300">${parsedData.corePersonality?.bdsmRole || '-'}</div>
            </div>
            <div class="bg-[#1f0a12] p-4 rounded-xl border border-[#521b2b]">
              <div class="text-[10px] uppercase text-rose-500 mb-1">Доминантность</div>
              <div class="font-medium text-rose-100">${parsedData.corePersonality?.dominanceLevel || '-'}</div>
            </div>
            <div class="bg-[#1f0a12] p-4 rounded-xl border border-[#521b2b]">
              <div class="text-[10px] uppercase text-rose-500 mb-1">Темперамент</div>
              <div class="font-medium text-rose-100">${parsedData.corePersonality?.temperament || '-'}</div>
            </div>
          </div>
          ${parsedData.corePersonality?.narcissismLevel ? `
          <div class="bg-[#1f0a12] p-4 rounded-xl border border-[#521b2b] mb-8 flex items-center gap-4">
            <div class="shrink-0 flex items-center justify-center w-12 h-12 rounded-full bg-[#521b2b] text-rose-300 font-black text-xl border border-rose-500">
              ${parsedData.corePersonality.narcissismLevel.score}
            </div>
            <div>
              <div class="text-xs uppercase text-rose-500 font-bold mb-1">Шкала нарциссизма: ${parsedData.corePersonality.narcissismLevel.status}</div>
              <div class="text-sm text-rose-200">${parsedData.corePersonality.narcissismLevel.reasoning || '-'}</div>
            </div>
          </div>
          ` : '<div class="mb-8"></div>'}

          <h3 class="text-xl font-bold mb-3 text-emerald-300">Психологические черты</h3>
          <div class="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
            <div class="bg-emerald-950/20 p-4 rounded-xl border border-emerald-900/30">
              <div class="text-[10px] uppercase text-emerald-400 mb-2">Сильные стороны</div>
              <ul class="list-disc pl-4 text-sm text-emerald-100">
                ${(parsedData.psychologicalTraits?.strengths || []).map((i: string) => `<li>${i}</li>`).join('')}
              </ul>
            </div>
            <div class="bg-rose-950/20 p-4 rounded-xl border border-rose-900/30">
              <div class="text-[10px] uppercase text-rose-400 mb-2">Слабости / Тени</div>
              <ul class="list-disc pl-4 text-sm text-rose-100">
                ${(parsedData.psychologicalTraits?.weaknesses || []).map((v: string) => `<li>${v}</li>`).join('')}
              </ul>
            </div>
            <div class="bg-amber-950/20 p-4 rounded-xl border border-amber-900/30">
              <div class="text-[10px] uppercase text-amber-400 mb-2">Триггеры</div>
              <ul class="list-disc pl-4 text-sm text-amber-100">
                ${(parsedData.psychologicalTraits?.triggers || []).map((f: string) => `<li>${f}</li>`).join('')}
              </ul>
            </div>
          </div>

          ${parsedData.fears ? `
          <h3 class="text-xl font-bold mb-3 text-rose-400">Страхи и компенсации</h3>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
            <div class="bg-[#1f0a12] p-4 rounded-xl border border-[#521b2b]">
              <div class="text-[10px] uppercase text-rose-500 mb-2">Проговариваемые страхи</div>
              <ul class="list-disc pl-4 text-sm text-rose-200">
                ${(parsedData.fears.explicitFears || []).map((f: string) => `<li>${f}</li>`).join('')}
              </ul>
            </div>
            <div class="bg-[#1f0a12] p-4 rounded-xl border border-[#521b2b]">
              <div class="text-[10px] uppercase text-rose-500 mb-2">Скрытые страхи</div>
              <ul class="list-disc pl-4 text-sm text-rose-200">
                ${(parsedData.fears.hiddenFears || []).map((f: string) => `<li>${f}</li>`).join('')}
              </ul>
            </div>
            <div class="col-span-1 md:col-span-2 bg-[#1f0a12] p-4 rounded-xl border border-[#521b2b]">
              <div class="text-[10px] uppercase text-rose-500 mb-1">Коупинг-механизм</div>
              <div class="text-sm text-rose-100">${parsedData.fears.copingMechanism || '-'}</div>
            </div>
          </div>
          ` : ''}

          ${parsedData.moneyAndSuccessAttitude ? `
          <h3 class="text-xl font-bold mb-3 text-amber-400">Деньги и Успех</h3>
          <div class="bg-[#1a110a] p-4 rounded-xl border border-[#52321b] mb-8 space-y-3">
            <div>
              <div class="text-[10px] uppercase text-amber-500 mb-1">Отношение к деньгам</div>
              <div class="text-sm text-amber-100">${parsedData.moneyAndSuccessAttitude.relationToMoney || '-'}</div>
            </div>
            <div class="pt-2 border-t border-amber-900/30">
              <div class="text-[10px] uppercase text-amber-500 mb-1">Маркеры успеха</div>
              <div class="text-sm text-amber-100">${parsedData.moneyAndSuccessAttitude.relationToSuccess || '-'}</div>
            </div>
            <div class="pt-2 border-t border-amber-900/30">
              <div class="text-[10px] uppercase text-amber-500 mb-1">Уровень флекса: ${parsedData.moneyAndSuccessAttitude.flexingLevel}/10</div>
            </div>
          </div>
          ` : ''}

          <h3 class="text-xl font-bold mb-3 text-rose-300">Стиль общения</h3>
          <div class="space-y-4 mb-8">
            <div class="bg-[#1f0a12] p-4 rounded-xl border border-[#521b2b]">
              <div class="text-[10px] uppercase text-rose-500 mb-1">Тон общения</div>
              <div class="text-sm text-rose-100">${parsedData.communicationStyle?.tone || '-'}</div>
            </div>
            <div class="bg-[#1f0a12] p-4 rounded-xl border border-[#521b2b]">
              <div class="text-[10px] uppercase text-rose-500 mb-1">Манипуляции и поощрения</div>
              <div class="text-sm text-rose-100">${parsedData.communicationStyle?.manipulation || '-'}</div>
            </div>
            <div class="bg-[#1f0a12] p-4 rounded-xl border border-[#521b2b]">
              <div class="text-[10px] uppercase text-rose-500 mb-1">Личные границы</div>
              <div class="text-sm text-rose-100">${parsedData.communicationStyle?.boundaries || '-'}</div>
            </div>
          </div>
        </div>
      `;

    } else if (type === 'metrics_explainer') {
      contentHtml = `
        <div class="bg-[#07111f] rounded-3xl p-6 border border-[#523d1b] text-[#edf4fb] space-y-6">
          <div class="p-5 rounded-2xl bg-amber-950/30 border border-amber-500/30 space-y-2">
            <div class="text-xs uppercase font-bold text-amber-400">${parsedData.overallVerdict?.healthBadge || 'Разбор показателей'}</div>
            <h2 class="text-2xl font-bold text-white">${parsedData.overallVerdict?.headline || ''}</h2>
            <p class="text-sm text-amber-100">${parsedData.overallVerdict?.plainExplanation || ''}</p>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="bg-emerald-950/20 border border-emerald-500/30 rounded-2xl p-4">
              <div class="text-xs uppercase font-bold text-emerald-400 mb-2">Что подписчики делают</div>
              <ul class="list-disc pl-4 text-sm text-emerald-100 space-y-1">
                ${(parsedData.audienceBehaviorSummary?.whatTheyDo || []).map((item: string) => `<li>${item}</li>`).join('')}
              </ul>
            </div>
            <div class="bg-rose-950/20 border border-rose-500/30 rounded-2xl p-4">
              <div class="text-xs uppercase font-bold text-rose-400 mb-2">Чего подписчики НЕ делают</div>
              <ul class="list-disc pl-4 text-sm text-rose-100 space-y-1">
                ${(parsedData.audienceBehaviorSummary?.whatTheyAvoid || []).map((item: string) => `<li>${item}</li>`).join('')}
              </ul>
            </div>
          </div>
          <h3 class="text-xl font-bold text-white">Показатели канала простыми словами</h3>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            ${(parsedData.metricsBreakdown || []).map((m: Record<string, unknown>) => `
              <div class="bg-[#0d1c2f] border border-[#1b3552] rounded-2xl p-5 space-y-3">
                <div class="flex items-center justify-between border-b border-[#1b3552] pb-2">
                  <div>
                    <div class="text-xs text-[#91a6bc]">${m.metricName || ''}</div>
                    <div class="text-lg font-bold text-amber-300">${m.metricValue || ''}</div>
                  </div>
                  <span class="text-xs font-semibold text-amber-300">${m.statusLabel || ''}</span>
                </div>
                <p class="text-sm text-[#edf4fb]">${m.whatItMeans || ''}</p>
                <div class="text-xs text-emerald-200"><strong>Делают:</strong> ${m.whatUsersDo || ''}</div>
                <div class="text-xs text-rose-200"><strong>Не делают:</strong> ${m.whatUsersDontDo || ''}</div>
                <div class="text-xs text-amber-200 bg-amber-950/30 p-3 rounded-xl"><strong>Совет SMM-щика:</strong> ${m.smmAdvice || ''}</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    } else if (type === 'content-gap') {
      contentHtml = `
        <div class="bg-[#07111f] rounded-3xl p-6 border border-[#1b4652] text-[#edf4fb] space-y-6">
          <h2 class="text-2xl font-bold text-cyan-400">Упущенные темы (Content Gap)</h2>
          ${parsedData.summary ? `<div class="p-4 rounded-2xl bg-cyan-950/30 border border-cyan-500/20 text-sm text-cyan-100">${parsedData.summary}</div>` : ''}
          <h3 class="text-xl font-bold text-white">1. Упущенные темы конкурентов</h3>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            ${(parsedData.missingTopics || []).map((item: Record<string, unknown>) => `
              <div class="bg-[#0d1c2f] border border-[#1b3552] rounded-2xl p-5 space-y-2">
                <div class="font-bold text-white">${item.topic || ''}</div>
                <div class="text-xs text-cyan-300">${item.engagementPotential || ''}</div>
                <p class="text-sm text-[#91a6bc]">${item.whyItWorked || ''}</p>
                <div class="text-xs text-cyan-200 bg-cyan-950/30 p-3 rounded-xl"><strong>Угол подачи:</strong> ${item.suggestedAngle || ''}</div>
                ${item.quote ? `<div class="italic text-xs text-slate-400">«${item.quote}»</div>` : ''}
                <div class="text-[10px] uppercase text-slate-400">Каналы: ${(Array.isArray(item.competitorChannels) ? item.competitorChannels.join(', ') : '')}</div>
              </div>
            `).join('')}
          </div>
          <h3 class="text-xl font-bold text-white">2. Быстрые победы</h3>
          <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
            ${(parsedData.quickWins || []).map((win: Record<string, unknown>) => `
              <div class="bg-[#0d1c2f] border border-[#1b3552] rounded-2xl p-4 space-y-1">
                <div class="text-xs text-amber-400 uppercase font-bold">${win.format || ''}</div>
                <div class="font-bold text-white">${win.headline || ''}</div>
                <div class="text-xs text-[#91a6bc]">${win.hook || ''}</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    } else if (type === 'post_analysis') {
      const analysis =
        parsedData && typeof parsedData === 'object' && 'analysis' in parsedData && parsedData.analysis && typeof parsedData.analysis === 'object'
          ? (parsedData.analysis as Record<string, unknown>)
          : (parsedData as Record<string, unknown>);
      const breakdowns = Array.isArray(analysis.postBreakdowns) ? (analysis.postBreakdowns as Array<Record<string, unknown>>) : [];
      const takeaways = Array.isArray(analysis.takeaways) ? (analysis.takeaways as Array<Record<string, unknown>>) : [];
      const synth = analysis.comparativeSynthesis && typeof analysis.comparativeSynthesis === 'object'
        ? (analysis.comparativeSynthesis as Record<string, unknown>)
        : null;
      contentHtml = `
        <div class="bg-[#07111f] rounded-3xl p-6 border border-[#1b3552] text-[#edf4fb] space-y-6">
          <div class="p-4 rounded-2xl bg-[#0d1c2f] border border-[#1b3552] space-y-2">
            <div class="text-xs uppercase font-bold text-sky-400">Редакционный вердикт</div>
            <div class="text-base font-bold text-white">${analysis.verdict || ''}</div>
            <p class="text-sm text-[#91a6bc]">${analysis.performanceSummary || ''}</p>
          </div>
          ${synth ? `
            <div class="p-4 rounded-2xl bg-purple-950/20 border border-purple-500/30 space-y-1">
              <div class="text-xs uppercase font-bold text-purple-300">Сравнительный синтез</div>
              <p class="text-sm"><strong>Общий паттерн:</strong> ${synth.sharedPattern || ''}</p>
              <p class="text-sm"><strong>Ключевое отличие лидера:</strong> ${synth.keyDifference || ''}</p>
            </div>
          ` : ''}
          <h3 class="text-xl font-bold text-white">Разбор по постам</h3>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            ${breakdowns.map((item) => `
              <div class="bg-[#0d1c2f] border border-[#1b3552] rounded-2xl p-5 space-y-2">
                <div class="text-xs font-mono text-sky-400">Пост #${item.postId ?? ''}</div>
                <p class="text-sm"><strong>Хук:</strong> ${item.hookMechanism || ''}</p>
                ${item.quote ? `<div class="italic text-xs bg-slate-800/70 p-3 rounded">«${item.quote}»</div>` : ''}
                <p class="text-sm text-[#91a6bc]"><strong>Структура:</strong> ${item.structureFlow || ''}</p>
                ${Array.isArray(item.triggers) && item.triggers.length ? `<div class="text-xs text-emerald-300">Триггеры: ${item.triggers.join(', ')}</div>` : ''}
                ${Array.isArray(item.weaknesses) && item.weaknesses.length ? `<div class="text-xs text-rose-300">Слабые места: ${item.weaknesses.join('; ')}</div>` : ''}
              </div>
            `).join('')}
          </div>
          <h3 class="text-xl font-bold text-white">Идеи для адаптации</h3>
          <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
            ${takeaways.map((item) => `
              <div class="bg-[#0d1c2f] border border-[#1b3552] rounded-2xl p-4 space-y-2">
                <div class="text-xs text-amber-400 uppercase font-bold">${item.format || ''}</div>
                <div class="font-bold text-white">${item.headline || ''}</div>
                <div class="text-xs text-sky-200">${item.hook || ''}</div>
                <div class="text-xs text-[#91a6bc]">${item.outline || ''}</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    } else {
      contentHtml = `
        <div class="bg-[#07111f] rounded-3xl p-6 border border-[#231b52] text-[#edf4fb]">
          <h2 class="text-xl font-bold mb-4">Сравнение каналов</h2>
          <table class="w-full text-left border-collapse mb-8">
            <thead>
              <tr>
                <th class="p-3 border-b border-[#231b52]">Параметр</th>
                <th class="p-3 border-b border-[#231b52] text-accent">Мой канал</th>
                <th class="p-3 border-b border-[#231b52] text-violet-400">Конкурент</th>
              </tr>
            </thead>
            <tbody>
              ${(parsedData.comparisonTable || []).map((c: Record<string, unknown>) => `
                <tr>
                  <td class="p-3 border-b border-[#231b52] text-sm">${c.parameter}</td>
                  <td class="p-3 border-b border-[#231b52] text-sm">${c.myChannel}</td>
                  <td class="p-3 border-b border-[#231b52] text-sm">${c.competitor}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
          <div class="bg-violet-900/20 p-6 rounded-2xl border border-violet-500/20">
            <p class="mb-2">${parsedData.conclusion?.summary || ''}</p>
            <p class="font-bold text-violet-300">Приоритет: ${parsedData.conclusion?.priority || ''}</p>
          </div>
        </div>
      `;
    }

    const dateStr = new Date(createdAt).toLocaleString('ru-RU');

    const htmlDocument = `
<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeReportTitle} - ${safeChannelTitle}</title>
  <style>${REPORT_STYLES}  </style>
</head>
<body>
  <div class="max-w-4xl">
    <div class="header">
      <h1 class="title">${safeReportTitle}</h1>
      <p class="subtitle">Канал: <strong>${safeChannelTitle}</strong> &bull; Дата генерации: ${dateStr}</p>
    </div>

    <!-- Содержимое отчета -->
    ${contentHtml}

    <div style="margin-top: 3rem; text-align: center; font-size: 0.75rem; color: #475569;">
      Сгенерировано в TG Monitor
    </div>
  </div>
</body>
</html>
    `;
  return htmlDocument;
}

export function renderAiReportErrorHtml(kind: 'format' | 'render'): string {
  if (kind === 'format') {
    return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Ошибка парсинга</title></head><body><h1>Ошибка формата</h1><p>Не удалось разобрать данные этого отчета.</p></body></html>';
  }
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Ошибка экспорта</title></head><body><h1>Ошибка генерации отчета</h1><p>К сожалению, этот отчет имеет устаревший или поврежденный формат данных, который не удалось экспортировать.</p></body></html>';
}
