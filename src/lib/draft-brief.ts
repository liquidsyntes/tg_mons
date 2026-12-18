import type { PostDraftBrief } from './types';

export const BRIEF_LIMITS: Record<keyof PostDraftBrief, number> = {
  topic: 600, goal: 600, audience: 600, thesis: 1000, angle: 300, tone: 300,
  desiredLength: 100, requiredFacts: 2000, constraints: 1000, additionalInstructions: 1000,
};
