import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { escapeHtml, renderAiReportErrorHtml, renderAiReportHtml } from '../ai-report-html';

function render(type: string, data: unknown, channelTitle = 'Канал') {
  return renderAiReportHtml({
    type,
    content: JSON.stringify(data),
    channelTitle,
    reportTitle: 'Отчёт',
    createdAt: new Date('2026-10-18T12:00:00.000Z'),
  });
}

function expectStandaloneHtml(html: string) {
  const css = html.match(/<head>[\s\S]*?<style>([\s\S]+?)<\/style>[\s\S]*?<\/head>/i)?.[1] ?? '';
  expect(css.trim()).not.toBe('');
  expect(html).not.toMatch(/<script\b|<link\b|cdn\.tailwindcss\.com/i);
  expect(css).not.toMatch(/@import\b|url\(/i);

  const styledClasses = new Set<string>();
  postcss.parse(css).walkRules((rule) => {
    for (const selector of rule.selectors) {
      const className = selector.match(/^\.([^\s]+)/)?.[1];
      if (className) styledClasses.add(className.replace(/\\(.)/g, '$1'));
    }
  });
  const unstyledClasses = [...html.matchAll(/\bclass="([^"]+)"/g)]
    .flatMap(([, classes]) => classes.split(/\s+/))
    .filter((className) => !styledClasses.has(className));
  expect([...new Set(unstyledClasses)]).toEqual([]);
}

describe('AI report HTML export', () => {
  it('escapes all HTML special characters', () => {
    expect(escapeHtml('&<>"\'')).toBe('&amp;&lt;&gt;&quot;&#39;');
  });

  it('escapes the channel name and nested summary content without escaping the template', () => {
    const html = render('summary', {
      stats: [{ value: '<img src=x onerror=alert(1)>', label: 'A & B' }],
      themes: { bars: [{ label: '<svg onload=alert(1)>', percent: 25 }], quote: '<script>alert(1)</script>' },
      tone: [{ kicker: '<b>Стиль</b>', title: 'Заголовок', text: '<i>Текст</i>' }],
      conclusion: { main: 'Итог', priority: 'Действие' },
    }, '<img src=x onerror=alert(2)>');

    expect(html).toContain('&lt;img src=x onerror=alert(2)&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('A &amp; B');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('<div class="bg-[#0d1c2f]');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<svg');
    expect(html).not.toContain('<script>alert(1)</script>');
    expectStandaloneHtml(html);
  });

  it.each([
    ['action_plan', { title: '<b>План</b>', steps: [{ title: 'Шаг', description: '<i>Описание</i>' }] }, '&lt;b&gt;План&lt;/b&gt;'],
    ['trend', { summary: 'Тренд', trends: [{ topic: 'Тема', quote: 'Цитата', channels: ['<img src=x>'] }] }, '&lt;img src=x&gt;'],
    ['evolution', { summary: 'Рост', metricsComparison: [{ metric: '<svg>', oldValue: 1, newValue: 2 }] }, '&lt;svg&gt;'],
    ['audience', { summary: 'Аудитория', psychographics: { interests: ['<b>Интерес</b>'] } }, '&lt;b&gt;Интерес&lt;/b&gt;'],
    ['persona', {
      summary: '<script>bad()</script>',
      corePersonality: { narcissismLevel: { score: 4, status: 'Умеренный' } },
      psychologicalTraits: { strengths: ['Сила'] },
      fears: { hiddenFears: ['Одиночество'] },
      moneyAndSuccessAttitude: { flexingLevel: 2 },
    }, '&lt;script&gt;bad()&lt;/script&gt;'],
    ['metrics_explainer', {
      overallVerdict: { headline: '<img src=x>' },
      metricsBreakdown: [{ metricName: 'Просмотры' }],
    }, '&lt;img src=x&gt;'],
    ['content-gap', {
      summary: 'Темы',
      missingTopics: [{ topic: 'Тема', quote: 'Цитата', competitorChannels: ['<b>Канал</b>'] }],
      quickWins: [{ headline: 'Идея' }],
    }, '&lt;b&gt;Канал&lt;/b&gt;'],
    ['post_analysis', {
      analysis: {
        verdict: '<script>x()</script>',
        performanceSummary: 'OK',
        postBreakdowns: [{
          postId: 1,
          hookMechanism: '<b>Хук</b>',
          quote: 'Цитата',
          structureFlow: 'Поток',
          triggers: ['<i>Т</i>'],
          weaknesses: ['Общий заголовок'],
        }],
        comparativeSynthesis: { sharedPattern: 'Пример' },
        takeaways: [{ referencePostId: 1, headline: '<u>Идея</u>', format: 'Пост', hook: 'Старт', outline: 'План' }],
      },
      meta: { postIds: [1], channelIds: [1], channelTitles: ['Канал'], generatedAt: '2026-11-20T10:00:00Z', myChannelTitle: null },
    }, '&lt;b&gt;Хук&lt;/b&gt;'],
    ['compare', { comparisonTable: [{ parameter: '<i>Параметр</i>', myChannel: 'Да' }] }, '&lt;i&gt;Параметр&lt;/i&gt;'],
  ] as const)('renders %s offline with escaped content', (type, data, expected) => {
    const html = render(type, data);
    expect(html).toContain(expected);
    expect(html).toContain('Сгенерировано в TG Monitor');
    expectStandaloneHtml(html);
  });

  it('keeps the existing comparison fallback for super reports', () => {
    expect(render('super_report', { comparisonTable: [{ parameter: 'Формат', myChannel: 'A' }] }))
      .toContain('Сравнение каналов');
  });

  it('keeps separate format and render error documents', () => {
    expect(renderAiReportErrorHtml('format')).toContain('Ошибка формата');
    expect(renderAiReportErrorHtml('render')).toContain('Ошибка генерации отчета');
    expect(() => renderAiReportHtml({
      type: 'summary', content: '{', channelTitle: 'Канал', reportTitle: 'Отчёт', createdAt: new Date(),
    })).toThrow(SyntaxError);
  });
});
