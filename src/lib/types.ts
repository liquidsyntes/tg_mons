import type { FraudSignal } from './fraudDetector';
import type { EPResult } from './ep';
import type { ScoreBreakdown } from './scoring';
import type { PublicationResult } from './publication-results';

export type ChannelType = 'channel' | 'group';
export type ChannelStatus = 'success' | 'error' | 'stale';
export type ChannelSilenceStatus = 'активен' | 'замедлился' | 'молчит';

export interface ChannelMetrics {
  id: number;
  username: string | null;
  tgId: string | null;
  title: string;
  type: ChannelType;
  isMine: boolean;
  isFavorite: boolean;
  isActive: boolean;
  consecutiveErrors: number;
  lastMessageId: string | null;
  lastError: string | null;
  lastCollectedAt: string | null;
  createdAt: string;

  // Calculated metrics
  currentMembers: number | null;
  delta24h: { abs: number | null; percent: number | null; coverageDays?: number | null };
  delta7d: { abs: number | null; percent: number | null; coverageDays?: number | null };
  delta30d: { abs: number | null; percent: number | null; coverageDays?: number | null };
  posts24h: number;
  posts7d: number;
  posts30d: number;
  avgPostsPerDay: number;
  avgViews24h: number | null;
  vr24h: number | null;
  avgViews7d: number | null;
  vr7d: number | null;
  avgViews30d: number | null;
  vr30d: number | null;
  lastPostViews: number | null;
  trueErr7d: number | null;
  er24h: number | null;
  er7d: number | null;
  er30d?: number | null;
  err24h: number | null; // null if all engagements (reactions+comments+forwards) are 0 (likely hidden)
  err7d: number | null;
  err30d?: number | null;
  cr7d: number | null;
  adShare7d?: { percent: number; level: 'none' | 'low' | 'medium' | 'high' };
  adShare30d?: { percent: number; level: 'none' | 'low' | 'medium' | 'high' };
  status: ChannelStatus;
  sparkline7d?: number[]; // Added for 7d trend mini-chart
  contentScore?: number;
  contentGrade?: string;
  niche?: string;
  tags?: string[];
  ep?: number;
  epBreakdown?: EPResult['breakdown'];
  citationIndex?: number | null;
  fraudCoverage?: import('./fraud/types').FraudCoverage;
  fraudScore?: number | null;
  fraudSignals?: FraudSignal[];
  activityStatus?: ChannelSilenceStatus;
  lastPostAt?: string | null;


  // Comparison with "My Channel"
  comparison?: {
    audienceSharePercent: number | null; // e.g. 62%
    growthRateDiff7d: number | null;     // e.g. +2.4%
    activityDiff7d: number | null;       // e.g. +7 posts
  };
}

export interface OverviewStats {
  myChannel: ChannelMetrics | null;
  channels: ChannelMetrics[];
  totalChannels: number;
  activeChannels: number;
  lastGlobalUpdate: string | null;
}

export type NicheBenchmarkMetricKey = 'er7d' | 'err7d' | 'vr7d' | 'posts7d' | 'adShare30d' | 'delta7dPct';

export interface NicheBenchmarkMetric {
  value: number | null;
  p25: number | null;
  median: number | null;
  p75: number | null;
  rank: number | null;
  sampleSize: number;
  lowerIsBetter: boolean;
}

export type NicheBenchmarkResult =
  | { status: 'insufficient_cohort'; niche: string; cohortSize: number }
  | { status: 'ready'; niche: string; cohortSize: number; metrics: Record<NicheBenchmarkMetricKey, NicheBenchmarkMetric> };

export interface DigestChannel {
  title: string;
  currentMembers: number | null;
  delta24h: number | null;
  er7d: number | null;
  err7d: number | null;
  posts24h: number;
}

export interface DailyDigestSummary {
  activeChannels: number;
  totalAudience: number;
  channelsWithoutAudience: number;
  myChannel: DigestChannel | null;
  topGainers: DigestChannel[];
  topLosers: DigestChannel[];
  recentFraudSignals: number;
  problemChannels: number;
}

export type OpsSyncStatus = 'RUNNING' | 'COMPLETED' | 'PARTIAL' | 'FAILED';

export interface OpsSyncJob {
  id: number;
  startedAt: string;
  endedAt: string | null;
  status: OpsSyncStatus;
  channelsTotal: number;
  channelsSucceeded: number;
  channelsFailed: number;
  postsAdded: number;
  durationMs: number | null;
  errorSummary: string | null;
}

export interface OpsProblemChannel {
  id: number;
  title: string;
  username: string | null;
  isActive: boolean;
  consecutiveErrors: number;
  lastError: string | null;
  lastCollectedAt: string | null;
}

export interface PublicationCollectionRunSummary {
  id:string;startedAt:string;updatedAt:string;endedAt:string|null;status:string;
  candidates:number;processed:number;saved:number;errors:number;limited:number;deleted:number;noResponse:number;invalidViews:number;
}
export interface OpsStatusResponse {
  publicationRuns?:PublicationCollectionRunSummary[];
  latestJob: OpsSyncJob | null;
  jobs: OpsSyncJob[];
  summary: {
    lastSuccessfulAt: string | null;
    successRate7dPercent: number | null;
    activeChannels: number;
    disabledWithErrors: number;
  };
  problemChannels: OpsProblemChannel[];
}

export type ViralReason = 'views' | 'forwards' | 'err';

export interface ReactionBreakdownItem {
  emoji: string;
  count: number;
}

export interface PopularReaction extends ReactionBreakdownItem {
  sharePercent: number;
}

export interface ChannelReactionSummary {
  totalReactions: number;
  coveredPosts: number;
  top: PopularReaction[];
}

export interface ViralClassification {
  isViral: boolean;
  viralReasons: ViralReason[];
  viralPrimaryReason: ViralReason | null;
  viralMultiplier: number | null;
}

export interface SearchPost extends ViralClassification {
  id: number;
  messageId: string;
  publishedAt: string;
  text: string | null;
  isAd: boolean;
  views: number | null;
  reactions: number | null;
  reactionBreakdown: ReactionBreakdownItem[] | null;
  comments: number | null;
  forwards: number | null;
  er: number | null;
  err: number | null;
  hasImage: boolean;
  mentions: string[];
  isSaved?: boolean;
  savedNote?: string | null;
  savedAt?: string | null;
  savedStatus?: ContentPlanStatus;
  savedPlannedFor?: string | null;
  savedDraftText?: string | null;
  publicationResult?: import('./publication-results').PublicationResult;
  deletedAt?: string | null;
  deletedAfterHours?: number | null;
  retentionFormat?: AdRetentionFormat;
  lastCapturedViews?: number | null;
  channel: { id: number; title: string; username: string | null; niche: string };
}

export type AdCreativeSortBy = 'placementsCount' | 'totalViews' | 'avgErr';

export interface AdCreativePostItem {
  id: number;
  messageId?: string;
  channel: {
    id: number;
    title: string;
    username: string | null;
    niche: string | null;
  };
  publishedAt: string;
  text: string | null;
  isAd?: boolean;
  views: number | null;
  er: number | null;
  err: number | null;
  reactions: number | null;
  reactionBreakdown?: ReactionBreakdownItem[] | null;
  comments: number | null;
  forwards: number | null;
  hasImage?: boolean;
  isViral?: boolean;
  viralReasons?: ViralReason[];
  viralPrimaryReason?: ViralReason | null;
  viralMultiplier?: number | null;
  isSaved?: boolean;
  savedNote?: string | null;
  savedAt?: string | null;
  savedStatus?: ContentPlanStatus;
  savedPlannedFor?: string | null;
  savedDraftText?: string | null;
  publicationResult?: import('./publication-results').PublicationResult;
  deletedAt?: string | null;
  deletedAfterHours?: number | null;
  retentionFormat?: AdRetentionFormat;
  lastCapturedViews?: number | null;
  mentions: string[];
}

export interface AdCreativeCluster {
  clusterId: string;
  sampleText: string;
  normalizedPreview: string;
  advertisers: string[];
  placementsCount: number;
  uniqueChannelsCount: number;
  totalViews: number;
  avgViews: number;
  avgEr: number;
  avgErr: number;
  maxErr: number;
  firstSeenAt: string;
  lastSeenAt: string;
  bestPlacement: AdCreativePostItem | null;
  posts: AdCreativePostItem[];
}

export interface GlobalPostSearchResponse {
  posts: SearchPost[];
  total: number;
  niches: string[];
  tags?: string[];
  channels: Array<{ id: number; title: string; username: string | null; niche: string; tags?: string[] }>;
  creativeClusters?: AdCreativeCluster[];
}

export interface AdvertiserDonorChannel {
  id: number;
  title: string;
  username: string | null;
  placementsCount: number;
}

export interface TopAdvertiser {
  username: string;
  placementsCount: number;
  channelsCount: number;
  donorChannels: AdvertiserDonorChannel[];
  totalViews: number | null;
  avgViews: number | null;
  estimatedSpendUah: number | null;
  firstSeenAt: string;
  lastSeenAt: string;
  isTrackedChannel: boolean;
  channelId: number | null;
}

export interface TopAdvertisersResponse {
  days: 7 | 30;
  niche: string | null;
  advertisers: TopAdvertiser[];
}

export type AdPriceSource = 'custom_price' | 'custom_cpm' | 'niche_estimate';

export type AdRetentionFormat = 'early_delete' | '24h' | '48h' | 'retained' | 'active';

export interface AdRetentionBucketStat {
  format: AdRetentionFormat;
  label: string;
  count: number;
  sharePercent: number;
}

export interface AdRetentionSummary {
  totalAds: number;
  evaluatedAds: number;
  activeAds: number;
  earlyDeleteCount: number;
  format24hCount: number;
  format48hCount: number;
  retainedCount: number;
  earlyDeletePercent: number;
  format24hPercent: number;
  format48hPercent: number;
  retainedPercent: number;
  hasEarlyDeletions: boolean;
  buckets: AdRetentionBucketStat[];
}

export interface AdPriceResult {
  estimatedPricePerPost: number | null;
  cpm: number;
  confidence: 'high' | 'low';
  averageAdReach: number | null;
  averageReachCurve: Array<{ hoursAfterPost: number; views: number }>;
  priceSource: AdPriceSource;
  customAdPriceUah: number | null;
  customCpmUah: number | null;
  retentionSummary?: AdRetentionSummary;
}

export type AdPlacementFormat = '1/24' | '2/48' | '3/72' | 'native' | 'eternal';
export type AdPlacementStatus = 'planned' | 'published' | 'completed' | 'cancelled';

export interface AdPlacementDeal {
  id: number;
  targetChannelId: number;
  donorChannelId: number;
  targetChannel?: { id: number; title: string; username: string | null };
  donorChannel?: { id: number; title: string; username: string | null };
  postId: number | null;
  priceAmount: number;
  currency: string;
  format: AdPlacementFormat;
  status: AdPlacementStatus;
  scheduledAt: string | null;
  inviteLink: string | null;
  actualJoins: number | null;
  notes: string | null;
  effectiveGain: number | null;
  factualCpm: number | null;
  factualCpf: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdCampaignSummary {
  dealsCount: number;
  activeDealsCount: number;
  totalSpent: number;
  currency: string;
  totalGainedSubscribers: number;
  avgCpf: number | null;
  avgCpm: number | null;
  bestDonor: {
    channelId: number;
    title: string;
    username: string | null;
    cpf: number;
    gainedSubscribers: number;
    spent: number;
  } | null;
}

export interface AdAttributionPlacement {
  postId: number;
  messageId: string;
  publishedAt: string;
  sourceChannel: { id: number; title: string; username: string | null };
  targetChannel: { id: number; title: string; username: string | null };
  isAd: boolean;
  views: number | null;
  deltaSubscribers24h: number | null;
  deltaSubscribers48h: number | null;
  estimatedPricePerPost: number | null;
  priceSource: AdPriceSource | null;
  estimatedCpf: number | null;
  conversionPercent: number | null;
  overlappingCampaigns: boolean;
  deal?: AdPlacementDeal | null;
  deletedAt?: string | null;
  deletedAfterHours?: number | null;
  retentionFormat?: AdRetentionFormat;
  lastCapturedViews?: number | null;
}

export interface ChannelAdAttribution {
  periodDays: number;
  inbound: AdAttributionPlacement[];
  outbound: AdAttributionPlacement[];
  manualPlacements?: AdPlacementDeal[];
  summary?: AdCampaignSummary;
  accessibleChannels?: Array<{ id: number; title: string; username: string | null }>;
}

export interface CitationNetworkNode {
  id: string;
  channelId: number | null;
  username: string | null;
  title: string;
  subscribers: number | null;
  niche: string | null;
  isTracked: boolean;
  inboundCount: number;
  outboundCount: number;
  isMutualWithFocal: boolean;
}

export interface CitationNetworkEdge {
  source: string;
  target: string;
  count: number;
  forwardsCount: number;
  mentionsCount: number;
  isBidirectional: boolean;
}

export interface DiscoveredHub {
  username: string;
  citingChannels: number;
  mentionsCount: number;
}

export interface CitationNetworkData {
  focalChannelId: number | null;
  days: number;
  nodes: CitationNetworkNode[];
  edges: CitationNetworkEdge[];
  discoveredHubs: DiscoveredHub[];
  propagation?: PropagationData;
}

export type OriginRole = 'origin' | 'distributor' | 'balanced' | 'isolated';

export interface PropagationChannel {
  id: number;
  title: string;
  username: string | null;
  tgId?: string | null;
}

export interface PropagationChain {
  source: PropagationChannel;
  target: PropagationChannel;
  type: 'forward' | 'mention';
  citingMessageId: string;
  publishedAt: string;
  originPostId: number | null;
  delayMinutes: number | null;
}

export interface TopCitedPost {
  id: number;
  messageId: string;
  publishedAt: string;
  textSnippet: string | null;
  citationsCount: number;
  citingChannels: Array<PropagationChannel & { citationsCount: number; averageDelayMinutes: number | null }>;
  averageDelayMinutes: number | null;
}

export interface PropagationData {
  periodDays: 30;
  focalTgId: string | null;
  role: OriginRole;
  originRatio: number | null;
  incomingCount: number;
  outgoingCount: number;
  averageIncomingDelayMinutes: number | null;
  topCitedPosts: TopCitedPost[];
  recentChains: PropagationChain[];
}

export interface TimeSeriesPoint {
  timestamp: string; // ISO String
  dateFormatted: string; // e.g. "12 мая" or "14:00"
  membersCount?: number | null;
  myChannelMembersCount?: number | null;
  postsCount?: number;
}

export type ContentType = 'text' | 'photo' | 'video' | 'poll' | 'link';

export interface ContentTypePerformanceItem {
  type: ContentType;
  label: string;
  er: number | null;
  avgEr: number | null;
  avgErr: number | null;
  postsCount: number;
  sharePercent: number;
  avgViews: number | null;
  medianViews: number | null;
  avgForwards: number;
  avgComments: number;
}

export interface ContentFormatLeaders {
  byErr: ContentType | null;
  byViews: ContentType | null;
}

export type PostLengthBucket = 'media_only' | 'short' | 'medium' | 'long';

export interface PostLengthPerformanceItem {
  bucket: PostLengthBucket;
  label: string;
  postsCount: number;
  sharePercent: number;
  avgLength: number;
  avgViews: number | null;
  medianViews: number | null;
  avgEr: number | null;
  avgErr: number | null;
  avgForwards: number;
  avgComments: number;
}

export interface PostLengthLeaders {
  byErr: PostLengthBucket | null;
  byViews: PostLengthBucket | null;
}

export type PostStructureSignal = 'question_hook' | 'numbers_hook' | 'structured_body';

export interface PostStructureSignalItem {
  signal: PostStructureSignal;
  label: string;
  postsCount: number;
  sharePercent: number;
  avgViews: number | null;
  avgEr: number | null;
  avgErr: number | null;
  avgForwards: number;
}

export interface PostLengthAnalytics {
  totalPosts: number;
  textPostsCount: number;
  avgTextLength: number | null;
  items: PostLengthPerformanceItem[];
  leaders: PostLengthLeaders;
  signals: PostStructureSignalItem[];
}

export type SubscriberTimelineEventType =
  | 'viral_post'
  | 'donor_mention'
  | 'fraud_signal';

export interface SubscriberTimelineEvent {
  id: string;
  type: SubscriberTimelineEventType;
  timestamp: string;
  title: string;
  subtitle: string | null;
  postId?: number;
  messageId?: string;
  sourceChannelId?: number;
  sourceChannelTitle?: string;
  sourceChannelUsername?: string | null;
  views?: number | null;
  viralMultiplier?: number | null;
  isAd?: boolean;
  signalType?: string;
}

export interface ChannelDetailStats {
  channel: ChannelMetrics;
  nicheBenchmark?: NicheBenchmarkResult;
  myChannel: ChannelMetrics | null;
  period: '24h' | '7d' | '30d';
  scoreBreakdown?: ScoreBreakdown;
  membersHistory: {
    collectedAt: string;
    membersCount: number;
    myMembersCount?: number | null;
  }[];
  postsDistribution: {
    date: string;
    postsCount: number;
    viewsAvg?: number | null;
  }[];
  vrHistory?: {
    date: string;
    vr: number;
    avgViews: number;
    membersCount: number;
  }[];
  heatmapData: {
    day: number; // 0 (Sunday) to 6 (Saturday)
    hour: number; // 0 to 23
    count: number;
  }[];
  myHeatmapData?: {
    day: number;
    hour: number;
    count: number;
  }[];
  recentPosts?: Array<{
    id: number;
    messageId: string;
    publishedAt: string;
    views: number | null;
    reactions: number | null;
    reactionBreakdown: ReactionBreakdownItem[] | null;
    comments: number | null;
    forwards: number | null;
    text: string | null;
    isAd?: boolean;
    isSaved?: boolean;
    savedNote?: string | null;
    savedAt?: string | null;
    deletedAt?: string | null;
    deletedAfterHours?: number | null;
    retentionFormat?: AdRetentionFormat;
    lastCapturedViews?: number | null;
  } & ViralClassification>;
  popularReactions?: ChannelReactionSummary;
  contentTypePerformance?: ContentTypePerformanceItem[];
  contentFormatLeaders?: ContentFormatLeaders;
  postLengthAnalytics?: PostLengthAnalytics;
  timelineEvents?: SubscriberTimelineEvent[];
  adPrice?: AdPriceResult | null;
  demographics?: ChannelDemographicsSummary | null;
  silencePeriods?: {
    startDate: string;
    endDate: string;
    durationDays: number;
  }[];
}

export interface ChannelDemographicsSummary {
  capturedAt: string;
  languages: LanguageBreakdownItem[];
  notificationsEnabledPercent: number | null;
}

export interface BestTimeRecommendation {
  evidence?: import('./data-evidence').DataEvidence;
  isFallback?: boolean;
  timeZone?: string;
  bestDay: number;
  bestHour: number;
  score: number;
  avgViews: number;
  avgVr: number;
  postCount: number;
  heatmap: {
    day: number;
    hour: number;
    postCount: number;
    avgViews: number;
    avgVr: number;
    score: number;
  }[];
}

export interface LanguageBreakdownItem {
  code: string;   // "ru", "en", "de"
  name: string;   // "Russian", "English", "German"
  percent: number; // 45.2
}

export type ContentPlanStatus = 'idea' | 'in_progress' | 'ready' | 'published';

export interface SuggestedPublishSlot {
  evidence?: import('./data-evidence').DataEvidence;
  isFallback?: boolean;
  dateTime: string;
  dateKey: string;
  dayOfWeek: number;
  hour: number;
  label: string;
  score: number;
  avgViews: number;
}

export interface ContentPlanFormatGuidance {
  evidence?: import('./data-evidence').DataEvidence;
  isFallback?: boolean;
  channelId: number;
  channelTitle: string;
  bestLengthBucket: PostLengthBucket | null;
  bestLengthLabel: string | null;
  recommendedRangeLabel: string;
  bestStructureSignal: PostStructureSignal | null;
  bestStructureLabel: string | null;
  withMediaRecommended: boolean;
  withLinksRecommended?: boolean;
  summaryText: string;
}

export interface ContentPlanRecommendations {
  slots: SuggestedPublishSlot[];
  formatGuidance: ContentPlanFormatGuidance | null;
}

export interface SavedPostItem {
  publicationLinkedAt?: string | null;
  publishedPostId?: number | null;
  publicationResult?: import('./publication-results').PublicationResult;
  id: number;
  postId: number;
  note: string | null;
  status: ContentPlanStatus;
  plannedFor: string | null;
  draftText: string | null;
  createdAt: string;
  updatedAt: string;
}

export type CompareKpiMetricKey =
  | 'subscribers'
  | 'growth7d'
  | 'growth30d'
  | 'avgViews30d'
  | 'er30d'
  | 'err30d'
  | 'postsPerDay'
  | 'adSharePercent'
  | 'trustScore';

export interface CompareMentionRecord {
  sourceChannelId: number;
  targetUsername: string | null;
  targetChannelId?: number | null;
  targetTgId?: string | null;
  type: string;
  isAd?: boolean;
}

export interface CompareParticipantChannel extends ChannelMetrics {
  isBenchmark?: boolean;
  benchmarkTag?: string | null;
  cohortSize?: number | null;
}

export interface CompareParticipantStats {
  channel: CompareParticipantChannel;
  membersHistory: ReadonlyArray<{
    collectedAt: string;
    membersCount: number;
    myMembersCount?: number | null;
  }>;
  postsDistribution: ReadonlyArray<{
    date: string;
    postsCount: number;
    viewsAvg?: number | null;
  }>;
  mentions?: ReadonlyArray<CompareMentionRecord>;
  isBenchmark?: boolean;
  benchmarkTag?: string | null;
  cohortSize?: number | null;
}

export interface MultiSubscriberPoint {
  timestamp: string;
  time: string;
  fullTime: string;
  membersByChannel: Record<number, number | null>;
  growthPctByChannel: Record<number, number | null>;
}

export interface MultiPostsPoint {
  rawDate: string;
  date: string;
  postsByChannel: Record<number, number>;
  viewsByChannel: Record<number, number>;
}

export interface CompareKpiRow {
  key: CompareKpiMetricKey;
  label: string;
  unit: 'count' | 'percent' | 'rate' | 'score';
  neutral?: boolean;
  values: Record<number, number | null>;
  leaderChannelId: number | null;
}

export interface SharedAdvertiserItem {
  username: string;
  channelsCount: number;
  totalPlacements: number;
  channelIds: number[];
  placementsByChannel: Record<number, number>;
}

export interface CitationMatrixRow {
  sourceChannelId: number;
  sourceTitle: string;
  countsByTargetId: Record<number, number>;
  totalOutbound: number;
}

export interface MultiChannelComparisonResult {
  coverageWarnings?: string[];
  subscriberSeries: MultiSubscriberPoint[];
  postsSeries: MultiPostsPoint[];
  kpiRows: CompareKpiRow[];
  sharedAdvertisers: SharedAdvertiserItem[];
  citationMatrix: CitationMatrixRow[];
}

export interface TagBenchmarkStat {
  median: number | null;
  average: number | null;
  sampleSize: number;
}

export interface TagBenchmarkProfileResult {
  tag: string;
  cohortSize: number;
  participant: CompareParticipantStats;
  metrics: Record<CompareKpiMetricKey, TagBenchmarkStat>;
}

export type NewsjackingWindowHours = 24 | 48 | 72;

export interface NewsReactionItem {
  postId: number;
  messageId: string;
  channelId: number;
  channelTitle: string;
  channelUsername: string | null;
  isMine: boolean;
  publishedAt: string;
  delayMinutes: number;
  isFirst: boolean;
  isPeak: boolean;
  views: number | null;
  err: number | null;
  reactions: number | null;
  comments: number | null;
  forwards: number | null;
  excerpt: string;
}

export interface NewsTopicCluster {
  topicId: string;
  title: string;
  keywords: string[];
  firstPublishedAt: string;
  lastPublishedAt: string;
  firstPost: NewsReactionItem;
  peakPost: NewsReactionItem;
  channelsCount: number;
  postsCount: number;
  totalViews: number;
  avgErr: number | null;
  coveredByMyChannel: boolean;
  myChannelDelayMinutes: number | null;
  timeline: NewsReactionItem[];
}

export interface ChannelReactionSpeedSummary {
  channelId: number;
  channelTitle: string;
  channelUsername: string | null;
  isMine: boolean;
  topicsCovered: number;
  firstCount: number;
  peakCount: number;
  medianDelayMinutes: number;
  avgDelayMinutes: number;
}

export interface NewsjackingAnalysisResult {
  windowHours: NewsjackingWindowHours;
  analyzedPostsCount: number;
  totalClusters: number;
  uncoveredByMyChannelCount: number;
  clusters: NewsTopicCluster[];
  speedLeaderboard: ChannelReactionSpeedSummary[];
}

export interface NewsjackingApiResponse extends NewsjackingAnalysisResult {
  tag: string | null;
  niche: string | null;
  myChannelId: number | null;
  availableTags?: string[];
}

export type PostExtendedSignal =
  | 'question_hook'
  | 'numbers_hook'
  | 'short_lead'
  | 'structured_body'
  | 'has_links'
  | 'has_mentions'
  | 'cta_ending';

export interface PostSelectionItem {
  id: number;
  channelId: number;
  channelTitle: string;
  channelUsername?: string | null;
  messageId?: string;
  publishedAt: string;
  excerpt: string;
  views: number | null;
  err: number | null;
}

export interface PostTextAnatomy {
  charCount: number;
  utf16Length: number;
  bucket: PostLengthBucket;
  bucketLabel: string;
  fitsMediaCaption1024: boolean;
  fitsTextMessage4096: boolean;
  paragraphsCount: number;
  avgParagraphLength: number;
  signals: PostExtendedSignal[];
}

export interface PostLtvPoint {
  ageHours: number;
  label: string;
  views: number;
  shareOfCurrentPercent: number | null;
  source: 'checkpoint' | 'ad_snapshot' | 'rolling_snapshot';
}

export interface PostHourlyImpulsePoint {
  hourOffset: number;
  hourStart: string;
  reactionsAdded: number;
  forwardsAdded: number;
}

export interface PostBaselineComparison {
  status: 'ready' | 'insufficient';
  sampleSize: number;
  evidence: import('./data-evidence').DataEvidence;
  medianViews: number | null;
  viewsMultiplier: number | null;
  viewsPercentile: number | null;
  medianEr: number | null;
  erDelta: number | null;
  medianErr: number | null;
  errDelta: number | null;
  medianForwards: number | null;
  forwardsMultiplier: number | null;
  forwardRatePer1k: number | null;
  medianForwardRatePer1k: number | null;
  commentRatePer1k: number | null;
}

export interface AnalyzedPostAnatomy {
  id: number;
  messageId: string;
  publishedAt: string;
  contentType: string;
  isAd: boolean;
  deletedAt: string | null;
  hasImage: boolean;
  text: string | null;
  channel: {
    id: number;
    title: string;
    username: string | null;
    niche: string;
    isMine: boolean;
  };
  metrics: {
    views: number | null;
    er: number | null;
    err: number | null;
    reactions: number | null;
    topReactions: ReactionBreakdownItem[];
    comments: number | null;
    forwards: number | null;
  };
  baseline: PostBaselineComparison;
  textAnatomy: PostTextAnatomy;
  ltvCurve: PostLtvPoint[];
  hourlyImpulse: PostHourlyImpulsePoint[];
  hasHourlyImpulseData: boolean;
  myChannelFit: {
    matchesBestLength: boolean | null;
    matchesBestStructure: boolean | null;
    note: string;
  } | null;
  savedState: {
    isSaved: boolean;
    hasDraftText: boolean;
  };
}

export interface PostAnatomyResponse {
  posts: AnalyzedPostAnatomy[];
  myChannelGuidance: ContentPlanFormatGuidance | null;
}

export interface PostAnalysisAiBreakdown {
  postId: number;
  hookMechanism: string;
  quote: string;
  structureFlow: string;
  triggers: string[];
  weaknesses: string[];
}

export interface PostAnalysisAiTakeaway {
  referencePostId: number;
  headline: string;
  format: string;
  hook: string;
  outline: string;
}

export interface PostAnalysisAiResult {
  verdict: string;
  performanceSummary: string;
  postBreakdowns: PostAnalysisAiBreakdown[];
  comparativeSynthesis?: {
    leaderPostId: number | null;
    sharedPattern: string;
    keyDifference: string;
  } | null;
  takeaways: PostAnalysisAiTakeaway[];
}

export interface PostAnalysisReportMeta {
  postIds: number[];
  channelIds: number[];
  channelTitles: string[];
  generatedAt: string;
  myChannelTitle: string | null;
  operationId?: string;
}

export interface PostAnalysisSavedPayload {
  analysis: PostAnalysisAiResult;
  meta: PostAnalysisReportMeta;
}

export type PostDraftTargetFormat = 'text' | 'media';

export const STUDIO_ACTIONS = {
  shorten: 'Сократить', punch_hook: 'Усилить хук', adapt_voice: 'В голос канала',
  add_cta: 'Добавить CTA', structure_bullets: 'Список / буллиты',
} as const;
export type PostStudioTransformAction = keyof typeof STUDIO_ACTIONS;

export const STUDIO_LIMITS = { turns: 4, instruction: 1000, summary: 2000 } as const;
export interface StudioSelection {
  start: number;
  end: number;
}

export interface StudioFragmentResult {
  replacement: string;
  summary: string;
}

export interface StudioTurn {
  instruction: string;
  summary: string;
}

export interface StudioContext {
  brief: PostDraftBrief;
  dialogue: StudioTurn[];
  proposal?: string;
}

export interface PostDraftVariants {
  hooks: string[];
  ctas: string[];
  alternatives?: Array<{
    angle: string;
    title: string;
    draftText: string;
  }>;
  channelVoiceNotes?: string[];
  checklist?: string[];
  lastAiKind?: 'post-draft' | 'post-transform';
  lastUpdatedAt?: string;
}

export interface TelegramFormatIssue {
  code: 'unsupported_tag' | 'unclosed_tag' | 'stray_closing_tag' | 'unsafe_href' | 'empty_href';
  message: string;
  tag?: string;
}

export interface TelegramTextInspection {
  rawLength: number;
  visibleLength: number;
  limit: number;
  targetFormat: PostDraftTargetFormat;
  remainingChars: number;
  fitsLimit: boolean;
  isValidHtml: boolean;
  issues: TelegramFormatIssue[];
}

export interface MyChannelVoiceSummary {
  channelId: number;
  channelTitle: string;
  username: string | null;
  sampleSize: number;
  windowDays: number;
  medianLength: number;
  optimalLengthLabel: string;
  questionOpeningShare: number;
  listPostShare: number;
  ctaEndingShare: number;
  linkShare: number;
  topPostExamples: Array<{
    postId: number;
    publishedAt: string;
    lengthChars: number;
    views: number;
    erPercent: number;
    openingLine: string;
    excerpt: string;
  }>;
  toneGuidelines: string[];
}

export interface PostDraftReferenceItem {
  id: number;
  postId: number;
  position: number;
  post: {
    id: number;
    channelId: number;
    channelTitle: string;
    channelUsername: string | null;
    messageId: string;
    text: string | null;
    views: number | null;
    forwards: number | null;
    publishedAt: string;
    contentType: string;
  };
}

export type PostDraftBrief = Partial<Record<
  'topic' | 'goal' | 'audience' | 'thesis' | 'angle' | 'tone' | 'desiredLength'
  | 'requiredFacts' | 'constraints' | 'additionalInstructions',
  string
>>;

export type DraftSaveReason = 'manual' | 'autosave' | 'ai_generation' | 'ai_edit';
export type DraftContent = Pick<PostDraftItem, 'title' | 'draftText' | 'brief' | 'targetFormat'>;

export interface DraftVersion extends DraftContent {
  id: number;
  number: number;
  reason: import('@prisma/client').PostDraftVersionReason;
  createdAt: string;
}

export interface PostDraftItem {
  brief: PostDraftBrief;
  revision: number;
  id: number;
  userId: number;
  nicheId?: number;
  targetChannelId: number | null;
  targetChannelTitle: string | null;
  targetChannelUsername: string | null;
  title: string | null;
  draftText: string;
  status: ContentPlanStatus;
  plannedFor: string | null;
  note: string | null;
  targetFormat: PostDraftTargetFormat;
  variants: PostDraftVariants | null;
  sourceAnalysisId: number | null;
  publishedPostId: number | null;
  publicationLinkedAt: string | null;
  createdAt: string;
  updatedAt: string;
  references: PostDraftReferenceItem[];
  publicationResult?: PublicationResult;
}

export interface PostStudioDraftAiResult {
  summary?: string;
  title: string;
  draftText: string;
  hooks: string[];
  ctas: string[];
  alternatives: Array<{
    angle: string;
    title: string;
    draftText: string;
  }>;
  channelVoiceNotes: string[];
  checklist: string[];
}

export interface PostStudioTransformAiResult {
  action: PostStudioTransformAction | 'custom';
  channelVoiceNotes?: string[];
  draftText: string;
  summary: string;
  hooks: string[];
  ctas: string[];
}

export interface StudioAdvice {
  kind: 'advice';
  summary: string;
  channelVoiceNotes: string[];
}

export type NicheColor = 'cyan' | 'emerald' | 'amber' | 'violet' | 'rose' | 'sky';

export interface UserNicheMyChannelSummary {
  id: number;
  title: string;
  username: string | null;
  currentMembers: number | null;
  delta7dPercent: number | null;
}

export interface UserNicheSummary {
  id: number;
  name: string;
  description: string | null;
  color: NicheColor;
  defaultCpmCategory: string;
  sortOrder: number;
  totalChannels: number;
  activeChannels: number;
  myChannel: UserNicheMyChannelSummary | null;
  totalSubscribers: number;
  avgErr7d: number | null;
  posts24h: number;
  fraudSignals24h: number;
  activeDraftsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface NichesHubResponse {
  niches: UserNicheSummary[];
  activeNicheId: number | null;
  isMasterMode?: boolean;
}

export type NicheChannelTransferMode = 'move' | 'copy';

export interface NicheChannelTransferResult {
  mode: NicheChannelTransferMode;
  sourceNicheId: number;
  targetNicheId: number;
  targetNicheName: string;
  requestedCount: number;
  movedCount: number;
  copiedCount: number;
  mergedIntoTargetCount: number;
  alreadyInTargetCount: number;
  demotedMineCount: number;
}
