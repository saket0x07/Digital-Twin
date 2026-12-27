// Lightweight bridge allowing localhost:3000/dashboard to post replies directly
// via the Digital Twin Chrome extension without opening visible tabs.
window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const data = event.data as {
    source?: string;
    type?: string;
    requestId?: string;
    platform?: 'x' | 'linkedin';
    itemId?: string;
    itemUrl?: string;
    finalText?: string;
  } | null;
  if (!data || data.source !== 'dt-dashboard') return;

  if (data.type === 'DT_BRIDGE_PING') {
    window.postMessage({ source: 'dt-extension', type: 'DT_BRIDGE_PONG' }, '*');
    return;
  }

  if (data.type === 'DT_POST_FROM_DASHBOARD' && data.requestId && data.finalText) {
    chrome.runtime.sendMessage(
      {
        type: 'POST_FROM_DASHBOARD',
        platform: data.platform ?? 'x',
        itemId: data.itemId ?? '',
        itemUrl: data.itemUrl ?? '',
        finalText: data.finalText,
      },
      (res: { ok?: boolean; error?: string } | undefined) => {
        window.postMessage(
          {
            source: 'dt-extension',
            type: 'DT_POST_RESULT',
            requestId: data.requestId,
            ok: Boolean(res?.ok),
            error: res?.error,
          },
          '*',
        );
      },
    );
  }
});
