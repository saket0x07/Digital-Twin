import type { PlatformAdapter } from '@digital-twin/shared';
import { LinkedInAdapter } from '../adapters/linkedin-adapter.ts';
import { XAdapter } from '../adapters/x-adapter.ts';
import type { ActionResponse, ExtensionMessage } from '../shared/messages.ts';

const g = globalThis as unknown as { __dtContentInitialized?: boolean };
const xAdapter = new XAdapter();
const linkedInAdapter = new LinkedInAdapter();
const adapters: PlatformAdapter[] = [xAdapter, linkedInAdapter];
const activeAdapter = adapters.find((a) => a.matchesHost(window.location.hostname));

if (activeAdapter && !g.__dtContentInitialized) {
  g.__dtContentInitialized = true;

  activeAdapter.observeViewport((items) => {
    const msg: ExtensionMessage = { type: 'ITEMS_OBSERVED', items };
    chrome.runtime.sendMessage(msg).catch(() => {});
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
            .sendMessage({ type: 'ITEMS_OBSERVED', items, force: true } satisfies ExtensionMessage)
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
