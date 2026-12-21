import type { PlatformId } from './platform.ts';

export const DEFAULT_BANNED_PHRASES = [
  'delve',
  'game-changer',
  'tapestry',
  'testament',
] as const;

export const MIN_RELEVANCE_SCORE = 7;
export const AUTOPILOT_MIN_SCORE = 9;
export const AUTOPILOT_MAX_DAILY_CAP = 15;

export interface TriageResult {
  itemId: string;
  score: number;
  reason: string;
  needsWebSearch: boolean;
  searchQuery?: string;
  needsVision: boolean;
  isControversialOrMeme: boolean;
}

export interface SearchCitation {
  title: string;
  url: string;
}

export interface DraftResult {
  itemId: string;
  platform: PlatformId;
  score: number;
  summaryBullets: [string, string] | null;
  searchCitations?: SearchCitation[];
  draftText: string;
  confidence: number;
  isControversialOrMeme?: boolean;
}

export interface VoiceFingerprint {
  toneMarkers: string[];
  avgSentenceLength: number;
  casingStyle: string;
  punctuationHabits: string[];
  technicalDensity: 'low' | 'medium' | 'high';
  bannedPhrases: string[];
  fewShotAnchors: string[];
}

export interface AutopilotConfig {
  enabled: boolean;
  consentAcceptedAt?: string;
  dailyCap: number;
  minScore: number;
  minJitterMs: number;
  maxJitterMs: number;
}

export interface ActionLogPayload {
  platform: PlatformId;
  itemId: string;
  itemUrl: string;
  isDM: boolean;
  relevanceScore: number;
  mode: 'copilot' | 'autopilot';
  status: 'queued' | 'suggested' | 'approved' | 'edited_and_approved' | 'auto_posted' | 'dismissed';
  draftText: string;
  finalText?: string;
  searchUsed: boolean;
  visionUsed: boolean;
  authorName?: string;
  authorHandle?: string;
  postText?: string;
  summaryBullets?: [string, string] | null;
}

export function findBannedPhrases(
  text: string,
  extraBanned: readonly string[] = [],
): string[] {
  const lower = text.toLowerCase();
  const candidates = new Set([...DEFAULT_BANNED_PHRASES, ...extraBanned]);
  return [...candidates].filter((phrase) => lower.includes(phrase.toLowerCase()));
}

export function isAutopilotEligible(
  draft: Pick<DraftResult, 'score' | 'isControversialOrMeme'>,
  config: AutopilotConfig,
  actionsToday: number,
): boolean {
  if (!config.enabled || !config.consentAcceptedAt) return false;
  if (draft.isControversialOrMeme) return false;
  const effectiveCap = Math.min(Math.max(config.dailyCap, 1), AUTOPILOT_MAX_DAILY_CAP);
  if (actionsToday >= effectiveCap) return false;
  return draft.score >= Math.max(config.minScore, AUTOPILOT_MIN_SCORE);
}
