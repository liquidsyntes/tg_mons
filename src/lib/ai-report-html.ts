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
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    /* Базовые стили для красоты, если Tailwind загрузится с задержкой или оффлайн */
    body { background-color: #07111f; color: #edf4fb; font-family: system-ui, -apple-system, sans-serif; padding: 2rem; }
    .max-w-4xl { max-width: 56rem; margin: 0 auto; }
    .header { margin-bottom: 2rem; border-bottom: 1px solid #1b3552; padding-bottom: 1rem; }
    .title { font-size: 1.5rem; font-weight: bold; margin: 0 0 0.5rem 0; }
    .subtitle { color: #91a6bc; font-size: 0.875rem; margin: 0; }
  </style>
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
