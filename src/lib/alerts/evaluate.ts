import type { UserAccessStatus } from '@prisma/client';
import { prisma } from '../prisma';
import { normalizeTelegramChatId } from '../digest';
import { calculateViralBaseline } from '../metrics/viral';
import type { ChannelMetrics } from '../types';
import { ALERT_COOLDOWN_MS, VIRAL_BASELINE_WINDOW_MS, type AlertPostRow, type AlertSender } from './types';
import { normalizeKeywordQuery } from './rules';
import { sendKeywordAlerts, sendViralAlerts, sendNumericAlert } from './delivery';

function resolveRuleTargetChatId(
  rule: {
    userId: number | null;
    user?: { telegramChatId: string | null; accessStatus: UserAccessStatus } | null;
  },
  globalChatId: string | null,
): string | null {
  if (rule.userId !== null) {
    if (rule.user?.accessStatus !== 'ACTIVE') return null;
    return normalizeTelegramChatId(rule.user.telegramChatId);
  }
  return globalChatId;
}

/** Claims each matching rule for this channel before sending, then releases it if delivery fails. */
export async function checkChannelAlertRules(
  channelId: number,
  loadMetrics: () => Promise<ChannelMetrics | null>,
  send: AlertSender,
  now: Date = new Date(),
): Promise<number> {
  const rules = await prisma.alertRule.findMany({
    where: { enabled: true, OR: [{ channelId: null }, { channelId }] },
    include: { user: { select: { telegramChatId: true, accessStatus: true } } },
    orderBy: { id: 'asc' },
  });
  if (rules.length === 0) return 0;

  const globalChatId = process.env.TELEGRAM_CHAT_ID?.trim() || null;
  const routableRules = rules.flatMap(rule => {
    const targetChatId = resolveRuleTargetChatId(rule, globalChatId);
    return targetChatId ? [{ rule, targetChatId }] : [];
  });
  if (routableRules.length === 0) return 0;

  const hasNicheScopedRules = routableRules.some(({ rule }) => rule.userId !== null && rule.nicheId != null);
  const ownerIds = [...new Set(routableRules.flatMap(({ rule }) =>
    (rule.channelId === null || rule.metric === 'keyword' || rule.metric === 'viralPostMultiplier' || rule.nicheId != null) && rule.userId !== null
      ? [rule.userId]
      : []
  ))];
  const subscriptions = ownerIds.length
    ? await prisma.userChannel.findMany({
      where: { channelId, isActive: true, userId: { in: ownerIds } },
      select: hasNicheScopedRules ? { userId: true, nicheId: true } : { userId: true },
    })
    : [];
  const activeOwners = new Set(subscriptions.map(subscription => subscription.userId));
  const activeOwnerNiches = new Set(
    subscriptions.flatMap(subscription =>
      'nicheId' in subscription && typeof subscription.nicheId === 'number'
        ? [`${subscription.userId}:${subscription.nicheId}`]
        : [],
    ),
  );
  const eligibleRules = routableRules.filter(({ rule }) => {
    if (rule.channelId !== null && rule.channelId !== channelId) return false;
    if (rule.userId !== null && rule.nicheId != null) {
      return activeOwnerNiches.has(`${rule.userId}:${rule.nicheId}`);
    }
    if ((rule.channelId === null || rule.metric === 'keyword' || rule.metric === 'viralPostMultiplier') && rule.userId !== null) {
      return activeOwners.has(rule.userId);
    }
    return true;
  });
  if (eligibleRules.length === 0) return 0;
  const metrics = await loadMetrics();
  if (!metrics || metrics.id !== channelId || !metrics.isActive) return 0;

  const hasKeywordRules = eligibleRules.some(
    ({ rule }) => rule.metric === 'keyword' && normalizeKeywordQuery(rule.keywordQuery) !== null,
  );
  const hasViralRules = eligibleRules.some(
    ({ rule }) => rule.metric === 'viralPostMultiplier' && rule.operator === 'gt' &&
      Number.isFinite(rule.threshold) && rule.threshold > 0,
  );
  const recentWindowStart = new Date(now.getTime() - ALERT_COOLDOWN_MS);

  const loadedPosts: AlertPostRow[] = hasViralRules
    ? await prisma.post.findMany({
      where: {
        channelId,
        publishedAt: { gte: new Date(now.getTime() - VIRAL_BASELINE_WINDOW_MS) },
      },
      orderBy: [{ publishedAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        messageId: true,
        text: true,
        views: true,
        forwards: true,
        reactions: true,
        comments: true,
        publishedAt: true,
      },
    })
    : hasKeywordRules
      ? await prisma.post.findMany({
        where: {
          channelId,
          publishedAt: { gte: recentWindowStart },
          text: { not: null },
        },
        orderBy: [{ publishedAt: 'asc' }, { id: 'asc' }],
        select: { id: true, messageId: true, text: true, publishedAt: true },
      })
      : [];

  const viralBaseline = hasViralRules ? calculateViralBaseline(loadedPosts) : null;
  const recentPosts = hasViralRules
    ? loadedPosts.filter(post => post.publishedAt >= recentWindowStart)
    : loadedPosts;

  let sent = 0;
  for (const { rule, targetChatId } of eligibleRules) {
    if (rule.metric === 'keyword') {
      sent += await sendKeywordAlerts(rule, metrics, recentPosts, send, now, targetChatId);
    } else if (rule.metric === 'viralPostMultiplier') {
      if (viralBaseline) sent += await sendViralAlerts(rule, metrics, recentPosts, viralBaseline.medianViews, send, now, targetChatId);
    } else {
      sent += await sendNumericAlert(rule, metrics, send, now, targetChatId);
    }
  }
  return sent;
}
