import type { AutopilotConfig, NormalizedSocialItem } from '@digital-twin/shared';
import {
  ApiAuthError,
  DEFAULT_API_URL,
  DEFAULT_WEB_URL,
  fetchSelectorOverrides,
  logActionRemote,
  loginRemote,
  parseTokenInput,
  processOneWithFallback,
  refreshAuthSession,
  type ExtensionSettings,
} from './api-client.ts';
import {
  canAutoDispatch,
  DEFAULT_AUTOPILOT_CONFIG,
  normalizeBudget,
  pickAutopilotDelayMs,
  type DailyBudgetState,
} from './autopilot.ts';
import { BatchAccumulator, ViewportDedupCache } from './dedup.ts';
import type { ActionResponse, ExtensionMessage, PanelState, QueuedDraft } from '../shared/messages.ts';

const dedup = new ViewportDedupCache(500);
const tabByItem = new Map<string, number>();

let queue: QueuedDraft[] = [];
let settings: ExtensionSettings = {
  apiBaseUrl: DEFAULT_API_URL,
  authToken: '',
  refreshToken: '',
  openRouterKey: '',
  minScore: 1,
};
let autopilot: AutopilotConfig = { ...DEFAULT_AUTOPILOT_CONFIG };
let budget: DailyBudgetState = normalizeBudget(undefined);
let scanning = false;
let lastError: string | null = null;
let refreshInFlight: Promise<boolean> | null = null;

function getPanelState(): PanelState {
  budget = normalizeBudget(budget);
  return { queue, settings, autopilot, budget, scanning, lastError };
}

function persistQueue(): void {
  void chrome.storage.local.set({ dt_queue: queue.slice(0, 30) });
}

function broadcastState(): void {
  persistQueue();
  const msg: ExtensionMessage = { type: 'STATE_UPDATED', state: getPanelState() };
  chrome.runtime.sendMessage(msg).catch(() => {});
}

async function persistPrefs(): Promise<void> {
  await chrome.storage.local.set({
    dt_settings: settings,
    dt_autopilot: autopilot,
    dt_budget: budget,
  });
}

async function loadPrefs(): Promise<void> {
  const stored = await chrome.storage.local.get([
    'dt_settings',
    'dt_autopilot',
    'dt_budget',
    'dt_queue',
  ]);
  if (stored.dt_settings) settings = { ...settings, ...stored.dt_settings };
  if (stored.dt_autopilot) autopilot = { ...autopilot, ...stored.dt_autopilot };
  if (Array.isArray(stored.dt_queue)) {
    queue = stored.dt_queue as QueuedDraft[];
    for (const q of queue) tabByItem.set(q.item.id, q.tabId);
  }
  budget = normalizeBudget(stored.dt_budget);
  const overrides = await fetchSelectorOverrides(settings.apiBaseUrl).catch(() => ({}));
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
  const candidates = [entry?.tabId, tabByItem.get(itemId)].filter(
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

function scheduleAutopilot(entry: QueuedDraft): void {
  const delayMs = pickAutopilotDelayMs(autopilot);
  setTimeout(async () => {
    await ready;
    budget = normalizeBudget(budget);
    if (!canAutoDispatch(entry.draft, autopilot, budget)) {
      queue = [entry, ...queue].slice(0, 30);
      broadcastState();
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
      void logActionRemote(
        {
          platform: entry.item.platform,
          itemId: entry.item.id,
          itemUrl: entry.item.url,
          isDM: entry.item.isDM,
          relevanceScore: entry.draft.score,
          mode: 'autopilot',
          status: 'auto_posted',
          draftText: entry.draft.draftText,
          finalText: entry.draft.draftText,
          searchUsed: (entry.draft.searchCitations?.length ?? 0) > 0,
          visionUsed: entry.item.media.length > 0,
        },
        settings,
      );
      broadcastState();
    } else {
      queue = [entry, ...queue].slice(0, 30);
      broadcastState();
    }
  }, delayMs);
}

const batcher = new BatchAccumulator<{ item: NormalizedSocialItem; tabId: number }>(
  async (entries) => {
    await ready;
    scanning = true;
    lastError = null;
    broadcastState();
    try {
      const capped = entries.slice(0, 8);
      let generatedTotal = 0;
      const errors: string[] = [];
      let cursor = 0;

      // 4 concurrent per-tweet workers stream cards into the Side Panel as each tweet completes
      const worker = async () => {
        while (cursor < capped.length) {
          const entry = capped[cursor++];
          try {
            let draft;
            try {
              draft = await processOneWithFallback(entry.item, settings);
            } catch (err) {
              if (err instanceof ApiAuthError && (await ensureFreshSession())) {
                draft = await processOneWithFallback(entry.item, settings);
              } else {
                throw err;
              }
            }
            if (!draft) continue;
            generatedTotal++;
            const queued: QueuedDraft = { item: entry.item, draft, tabId: entry.tabId };
            if (canAutoDispatch(draft, autopilot, budget)) {
              scheduleAutopilot(queued);
            } else {
              queue = [queued, ...queue.filter((q) => q.item.id !== draft.itemId)].slice(0, 30);
            }
            lastError = null;
            broadcastState();
          } catch (err) {
            errors.push(err instanceof Error ? err.message : 'Tweet draft failed');
          }
        }
      };

      const concurrency = Math.min(4, capped.length);
      await Promise.all(Array.from({ length: concurrency }, () => worker()));

      if (generatedTotal === 0) {
        lastError =
          errors[0] ??
          (queue.length === 0
            ? `Scanned ${capped.length} post(s), none met filter (${settings.minScore}+).`
            : null);
      }
    } finally {
      scanning = false;
      broadcastState();
    }
  },
  450,
  8,
);

async function triggerRescanOnActiveTab(): Promise<ActionResponse> {
  await ready;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id) return { ok: false, error: 'No active tab found' };
  const tabId = tab.id;
  dedup.clear();
  lastError = null;
  scanning = true;
  broadcastState();

  const sendScan = () =>
    chrome.tabs.sendMessage(tabId, { type: 'SCAN_VIEWPORT_NOW' } satisfies ExtensionMessage);

  try {
    const res = (await sendScan()) as ActionResponse;
    if (!res?.ok) {
      scanning = false;
      lastError = res?.error ?? 'No posts detected on this tab. Scroll to load posts and retry.';
      broadcastState();
    }
    return res ?? { ok: true };
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      const res = (await sendScan()) as ActionResponse;
      if (!res?.ok) {
        scanning = false;
        lastError = res?.error ?? 'No posts detected on this tab.';
        broadcastState();
      }
      return res ?? { ok: true };
    } catch (err) {
      scanning = false;
      lastError =
        err instanceof Error
          ? err.message
          : 'Open x.com or linkedin.com and refresh the page once.';
      broadcastState();
      return { ok: false, error: lastError };
    }
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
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
        lastError = null;
        await persistPrefs();
        broadcastState();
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
    if (msg.type === 'ITEMS_OBSERVED') {
      const tabId = sender.tab?.id;
      if (tabId === undefined) return false;
      ready.then(() => {
        const fresh = msg.force ? msg.items : dedup.filterNew(msg.items);
        if (msg.force) dedup.filterNew(msg.items);
        for (const item of fresh) tabByItem.set(item.id, tabId);
        batcher.push(fresh.map((item) => ({ item, tabId })));
        if (msg.force) batcher.flush();
        sendResponse({ ok: true });
      });
      return true;
    }

    if (msg.type === 'RESCAN_PAGE') {
      triggerRescanOnActiveTab().then(sendResponse);
      return true;
    }

    if (msg.type === 'SYNC_SESSION') {
      ready
        .then(() => ensureFreshSession())
        .then((ok) => {
          lastError = ok
            ? null
            : 'No active session found. Sign in below or open localhost:3000/login.';
          broadcastState();
          sendResponse({ ok, error: lastError ?? undefined });
        });
      return true;
    }

    if (msg.type === 'LOGIN_WITH_PASSWORD') {
      ready
        .then(() => loginRemote(settings.apiBaseUrl, msg.email, msg.password))
        .then(async (session) => {
          settings = { ...settings, ...session };
          lastError = null;
          await persistPrefs();
          broadcastState();
          void triggerRescanOnActiveTab();
          sendResponse({ ok: true });
        })
        .catch((err: unknown) => {
          lastError = err instanceof Error ? err.message : 'Sign in failed';
          broadcastState();
          sendResponse({ ok: false, error: lastError });
        });
      return true;
    }

    if (msg.type === 'GET_STATE') {
      ready.then(() => sendResponse({ state: getPanelState() }));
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
        lastError = null;
        await persistPrefs();
        broadcastState();
        sendResponse({ ok: true });
      });
      return true;
    }

    if (msg.type === 'DISMISS_DRAFT') {
      ready.then(() => {
        const target = queue.find((q) => q.item.id === msg.itemId);
        queue = queue.filter((q) => q.item.id !== msg.itemId);
        if (target) {
          void logActionRemote(
            {
              platform: target.item.platform,
              itemId: target.item.id,
              itemUrl: target.item.url,
              isDM: target.item.isDM,
              relevanceScore: target.draft.score,
              mode: 'copilot',
              status: 'dismissed',
              draftText: target.draft.draftText,
              searchUsed: (target.draft.searchCitations?.length ?? 0) > 0,
              visionUsed: target.item.media.length > 0,
            },
            settings,
          );
        }
        broadcastState();
        sendResponse({ ok: true });
      });
      return true;
    }

    if (msg.type === 'APPROVE_DRAFT') {
      ready.then(async () => {
        const entry = queue.find((q) => q.item.id === msg.itemId);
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

        // Only if the post scrolled out of the feed DOM, navigate the SAME tab (never open new tabs)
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
          queue = queue.filter((q) => q.item.id !== msg.itemId);
          if (entry) {
            const edited = msg.finalText.trim() !== entry.draft.draftText.trim();
            void logActionRemote(
              {
                platform: entry.item.platform,
                itemId: entry.item.id,
                itemUrl: entry.item.url,
                isDM: entry.item.isDM,
                relevanceScore: entry.draft.score,
                mode: 'copilot',
                status: edited ? 'edited_and_approved' : 'approved',
                draftText: entry.draft.draftText,
                finalText: msg.finalText,
                searchUsed: (entry.draft.searchCitations?.length ?? 0) > 0,
                visionUsed: entry.item.media.length > 0,
              },
              settings,
            );
          }
          broadcastState();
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
