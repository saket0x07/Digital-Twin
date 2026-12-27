import type { AutopilotConfig, DraftResult, NormalizedSocialItem } from '@digital-twin/shared';
import {
  ApiAuthError,
  DEFAULT_API_URL,
  DEFAULT_WEB_URL,
  fetchLLMConfig,
  fetchSelectorOverrides,
  logActionRemote,
  loginRemote,
  parseTokenInput,
  processOneWithFallback,
  refreshAuthSession,
  streamOneWithFallback,
  type ExtensionSettings,
  type LLMRuntimeStatus,
} from './api-client.ts';
import {
  canAutoDispatch,
  DEFAULT_AUTOPILOT_CONFIG,
  normalizeBudget,
  pickAutopilotDelayMs,
  type DailyBudgetState,
} from './autopilot.ts';
import { BatchAccumulator, ViewportDedupCache } from './dedup.ts';
import type {
  ActionResponse,
  ExtensionMessage,
  ExtensionUiPrefs,
  PanelState,
  QueuedDraft,
} from '../shared/messages.ts';

interface TabContextState {
  tabId: number;
  routeKey: string;
  queue: QueuedDraft[];
  pendingIds: Set<string>;
  pendingMeta: Map<string, { author: string; handle?: string }>;
  streamingDrafts: Map<string, string>;
  processedIds: Set<string>;
  scanning: boolean;
  lastError: string | null;
  epoch: number;
  dedup: ViewportDedupCache;
}

const tabStates = new Map<number, TabContextState>();
const tabByItem = new Map<string, number>();
let lastFocusedSocialTabId: number | undefined;

let settings: ExtensionSettings = {
  apiBaseUrl: DEFAULT_API_URL,
  authToken: '',
  refreshToken: '',
  llmProvider: 'local',
  openRouterKey: '',
  minScore: 1,
};
let llmStatus: LLMRuntimeStatus | null = null;
let autopilot: AutopilotConfig = { ...DEFAULT_AUTOPILOT_CONFIG };
let budget: DailyBudgetState = normalizeBudget(undefined);
let uiPrefs: ExtensionUiPrefs = { overlayEnabled: true, dimSidebar: true };
let refreshInFlight: Promise<boolean> | null = null;

function getOrCreateTabState(tabId: number): TabContextState {
  let state = tabStates.get(tabId);
  if (!state) {
    state = {
      tabId,
      routeKey: '',
      queue: [],
      pendingIds: new Set<string>(),
      pendingMeta: new Map<string, { author: string; handle?: string }>(),
      streamingDrafts: new Map<string, string>(),
      processedIds: new Set<string>(),
      scanning: false,
      lastError: null,
      epoch: 0,
      dedup: new ViewportDedupCache(400),
    };
    tabStates.set(tabId, state);
  }
  return state;
}

function toPanelState(tabState?: TabContextState): PanelState {
  budget = normalizeBudget(budget);
  return {
    queue: tabState?.queue ?? [],
    pendingIds: tabState ? [...tabState.pendingIds] : [],
    pendingMeta: tabState ? Object.fromEntries(tabState.pendingMeta) : {},
    streamingDrafts: tabState ? Object.fromEntries(tabState.streamingDrafts) : {},
    settings,
    autopilot,
    budget,
    scanning: tabState?.scanning ?? false,
    lastError: tabState?.lastError ?? null,
    ui: uiPrefs,
    llmStatus,
  };
}

function broadcastTabState(tabId: number): void {
  const state = toPanelState(tabStates.get(tabId));
  chrome.tabs.sendMessage(tabId, { type: 'OVERLAY_STATE_SYNC', state } satisfies ExtensionMessage).catch(() => {});
  if (lastFocusedSocialTabId === undefined || lastFocusedSocialTabId === tabId) {
    chrome.runtime.sendMessage({ type: 'STATE_UPDATED', state } satisfies ExtensionMessage).catch(() => {});
  }
}

function broadcastAllTabs(): void {
  for (const tabId of tabStates.keys()) {
    broadcastTabState(tabId);
  }
  if (tabStates.size === 0) {
    chrome.runtime
      .sendMessage({ type: 'STATE_UPDATED', state: toPanelState(undefined) } satisfies ExtensionMessage)
      .catch(() => {});
  }
}

async function persistPrefs(): Promise<void> {
  await chrome.storage.local.set({
    dt_settings: settings,
    dt_autopilot: autopilot,
    dt_budget: budget,
    dt_ui: uiPrefs,
  });
}

async function loadPrefs(): Promise<void> {
  const stored = await chrome.storage.local.get([
    'dt_settings',
    'dt_autopilot',
    'dt_budget',
    'dt_ui',
  ]);
  if (stored.dt_settings) settings = { ...settings, ...stored.dt_settings };
  if (stored.dt_autopilot) autopilot = { ...autopilot, ...stored.dt_autopilot };
  if (stored.dt_ui) uiPrefs = { ...uiPrefs, ...stored.dt_ui };
  budget = normalizeBudget(stored.dt_budget);

  const overrides = await fetchSelectorOverrides(settings.apiBaseUrl).catch(() => ({}));
  llmStatus = await fetchLLMConfig(settings.apiBaseUrl).catch(() => null);
  if (Object.keys(overrides).length > 0) {
    const tabs = await chrome.tabs.query({}).catch(() => []);
    for (const tab of tabs) {
      if (tab.id !== undefined) {
        chrome.tabs
          .sendMessage(tab.id, { type: 'APPLY_SELECTORS', selectors: overrides } satisfies ExtensionMessage)
          .catch(() => {});
      }
    }
  }
}

const ready = loadPrefs();

async function syncFromDashboardTab(): Promise<boolean> {
  const webOrigin = DEFAULT_WEB_URL.replace(/\/$/, '');
  const tabs = await chrome.tabs.query({ url: `${webOrigin}/*` }).catch(() => []);
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (!k || !k.startsWith('sb-') || !k.endsWith('-auth-token')) continue;
            try {
              const parsed = JSON.parse(localStorage.getItem(k) || '{}');
              if (parsed?.access_token) {
                return {
                  accessToken: String(parsed.access_token),
                  refreshToken: parsed.refresh_token ? String(parsed.refresh_token) : undefined,
                };
              }
            } catch {
              // ignore malformed entry
            }
          }
          return null;
        },
      });
      const session = results[0]?.result;
      if (session?.accessToken) {
        settings = {
          ...settings,
          authToken: session.accessToken,
          refreshToken: session.refreshToken || settings.refreshToken,
        };
        await persistPrefs();
        return true;
      }
    } catch {
      // try next tab
    }
  }
  return false;
}

async function ensureFreshSession(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    if (settings.refreshToken) {
      const renewed = await refreshAuthSession(settings.apiBaseUrl, settings.refreshToken);
      if (renewed) {
        settings = { ...settings, ...renewed };
        await persistPrefs();
        return true;
      }
    }
    return await syncFromDashboardTab();
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

async function resolveTargetTab(entry: QueuedDraft | undefined, itemId: string): Promise<number | undefined> {
  const candidates = [entry?.tabId, tabByItem.get(itemId), lastFocusedSocialTabId].filter(
    (id): id is number => id !== undefined,
  );
  for (const id of candidates) {
    const exists = await chrome.tabs.get(id).catch(() => null);
    if (exists) return id;
  }
  const active = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  if (active[0]?.id !== undefined) return active[0].id;
  const hostPattern =
    entry?.item.platform === 'linkedin'
      ? ['https://www.linkedin.com/*']
      : ['https://x.com/*', 'https://twitter.com/*'];
  const platformTabs = await chrome.tabs.query({ url: hostPattern }).catch(() => []);
  return platformTabs[0]?.id;
}

async function sendInjectToTab(tabId: number, msg: ExtensionMessage): Promise<ActionResponse> {
  try {
    return (await chrome.tabs.sendMessage(tabId, msg)) as ActionResponse;
  } catch {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    return (await chrome.tabs.sendMessage(tabId, msg)) as ActionResponse;
  }
}

async function navigateSameTabAndInject(
  tabId: number,
  postUrl: string,
  msg: ExtensionMessage,
): Promise<ActionResponse> {
  try {
    await chrome.tabs.update(tabId, { url: postUrl, active: true });
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }, 12_000);
      const onUpdated = (id: number, info: { status?: string }) => {
        if (id === tabId && info.status === 'complete') {
          clearTimeout(timer);
          chrome.tabs.onUpdated.removeListener(onUpdated);
          resolve();
        }
      };
      chrome.tabs.onUpdated.addListener(onUpdated);
    });
    await new Promise((r) => setTimeout(r, 1_500));
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] }).catch(() => {});
    return ((await chrome.tabs.sendMessage(tabId, msg)) as ActionResponse) ?? {
      ok: false,
      error: 'No response from post tab',
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed injecting on same tab',
    };
  }
}

function buildActionLog(
  entry: QueuedDraft,
  status: 'suggested' | 'approved' | 'edited_and_approved' | 'auto_posted' | 'dismissed',
  mode: 'copilot' | 'autopilot',
  finalText?: string,
) {
  return {
    platform: entry.item.platform,
    itemId: entry.item.id,
    itemUrl: entry.item.url,
    isDM: entry.item.isDM,
    relevanceScore: entry.draft.score,
    mode,
    status,
    draftText: entry.draft.draftText,
    finalText,
    searchUsed: (entry.draft.searchCitations?.length ?? 0) > 0,
    visionUsed: entry.item.media.length > 0,
    authorName: entry.item.author,
    authorHandle: entry.item.authorHandle,
    postText: entry.item.text.slice(0, 600),
    summaryBullets: entry.draft.summaryBullets ?? null,
  };
}

function scheduleAutopilot(entry: QueuedDraft): void {
  const delayMs = pickAutopilotDelayMs(autopilot);
  setTimeout(async () => {
    await ready;
    budget = normalizeBudget(budget);
    const state = getOrCreateTabState(entry.tabId);
    if (!canAutoDispatch(entry.draft, autopilot, budget)) {
      state.queue = [entry, ...state.queue.filter((q) => q.item.id !== entry.item.id)].slice(0, 30);
      broadcastTabState(entry.tabId);
      return;
    }

    const tabId = await resolveTargetTab(entry, entry.item.id);
    const injectMsg: ExtensionMessage = {
      type: 'INJECT_REPLY',
      itemId: entry.item.id,
      text: entry.draft.draftText,
      simulateTyping: true,
      submit: true,
    };
    const res =
      tabId !== undefined
        ? await sendInjectToTab(tabId, injectMsg).catch(() => ({ ok: false }))
        : { ok: false };

    if (res?.ok) {
      budget = { date: budget.date, count: budget.count + 1 };
      await persistPrefs();
      void logActionRemote(buildActionLog(entry, 'auto_posted', 'autopilot', entry.draft.draftText), settings);
      broadcastTabState(entry.tabId);
    } else {
      state.queue = [entry, ...state.queue.filter((q) => q.item.id !== entry.item.id)].slice(0, 30);
      broadcastTabState(entry.tabId);
    }
  }, delayMs);
}

async function generateDraftForItem(
  item: NormalizedSocialItem,
  options?: { bypassCache?: boolean; toneHint?: string },
  onDelta?: (delta: string) => void,
): Promise<DraftResult | null> {
  const run = () =>
    onDelta
      ? streamOneWithFallback(item, settings, onDelta, options)
      : processOneWithFallback(item, settings, options);
  try {
    return await run();
  } catch (err) {
    if (err instanceof ApiAuthError && (await ensureFreshSession())) {
      return await run();
    }
    throw err;
  }
}

const batcher = new BatchAccumulator<{ item: NormalizedSocialItem; tabId: number; epoch: number }>(
  async (entries) => {
    await ready;
    const byTab = new Map<number, typeof entries>();
    for (const e of entries) {
      const list = byTab.get(e.tabId) ?? [];
      list.push(e);
      byTab.set(e.tabId, list);
    }

    await Promise.all(
      [...byTab.entries()].map(async ([tabId, tabEntries]) => {
        const state = getOrCreateTabState(tabId);
        const capped = tabEntries.filter((e) => e.epoch === state.epoch).slice(0, 8);
        if (capped.length === 0) {
          state.scanning = false;
          broadcastTabState(tabId);
          return;
        }

        state.scanning = true;
        state.lastError = null;
        for (const e of capped) {
          state.pendingIds.add(e.item.id);
          state.pendingMeta.set(e.item.id, { author: e.item.author, handle: e.item.authorHandle });
        }
        broadcastTabState(tabId);

        let generatedTotal = 0;
        const errors: string[] = [];
        let cursor = 0;

        try {
          const worker = async () => {
            while (cursor < capped.length) {
              const entry = capped[cursor++];
              if (entry.epoch !== state.epoch) {
                state.pendingIds.delete(entry.item.id);
                continue;
              }
              try {
                let acc = '';
                let lastBroadcast = 0;
                const draft = await generateDraftForItem(entry.item, undefined, (delta) => {
                  if (entry.epoch !== state.epoch) return;
                  acc += delta;
                  state.streamingDrafts.set(entry.item.id, acc);
                  const now = Date.now();
                  if (acc.length === delta.length || now - lastBroadcast >= 60) {
                    lastBroadcast = now;
                    broadcastTabState(tabId);
                  }
                });
                state.streamingDrafts.delete(entry.item.id);
                state.pendingIds.delete(entry.item.id);
                state.pendingMeta.delete(entry.item.id);
                if (entry.epoch !== state.epoch) continue;
                state.processedIds.add(`${entry.item.platform}:${entry.item.id}`);
                if (!draft || !draft.draftText.trim()) continue;

                generatedTotal++;
                const queued: QueuedDraft = { item: entry.item, draft, tabId };
                if (canAutoDispatch(draft, autopilot, budget)) {
                  scheduleAutopilot(queued);
                } else {
                  state.queue = [queued, ...state.queue.filter((q) => q.item.id !== draft.itemId)].slice(
                    0,
                    30,
                  );
                }
                if (!settings.authToken) {
                  void logActionRemote(buildActionLog(queued, 'suggested', 'copilot'), settings);
                }
                state.lastError = null;
                broadcastTabState(tabId);
              } catch (err) {
                state.streamingDrafts.delete(entry.item.id);
                state.pendingIds.delete(entry.item.id);
                state.pendingMeta.delete(entry.item.id);
                const msg = err instanceof Error ? err.message : 'Tweet draft failed';
                errors.push(msg);
                if (generatedTotal === 0) {
                  state.lastError = msg;
                  broadcastTabState(tabId);
                }
              }
            }
          };

          const provider = settings.llmProvider ?? 'local';
          const maxWorkers = provider === 'local' ? 1 : provider === 'auto' ? 2 : 4;
          const concurrency = Math.min(maxWorkers, capped.length);
          await Promise.all(Array.from({ length: concurrency }, () => worker()));

          if (generatedTotal === 0 && errors.length > 0) {
            state.lastError = errors[0];
          }
        } finally {
          for (const e of capped) {
            state.pendingIds.delete(e.item.id);
            state.pendingMeta.delete(e.item.id);
          }
          state.scanning = false;
          broadcastTabState(tabId);
        }
      }),
    );
  },
  350,
  8,
);

async function triggerRescanOnTab(targetTabId?: number): Promise<ActionResponse> {
  await ready;
  let tabId = targetTabId;
  if (tabId === undefined) {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    tabId = tab?.id;
  }
  if (tabId === undefined) return { ok: false, error: 'No active tab found' };

  const state = getOrCreateTabState(tabId);
  state.dedup.clear();
  state.lastError = null;
  state.scanning = true;
  broadcastTabState(tabId);

  const sendScan = () =>
    chrome.tabs.sendMessage(tabId!, { type: 'SCAN_VIEWPORT_NOW' } satisfies ExtensionMessage);

  try {
    const res = (await sendScan()) as ActionResponse;
    if (!res?.ok) {
      state.scanning = false;
      state.lastError = res?.error ?? 'No posts detected on this tab. Scroll to load posts and retry.';
      broadcastTabState(tabId);
    } else {
      setTimeout(() => {
        if (state.scanning && state.pendingIds.size === 0) {
          state.scanning = false;
          broadcastTabState(tabId!);
        }
      }, 3000);
    }
    return res ?? { ok: true };
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      const res = (await sendScan()) as ActionResponse;
      if (!res?.ok) {
        state.scanning = false;
        state.lastError = res?.error ?? 'No posts detected on this tab.';
        broadcastTabState(tabId);
      } else {
        setTimeout(() => {
          if (state.scanning && state.pendingIds.size === 0) {
            state.scanning = false;
            broadcastTabState(tabId!);
          }
        }, 3000);
      }
      return res ?? { ok: true };
    } catch (err) {
      state.scanning = false;
      state.lastError =
        err instanceof Error
          ? err.message
          : 'Open x.com or linkedin.com and refresh the page once.';
      broadcastTabState(tabId);
      return { ok: false, error: lastErrorMessage(state.lastError) };
    }
  }
}

function lastErrorMessage(msg: string | null): string {
  return msg ?? 'Unknown error';
}

chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
});

chrome.runtime.onStartup?.addListener(() => {
  chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
});

chrome.action.onClicked.addListener(async (tab) => {
  await ready;
  if (tab.id !== undefined && tab.url && /https:\/\/(x\.com|twitter\.com|www\.linkedin\.com)\//.test(tab.url)) {
    chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_OVERLAY' } satisfies ExtensionMessage).catch(() => {
      void chrome.scripting.executeScript({ target: { tabId: tab.id! }, files: ['content.js'] });
    });
    return;
  }
  const webOrigin = DEFAULT_WEB_URL.replace(/\/$/, '');
  await chrome.tabs.create({ url: `${webOrigin}/dashboard` }).catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabStates.delete(tabId);
});

chrome.runtime.onMessageExternal.addListener(
  (
    msg: { type?: string; accessToken?: string; refreshToken?: string },
    _sender,
    sendResponse: (res: ActionResponse) => void,
  ) => {
    if (msg?.type === 'SYNC_TOKEN' && msg.accessToken) {
      ready.then(async () => {
        settings = {
          ...settings,
          authToken: msg.accessToken!,
          refreshToken: msg.refreshToken || settings.refreshToken,
        };
        for (const s of tabStates.values()) s.lastError = null;
        await persistPrefs();
        broadcastAllTabs();
        sendResponse({ ok: true });
      });
      return true;
    }
    return false;
  },
);

chrome.runtime.onMessage.addListener(
  (
    msg: ExtensionMessage,
    sender,
    sendResponse: (res: ActionResponse | { state: PanelState }) => void,
  ) => {
    if (msg.type === 'ROUTE_CHANGED') {
      const tabId = sender.tab?.id;
      if (tabId === undefined) return false;
      ready.then(() => {
        const state = getOrCreateTabState(tabId);
        if (state.routeKey !== msg.routeKey) {
          state.routeKey = msg.routeKey;
          state.epoch += 1;
          state.queue = [];
          state.pendingIds.clear();
          state.pendingMeta.clear();
          state.streamingDrafts.clear();
          state.processedIds.clear();
          state.dedup.clear();
          state.scanning = false;
          state.lastError = null;
          broadcastTabState(tabId);
        }
        sendResponse({ ok: true });
      });
      return true;
    }

    if (msg.type === 'ITEMS_OBSERVED') {
      const tabId = sender.tab?.id;
      if (tabId === undefined) return false;
      lastFocusedSocialTabId = tabId;
      ready.then(() => {
        const state = getOrCreateTabState(tabId);
        if (msg.routeKey && state.routeKey && state.routeKey !== msg.routeKey) {
          state.routeKey = msg.routeKey;
          state.epoch += 1;
          state.queue = [];
          state.pendingIds.clear();
          state.pendingMeta.clear();
          state.streamingDrafts.clear();
          state.processedIds.clear();
          state.dedup.clear();
        } else if (msg.routeKey && !state.routeKey) {
          state.routeKey = msg.routeKey;
        }

        const deduped = msg.force ? msg.items : state.dedup.filterNew(msg.items);
        if (msg.force) state.dedup.filterNew(msg.items);
        const fresh = deduped.filter((item) => {
          if (item.isDM) return true;
          const key = `${item.platform}:${item.id}`;
          return (
            !state.processedIds.has(key) &&
            !state.pendingIds.has(item.id) &&
            !state.queue.some((q) => q.item.id === item.id)
          );
        });
        if (fresh.length === 0) {
          sendResponse({ ok: true });
          return;
        }
        for (const item of fresh) tabByItem.set(item.id, tabId);
        batcher.push(fresh.map((item) => ({ item, tabId, epoch: state.epoch })));
        if (msg.force) batcher.flush();
        sendResponse({ ok: true });
      });
      return true;
    }

    if (msg.type === 'RESCAN_PAGE') {
      triggerRescanOnTab(sender.tab?.id).then(sendResponse);
      return true;
    }

    if (msg.type === 'REFRESH_LLM_STATUS') {
      ready
        .then(() => fetchLLMConfig(settings.apiBaseUrl))
        .then((status) => {
          llmStatus = status;
          broadcastAllTabs();
          sendResponse({ ok: Boolean(status) });
        })
        .catch(() => sendResponse({ ok: false }));
      return true;
    }

    if (msg.type === 'SYNC_SESSION') {
      const tabId = sender.tab?.id ?? lastFocusedSocialTabId;
      ready
        .then(() => ensureFreshSession())
        .then((ok) => {
          const msgErr = ok
            ? null
            : 'No active session found. Sign in below or open localhost:3000/login.';
          if (tabId !== undefined) getOrCreateTabState(tabId).lastError = msgErr;
          broadcastAllTabs();
          sendResponse({ ok, error: msgErr ?? undefined });
        });
      return true;
    }

    if (msg.type === 'LOGIN_WITH_PASSWORD') {
      const tabId = sender.tab?.id ?? lastFocusedSocialTabId;
      ready
        .then(() => loginRemote(settings.apiBaseUrl, msg.email, msg.password))
        .then(async (session) => {
          settings = { ...settings, ...session };
          for (const s of tabStates.values()) s.lastError = null;
          await persistPrefs();
          broadcastAllTabs();
          void triggerRescanOnTab(tabId);
          sendResponse({ ok: true });
        })
        .catch((err: unknown) => {
          const errStr = err instanceof Error ? err.message : 'Sign in failed';
          if (tabId !== undefined) getOrCreateTabState(tabId).lastError = errStr;
          broadcastAllTabs();
          sendResponse({ ok: false, error: errStr });
        });
      return true;
    }

    if (msg.type === 'GET_STATE') {
      const tabId = sender.tab?.id ?? lastFocusedSocialTabId;
      ready.then(() => {
        const state = tabId !== undefined ? getOrCreateTabState(tabId) : undefined;
        if (state && msg.routeKey && !state.routeKey) state.routeKey = msg.routeKey;
        sendResponse({ state: toPanelState(state) });
      });
      return true;
    }

    if (msg.type === 'UPDATE_SETTINGS') {
      ready.then(async () => {
        if (msg.settings) {
          const next = { ...msg.settings };
          if (next.authToken !== undefined) {
            const parsed = parseTokenInput(next.authToken);
            next.authToken = parsed.authToken;
            if (parsed.refreshToken) next.refreshToken = parsed.refreshToken;
          }
          settings = { ...settings, ...next };
        }
        if (msg.autopilot) autopilot = { ...autopilot, ...msg.autopilot };
        if (msg.ui) uiPrefs = { ...uiPrefs, ...msg.ui };
        for (const s of tabStates.values()) s.lastError = null;
        await persistPrefs();
        if (msg.settings && (msg.settings.apiBaseUrl !== undefined || msg.settings.llmProvider !== undefined)) {
          llmStatus = await fetchLLMConfig(settings.apiBaseUrl).catch(() => null);
        }
        broadcastAllTabs();
        sendResponse({ ok: true });
      });
      return true;
    }

    if (msg.type === 'REGENERATE_DRAFT') {
      const tabId = sender.tab?.id ?? lastFocusedSocialTabId;
      if (tabId === undefined) {
        sendResponse({ ok: false, error: 'No active tab' });
        return false;
      }
      ready.then(async () => {
        const state = getOrCreateTabState(tabId);
        state.pendingIds.add(msg.item.id);
        broadcastTabState(tabId);
        try {
          const draft = await generateDraftForItem(msg.item, {
            bypassCache: true,
            toneHint: msg.toneHint,
          });
          state.pendingIds.delete(msg.item.id);
          if (draft && draft.draftText.trim()) {
            const queued: QueuedDraft = { item: msg.item, draft, tabId };
            state.queue = [queued, ...state.queue.filter((q) => q.item.id !== draft.itemId)].slice(0, 30);
            state.lastError = null;
            broadcastTabState(tabId);
            sendResponse({ ok: true });
          } else {
            broadcastTabState(tabId);
            sendResponse({ ok: false, error: 'Could not draft a reply for this post' });
          }
        } catch (err) {
          state.pendingIds.delete(msg.item.id);
          state.lastError = err instanceof Error ? err.message : 'Regenerate failed';
          broadcastTabState(tabId);
          sendResponse({ ok: false, error: state.lastError });
        }
      });
      return true;
    }

    if (msg.type === 'DISMISS_DRAFT') {
      const senderTabId = sender.tab?.id ?? tabByItem.get(msg.itemId) ?? lastFocusedSocialTabId;
      ready.then(() => {
        const state = senderTabId !== undefined ? getOrCreateTabState(senderTabId) : undefined;
        const target = state?.queue.find((q) => q.item.id === msg.itemId);
        if (state) {
          if (target) state.processedIds.add(`${target.item.platform}:${target.item.id}`);
          state.queue = state.queue.filter((q) => q.item.id !== msg.itemId);
          broadcastTabState(senderTabId!);
        }
        if (target) {
          void logActionRemote(buildActionLog(target, 'dismissed', 'copilot'), settings);
        }
        sendResponse({ ok: true });
      });
      return true;
    }

    if (msg.type === 'POST_FROM_DASHBOARD') {
      (async () => {
        await ready;
        const tweetMatch =
          msg.itemUrl.match(/\/status\/(\d+)/) ||
          (/^\d+$/.test(msg.itemId) ? [msg.itemId, msg.itemId] : null);
        if (msg.platform !== 'x' || !tweetMatch) {
          sendResponse({ ok: false, error: 'Direct background post currently supports X tweets only' });
          return;
        }
        const tweetId = tweetMatch[1];
        const intentUrl = `https://x.com/intent/tweet?in_reply_to=${tweetId}&text=${encodeURIComponent(msg.finalText)}`;
        const tempTab = await chrome.tabs.create({ url: intentUrl, active: false });
        if (tempTab.id === undefined) {
          sendResponse({ ok: false, error: 'Could not open background X composer tab' });
          return;
        }
        const tempTabId = tempTab.id;
        try {
          // Wait for X composer page to finish initial navigation
          await new Promise<void>((resolve) => {
            const timeout = setTimeout(() => {
              chrome.tabs.onUpdated.removeListener(onUpdated);
              resolve();
            }, 9000);
            const onUpdated = (tabId: number, info: chrome.tabs.TabChangeInfo) => {
              if (tabId === tempTabId && info.status === 'complete') {
                clearTimeout(timeout);
                chrome.tabs.onUpdated.removeListener(onUpdated);
                resolve();
              }
            };
            chrome.tabs.onUpdated.addListener(onUpdated);
          });

          const results = await chrome.scripting.executeScript({
            target: { tabId: tempTabId },
            func: async () => {
              const findSend = () => {
                const selectors = [
                  '[role="dialog"] [data-testid="tweetButton"]',
                  '[aria-modal="true"] [data-testid="tweetButton"]',
                  '[data-testid="tweetButton"]',
                  '[data-testid="tweetButtonInline"]',
                ];
                for (const sel of selectors) {
                  const btn = document.querySelector<HTMLButtonElement>(sel);
                  if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') {
                    return btn;
                  }
                }
                return null;
              };
              const deadline = Date.now() + 9000;
              while (Date.now() < deadline) {
                const btn = findSend();
                if (btn) {
                  btn.click();
                  await new Promise((r) => setTimeout(r, 1800));
                  return { ok: true };
                }
                await new Promise((r) => setTimeout(r, 250));
              }
              return { ok: false, error: 'Reply button did not become ready on X' };
            },
          });

          const outcome = (results?.[0]?.result as { ok?: boolean; error?: string } | undefined) ?? {
            ok: false,
            error: 'No response from X composer script',
          };
          sendResponse({ ok: Boolean(outcome.ok), error: outcome.error });
        } catch (err) {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : 'Background post failed',
          });
        } finally {
          chrome.tabs.remove(tempTabId).catch(() => {});
        }
      })();
      return true;
    }

    if (msg.type === 'APPROVE_DRAFT') {
      const senderTabId = sender.tab?.id ?? tabByItem.get(msg.itemId) ?? lastFocusedSocialTabId;
      ready.then(async () => {
        const state = senderTabId !== undefined ? getOrCreateTabState(senderTabId) : undefined;
        const entry = state?.queue.find((q) => q.item.id === msg.itemId);
        const submit = msg.submit ?? true;
        const injectMsg: ExtensionMessage = {
          type: 'INJECT_REPLY',
          itemId: msg.itemId,
          text: msg.finalText,
          simulateTyping: false,
          submit,
        };

        const targetTabId = await resolveTargetTab(entry, msg.itemId);
        let res: ActionResponse = { ok: false, error: 'Source tab not found' };
        if (targetTabId !== undefined) {
          res = await sendInjectToTab(targetTabId, injectMsg).catch((err: unknown) => ({
            ok: false,
            error: err instanceof Error ? err.message : 'Tab unreachable',
          }));
        }

        if (
          !res?.ok &&
          targetTabId !== undefined &&
          res?.error?.includes('not in current DOM') &&
          entry?.item.url &&
          (entry.item.url.includes('/status/') || entry.item.url.includes('/feed/update/'))
        ) {
          res = await navigateSameTabAndInject(targetTabId, entry.item.url, injectMsg);
        }

        if (res?.ok) {
          if (submit && state) {
            if (entry) state.processedIds.add(`${entry.item.platform}:${entry.item.id}`);
            state.queue = state.queue.filter((q) => q.item.id !== msg.itemId);
          }
          if (entry) {
            const edited = msg.finalText.trim() !== entry.draft.draftText.trim();
            void logActionRemote(
              buildActionLog(
                entry,
                edited ? 'edited_and_approved' : 'approved',
                'copilot',
                msg.finalText,
              ),
              settings,
            );
          }
          if (senderTabId !== undefined) broadcastTabState(senderTabId);
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false, error: res?.error ?? 'Injection rejected' });
        }
      });
      return true;
    }

    return false;
  },
);
