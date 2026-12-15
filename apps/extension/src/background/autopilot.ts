import {
  isAutopilotEligible,
  type AutopilotConfig,
  type DraftResult,
} from '@digital-twin/shared';
import { randomBetween } from '../adapters/base.ts';

export const DEFAULT_AUTOPILOT_CONFIG: AutopilotConfig = {
  enabled: false,
  consentAcceptedAt: undefined,
  dailyCap: 12,
  minScore: 9,
  minJitterMs: 45_000,
  maxJitterMs: 180_000,
};

export interface DailyBudgetState {
  date: string;
  count: number;
}

export function todayUtcDate(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function normalizeBudget(state: DailyBudgetState | undefined, now: Date = new Date()): DailyBudgetState {
  const today = todayUtcDate(now);
  if (!state || state.date !== today) return { date: today, count: 0 };
  return state;
}

export function pickAutopilotDelayMs(config: AutopilotConfig): number {
  const min = Math.max(45_000, config.minJitterMs);
  const max = Math.max(min, Math.min(180_000, config.maxJitterMs));
  return randomBetween(min, max);
}

export function canAutoDispatch(
  draft: DraftResult,
  config: AutopilotConfig,
  budget: DailyBudgetState,
  now: Date = new Date(),
): boolean {
  const current = normalizeBudget(budget, now);
  return isAutopilotEligible(draft, config, current.count);
}
