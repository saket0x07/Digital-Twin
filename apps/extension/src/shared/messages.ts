import type { AutopilotConfig, DraftResult, NormalizedSocialItem, PlatformId } from '@digital-twin/shared';
import type { ExtensionSettings } from '../background/api-client.ts';
import type { DailyBudgetState } from '../background/autopilot.ts';

export interface QueuedDraft {
  item: NormalizedSocialItem;
  draft: DraftResult;
  tabId: number;
}

export interface PanelState {
  queue: QueuedDraft[];
  settings: ExtensionSettings;
  autopilot: AutopilotConfig;
  budget: DailyBudgetState;
  scanning: boolean;
  lastError: string | null;
}

export type ExtensionMessage =
  | { type: 'ITEMS_OBSERVED'; items: NormalizedSocialItem[]; force?: boolean }
  | { type: 'RESCAN_PAGE' }
  | { type: 'SYNC_SESSION' }
  | { type: 'LOGIN_WITH_PASSWORD'; email: string; password: string }
  | { type: 'SCAN_VIEWPORT_NOW' }
  | { type: 'GET_STATE' }
  | { type: 'STATE_UPDATED'; state: PanelState }
  | { type: 'UPDATE_SETTINGS'; settings?: Partial<ExtensionSettings>; autopilot?: Partial<AutopilotConfig> }
  | { type: 'APPROVE_DRAFT'; itemId: string; finalText: string; submit?: boolean }
  | { type: 'DISMISS_DRAFT'; itemId: string }
  | { type: 'INJECT_REPLY'; itemId: string; text: string; simulateTyping?: boolean; submit?: boolean }
  | { type: 'APPLY_SELECTORS'; selectors: Partial<Record<PlatformId, Record<string, string>>> };

export interface ActionResponse {
  ok: boolean;
  error?: string;
}
