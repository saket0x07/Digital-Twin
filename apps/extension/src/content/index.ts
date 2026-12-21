import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { PlatformAdapter } from '@digital-twin/shared';
import { LinkedInAdapter } from '../adapters/linkedin-adapter.ts';
import { XAdapter } from '../adapters/x-adapter.ts';
import { OverlayApp } from '../overlay/OverlayApp.tsx';
import { OVERLAY_STYLES } from '../overlay/overlay-styles.ts';
import type { ActionResponse, ExtensionMessage } from '../shared/messages.ts';

const g = globalThis as unknown as { __dtContentInitialized?: boolean };
const xAdapter = new XAdapter();
const linkedInAdapter = new LinkedInAdapter();
const adapters: PlatformAdapter[] = [xAdapter, linkedInAdapter];
const activeAdapter = adapters.find((a) => a.matchesHost(window.location.hostname));

function getRouteKey(): string {
  return `${window.location.hostname}${window.location.pathname}`;
}

function getVisibleElements(): Map<string, HTMLElement> {
  if (activeAdapter === xAdapter) return xAdapter.getVisibleElementMap(document);
  if (activeAdapter === linkedInAdapter) return linkedInAdapter.getVisibleElementMap(document);
  return new Map();
}

function syncSidebarDimming(active: boolean): void {
  const id = 'dt-sidebar-focus-style';
  let styleEl = document.getElementById(id) as HTMLStyleElement | null;
  if (active && window.location.hostname.includes('x.com')) {
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = id;
      styleEl.textContent = `
        [data-testid="sidebarColumn"], [aria-label="Trending"] {
          opacity: 0.14 !important;
          pointer-events: none !important;
          transition: opacity 0.2s ease !important;
        }
      `;
      document.head.appendChild(styleEl);
    }
  } else if (styleEl) {
    styleEl.remove();
  }
}

let highlightedEl: HTMLElement | null = null;
function highlightTweet(itemId: string | null): void {
  if (highlightedEl) {
    highlightedEl.style.outline = '';
    highlightedEl.style.outlineOffset = '';
    highlightedEl = null;
  }
  if (!itemId) return;
  const target = getVisibleElements().get(itemId);
  if (target) {
    target.style.outline = '1.5px solid rgba(59, 130, 246, 0.55)';
    target.style.outlineOffset = '2px';
    highlightedEl = target;
  }
}

function safeSend(msg: ExtensionMessage): void {
  try {
    const ret = chrome.runtime.sendMessage(msg) as unknown as Promise<unknown> | undefined;
    ret?.catch?.(() => {});
  } catch {
    // ignore disconnected extension context
  }
}

if (activeAdapter && !g.__dtContentInitialized) {
  g.__dtContentInitialized = true;

  let currentRoute = getRouteKey();
  const notifyRouteIfChanged = () => {
    const next = getRouteKey();
    if (next !== currentRoute) {
      currentRoute = next;
      safeSend({ type: 'ROUTE_CHANGED', routeKey: currentRoute });
      setTimeout(() => {
        const items = activeAdapter.scanNow?.() ?? [];
        if (items.length > 0) {
          safeSend({
            type: 'ITEMS_OBSERVED',
            items,
            routeKey: currentRoute,
          });
        }
      }, 600);
    }
  };

  window.addEventListener('popstate', notifyRouteIfChanged);
  window.setInterval(notifyRouteIfChanged, 500);

  // Mount Shadow DOM In-Page Overlay immediately before observer fires
  const host = document.createElement('div');
  host.id = 'digital-twin-overlay-root';
  const shadow = host.attachShadow({ mode: 'open' });
  const sheet = document.createElement('style');
  sheet.textContent = OVERLAY_STYLES;
  const mountNode = document.createElement('div');
  shadow.append(sheet, mountNode);
  const mountContainer = document.body ?? document.documentElement;
  mountContainer.appendChild(host);

  createRoot(mountNode).render(
    createElement(OverlayApp, {
      getVisibleElements,
      onHoverItem: highlightTweet,
      onVisibilityChange: (visible, dimSidebar, hasCards) => {
        syncSidebarDimming(visible && dimSidebar && hasCards);
      },
    }),
  );

  activeAdapter.observeViewport((items) => {
    notifyRouteIfChanged();
    safeSend({ type: 'ITEMS_OBSERVED', items, routeKey: currentRoute });
  });

  setTimeout(() => {
    const items = activeAdapter.scanNow?.() ?? [];
    if (items.length > 0) {
      safeSend({ type: 'ITEMS_OBSERVED', items, routeKey: currentRoute });
    }
  }, 500);

  window.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === 'd' || e.key === 'D')) {
      e.preventDefault();
      chrome.runtime.sendMessage({ type: 'GET_STATE', routeKey: currentRoute }, (res) => {
        const cur = res?.state?.ui?.overlayEnabled ?? true;
        chrome.runtime.sendMessage({
          type: 'UPDATE_SETTINGS',
          ui: { overlayEnabled: !cur },
        } satisfies ExtensionMessage);
      });
    }
  });

  chrome.runtime.onMessage.addListener(
    (msg: ExtensionMessage, _sender, sendResponse: (res: ActionResponse) => void) => {
      if (msg.type === 'APPLY_SELECTORS') {
        if (msg.selectors.x) xAdapter.updateSelectors(msg.selectors.x);
        if (msg.selectors.linkedin) linkedInAdapter.updateSelectors(msg.selectors.linkedin);
        sendResponse({ ok: true });
        return false;
      }

      if (msg.type === 'SCAN_VIEWPORT_NOW') {
        const items = activeAdapter.scanNow?.() ?? [];
        if (items.length > 0) {
          chrome.runtime
            .sendMessage({
              type: 'ITEMS_OBSERVED',
              items,
              routeKey: getRouteKey(),
              force: true,
            } satisfies ExtensionMessage)
            .catch(() => {});
        }
        const rawCount = document.querySelectorAll('article, [data-testid="tweet"], [role="article"]').length;
        sendResponse({
          ok: items.length > 0,
          error:
            items.length === 0
              ? `No posts found in viewport (domArticles=${rawCount}, host=${window.location.hostname})`
              : undefined,
        });
        return false;
      }

      if (msg.type !== 'INJECT_REPLY') return false;
      activeAdapter
        .injectReply(msg.itemId, msg.text, msg.simulateTyping ?? false, msg.submit ?? false)
        .then((ok) => {
          const adapterErr = (activeAdapter as { lastError?: string }).lastError;
          sendResponse(
            ok
              ? { ok: true }
              : { ok: false, error: adapterErr || 'Could not inject or click Send in page DOM' },
          );
        })
        .catch((err: unknown) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : 'Injection failed',
          }),
        );
      return true;
    },
  );
}
