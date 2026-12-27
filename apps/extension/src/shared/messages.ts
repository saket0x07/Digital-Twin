import type { AutopilotConfig, DraftResult, NormalizedSocialItem, PlatformId } from '@digital-twin/shared';
import type { ExtensionSettings, LLMRuntimeStatus } from '../background/api-client.ts';
import type { DailyBudgetState } from '../background/autopilot.ts';

export interface QueuedDraft {
  item: NormalizedSocialItem;
  draft: DraftResult;
  tabId: number;
}

export interface ExtensionUiPrefs {
  overlayEnabled: boolean;
  dimSidebar: boolean;
}

export interface PanelState {
  queue: QueuedDraft[];
  pendingIds?: string[];
  pendingMeta?: Record<string, { author: string; handle?: string }>;
  streamingDrafts?: Record<string, string>;
  settings: ExtensionSettings;
  autopilot: AutopilotConfig;
  budget: DailyBudgetState;
  scanning: boolean;
  lastError: string | null;
  ui?: ExtensionUiPrefs;
  llmStatus?: LLMRuntimeStatus | null;
}

export type ExtensionMessage =
  | { type: 'ITEMS_OBSERVED'; items: NormalizedSocialItem[]; routeKey?: string; force?: boolean }
  | { type: 'ROUTE_CHANGED'; routeKey: string }
  | { type: 'RESCAN_PAGE' }
  | { type: 'SYNC_SESSION' }
  | { type: 'REFRESH_LLM_STATUS' }
  | { type: 'LOGIN_WITH_PASSWORD'; email: string; password: string }
  | { type: 'SCAN_VIEWPORT_NOW' }
  | { type: 'GET_STATE'; routeKey?: string }
  | { type: 'STATE_UPDATED'; state: PanelState }
  | { type: 'OVERLAY_STATE_SYNC'; state: PanelState }
  | { type: 'TOGGLE_OVERLAY'; enabled?: boolean }
  | {
      type: 'UPDATE_SETTINGS';
      settings?: Partial<ExtensionSettings>;
      autopilot?: Partial<AutopilotConfig>;
      ui?: Partial<ExtensionUiPrefs>;
    }
  | { type: 'REGENERATE_DRAFT'; item: NormalizedSocialItem; toneHint?: string }
  | { type: 'APPROVE_DRAFT'; itemId: string; finalText: string; submit?: boolean }
  | { type: 'DISMISS_DRAFT'; itemId: string }
  | { type: 'POST_FROM_DASHBOARD'; platform: PlatformId; itemId: string; itemUrl: string; finalText: string }
  | { type: 'INJECT_REPLY'; itemId: string; text: string; simulateTyping?: boolean; submit?: boolean }
  | { type: 'APPLY_SELECTORS'; selectors: Partial<Record<PlatformId, Record<string, string>>> };

export interface ActionResponse {
  ok: boolean;
  error?: string;
}
