import { Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { DEFAULT_WEB_URL } from '../background/api-client.ts';
import type { ActionResponse, ExtensionMessage, PanelState, QueuedDraft } from '../shared/messages.ts';

const EMPTY_QUEUE: QueuedDraft[] = [];
const EMPTY_IDS: string[] = [];

function positionsEqual(a: PositionedItem[], b: PositionedItem[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].id !== b[i].id ||
      a[i].top !== b[i].top ||
      a[i].left !== b[i].left ||
      a[i].width !== b[i].width ||
      a[i].pendingOnly !== b[i].pendingOnly ||
      a[i].entry !== b[i].entry
    ) {
      return false;
    }
  }
  return true;
}

class OverlayErrorBoundary extends Component<{ children: ReactNode }, { err: string | null }> {
  state = { err: null as string | null };
  static getDerivedStateFromError(error: Error) {
    return { err: error.message || 'Overlay render error' };
  }
  render() {
    if (this.state.err) {
      const stale = /context invalidated/i.test(this.state.err);
      return (
        <div className="dt-hud-wrap">
          <div className="dt-hud">
            <span className="dt-dot dt-dot--err" />
            <span>
              {stale ? 'Extension reloaded — refresh this page' : `Overlay error: ${this.state.err}`}
            </span>
            {stale && (
              <button className="dt-btn dt-btn-primary" onClick={() => window.location.reload()}>
                Refresh
              </button>
            )}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

interface OverlayAppProps {
  getVisibleElements: () => Map<string, HTMLElement>;
  onHoverItem: (itemId: string | null) => void;
  onVisibilityChange: (visible: boolean, dimSidebar: boolean, hasCards: boolean) => void;
}

interface PositionedItem {
  id: string;
  entry?: QueuedDraft;
  pendingOnly: boolean;
  top: number;
  left: number;
  width: number;
}

function getColumnAnchor(domMap: Map<string, HTMLElement>): { left: number; width: number } {
  const vw = window.innerWidth;
  const firstEl = domMap.values().next().value as HTMLElement | undefined;
  const primaryCol =
    firstEl ??
    document.querySelector<HTMLElement>(
      '[data-testid="primaryColumn"], main[role="main"], .scaffold-layout__main',
    );
  if (primaryCol) {
    const rect = primaryCol.getBoundingClientRect();
    const availRight = vw - rect.right - 20;
    if (availRight >= 270) {
      return {
        left: Math.round(rect.right + 14),
        width: Math.min(340, Math.round(availRight)),
      };
    }
  }
  const width = Math.min(320, Math.max(255, Math.round(vw * 0.31)));
  return { left: Math.max(12, vw - width - 14), width };
}

export function OverlayApp(props: OverlayAppProps) {
  return (
    <OverlayErrorBoundary>
      <OverlayAppInner {...props} />
    </OverlayErrorBoundary>
  );
}

function OverlayAppInner({
  getVisibleElements,
  onHoverItem,
  onVisibilityChange,
}: OverlayAppProps) {
  const [panel, setPanel] = useState<PanelState | null>(null);
  const [showDrawer, setShowDrawer] = useState(false);
  const [showQueueDrop, setShowQueueDrop] = useState(false);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [whyOpen, setWhyOpen] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [regenId, setRegenId] = useState<string | null>(null);
  const [errorById, setErrorById] = useState<Record<string, string>>({});
  const [positions, setPositions] = useState<PositionedItem[]>([]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [hudPos, setHudPos] = useState<{ x: number; y: number } | null>(null);
  const [cardOffsets, setCardOffsets] = useState<Record<string, { dx: number; dy: number }>>({});
  const [overlayTheme, setOverlayTheme] = useState<'dark' | 'light'>('dark');
  const [llmStatusChecked, setLlmStatusChecked] = useState(false);

  const hudWrapRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const rafRef = useRef<number | null>(null);

  const routeKey = `${window.location.hostname}${window.location.pathname}`;

  useEffect(() => {
    try {
      chrome.storage?.local?.get(['dt_hud_pos', 'dt_hud_theme'], (res) => {
        const saved = res?.dt_hud_pos as { x?: number; y?: number } | undefined;
        if (saved && typeof saved.x === 'number' && typeof saved.y === 'number') {
          setHudPos({
            x: Math.max(8, Math.min(window.innerWidth - 120, saved.x)),
            y: Math.max(8, Math.min(window.innerHeight - 60, saved.y)),
          });
        }
        if (res?.dt_hud_theme === 'light' || res?.dt_hud_theme === 'dark') {
          setOverlayTheme(res.dt_hud_theme);
        }
      });
    } catch {
      // ignore storage unavailable in JSDOM
    }
  }, []);

  const toggleOverlayTheme = () => {
    setOverlayTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      try {
        chrome.storage?.local?.set({ dt_hud_theme: next });
      } catch {
        // ignore
      }
      return next;
    });
  };

  useEffect(() => {
    const clampHud = () => {
      setHudPos((prev) => {
        if (!prev || !hudWrapRef.current) return prev;
        const rect = hudWrapRef.current.getBoundingClientRect();
        const nx = Math.max(8, Math.min(window.innerWidth - rect.width - 8, prev.x));
        const ny = Math.max(8, Math.min(window.innerHeight - rect.height - 8, prev.y));
        return nx === prev.x && ny === prev.y ? prev : { x: nx, y: ny };
      });
    };
    window.addEventListener('resize', clampHud);
    return () => window.removeEventListener('resize', clampHud);
  }, []);

  const startHudDrag = (e: React.PointerEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, select, textarea, a, label')) return;
    const wrap = hudWrapRef.current;
    if (!wrap) return;
    e.preventDefault();
    const rect = wrap.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = rect.left;
    const origY = rect.top;
    let latest = { x: origX, y: origY };

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const curRect = wrap.getBoundingClientRect();
      latest = {
        x: Math.round(Math.max(8, Math.min(window.innerWidth - curRect.width - 8, origX + dx))),
        y: Math.round(Math.max(8, Math.min(window.innerHeight - curRect.height - 8, origY + dy))),
      };
      setHudPos(latest);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      try {
        chrome.storage?.local?.set({ dt_hud_pos: latest });
      } catch {
        // ignore
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const resetHudPos = () => {
    setHudPos(null);
    try {
      chrome.storage?.local?.remove('dt_hud_pos');
    } catch {
      // ignore
    }
  };

  const startCardDrag = (itemId: string, e: React.PointerEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, select, textarea, a')) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const base = cardOffsets[itemId] ?? { dx: 0, dy: 0 };

    const onMove = (ev: PointerEvent) => {
      setCardOffsets((prev) => ({
        ...prev,
        [itemId]: {
          dx: base.dx + (ev.clientX - startX),
          dy: base.dy + (ev.clientY - startY),
        },
      }));
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  useEffect(() => {
    chrome.runtime.sendMessage({ type: 'GET_STATE', routeKey } satisfies ExtensionMessage, (res) => {
      if (res?.state) setPanel(res.state as PanelState);
    });

    const onMsg = (msg: ExtensionMessage) => {
      if (msg.type === 'OVERLAY_STATE_SYNC' || msg.type === 'STATE_UPDATED') {
        setPanel(msg.state);
      } else if (msg.type === 'TOGGLE_OVERLAY') {
        setPanel((prev) => {
          const nextEnabled = msg.enabled ?? !(prev?.ui?.overlayEnabled ?? true);
          chrome.runtime.sendMessage({
            type: 'UPDATE_SETTINGS',
            ui: { overlayEnabled: nextEnabled },
          } satisfies ExtensionMessage);
          return prev ? { ...prev, ui: { overlayEnabled: nextEnabled, dimSidebar: prev.ui?.dimSidebar ?? true } } : prev;
        });
      }
    };
    chrome.runtime.onMessage.addListener(onMsg);
    return () => chrome.runtime.onMessage.removeListener(onMsg);
  }, [routeKey]);

  const overlayEnabled = panel?.ui?.overlayEnabled ?? true;
  const dimSidebar = panel?.ui?.dimSidebar ?? true;
  const queue = panel?.queue ?? EMPTY_QUEUE;
  const pendingIds = panel?.pendingIds ?? EMPTY_IDS;
  const pendingMeta = panel?.pendingMeta ?? {};
  const streamingDrafts = panel?.streamingDrafts ?? {};
  const activeStreamId = Object.keys(streamingDrafts)[0] ?? pendingIds[0] ?? null;
  const activeTarget = activeStreamId ? pendingMeta[activeStreamId] : undefined;
  const activeLabel = activeTarget?.handle || activeTarget?.author || '';

  const recomputePositions = () => {
    if (!overlayEnabled) {
      setPositions((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    const domMap = getVisibleElements();
    const { left, width } = getColumnAnchor(domMap);
    const byId = new Map(queue.map((q) => [q.item.id, q]));
    const pendingSet = new Set(pendingIds);
    const vh = window.innerHeight;

    interface RawMatch {
      id: string;
      entry?: QueuedDraft;
      pendingOnly: boolean;
      rectTop: number;
    }

    const matched: RawMatch[] = [];
    for (const [id, el] of domMap.entries()) {
      const entry = byId.get(id);
      const isPending = pendingSet.has(id);
      if (!entry && !isPending) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.bottom < 45 || rect.top > vh - 30) continue;
      matched.push({
        id,
        entry,
        pendingOnly: !entry && isPending,
        rectTop: Math.max(54, rect.top),
      });
    }

    matched.sort((a, b) => a.rectTop - b.rectTop);

    const laidOut: PositionedItem[] = [];
    let minNextTop = 54;
    for (const m of matched) {
      const top = Math.max(m.rectTop, minNextTop);
      if (top > vh - 40) break;
      const measuredHeight = cardRefs.current.get(m.id)?.offsetHeight ?? (m.pendingOnly ? 58 : 168);
      laidOut.push({
        id: m.id,
        entry: m.entry,
        pendingOnly: m.pendingOnly,
        top: Math.round(top),
        left,
        width,
      });
      minNextTop = top + measuredHeight + 10;
    }

    setPositions((prev) => (positionsEqual(prev, laidOut) ? prev : laidOut));
  };

  const recomputeRef = useRef(recomputePositions);
  recomputeRef.current = recomputePositions;

  useLayoutEffect(() => {
    recomputeRef.current();
  }, [queue, pendingIds, streamingDrafts, overlayEnabled, edits, whyOpen]);

  // Highlight the exact tweet currently being drafted/streamed on the timeline
  useEffect(() => {
    if (!overlayEnabled || !activeStreamId) {
      onHoverItem(null);
      return;
    }
    onHoverItem(activeStreamId);
    return () => onHoverItem(null);
  }, [overlayEnabled, activeStreamId]);

  useEffect(() => {
    const schedule = () => {
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        recomputeRef.current();
      });
    };

    window.addEventListener('scroll', schedule, { passive: true, capture: true });
    window.addEventListener('resize', schedule, { passive: true });
    const observer = new MutationObserver(schedule);
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
    const interval = window.setInterval(schedule, 650);

    return () => {
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      observer.disconnect();
      window.clearInterval(interval);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  useEffect(() => {
    onVisibilityChange(overlayEnabled, dimSidebar, positions.length > 0);
  }, [overlayEnabled, dimSidebar, positions.length, onVisibilityChange]);

  const handleAction = (entry: QueuedDraft, submit: boolean) => {
    const finalText = edits[entry.item.id] ?? entry.draft.draftText;
    setBusyId(entry.item.id);
    setErrorById((prev) => ({ ...prev, [entry.item.id]: '' }));

    chrome.runtime.sendMessage(
      {
        type: 'APPROVE_DRAFT',
        itemId: entry.item.id,
        finalText,
        submit,
      } satisfies ExtensionMessage,
      (res: ActionResponse | undefined) => {
        setBusyId(null);
        if (!res?.ok) {
          setErrorById((prev) => ({
            ...prev,
            [entry.item.id]: res?.error ?? 'Could not inject reply in DOM',
          }));
        }
      },
    );
  };

  const handleRegenerate = (entry: QueuedDraft) => {
    setRegenId(entry.item.id);
    setErrorById((prev) => ({ ...prev, [entry.item.id]: '' }));
    chrome.runtime.sendMessage(
      {
        type: 'REGENERATE_DRAFT',
        item: entry.item,
        toneHint: 'sharper and more specific to the core point',
      } satisfies ExtensionMessage,
      (res: ActionResponse | undefined) => {
        setRegenId(null);
        if (res?.ok) {
          setEdits((prev) => {
            const copy = { ...prev };
            delete copy[entry.item.id];
            return copy;
          });
        } else {
          setErrorById((prev) => ({
            ...prev,
            [entry.item.id]: res?.error ?? 'Could not regenerate draft',
          }));
        }
      },
    );
  };

  const handleDismiss = (itemId: string) => {
    chrome.runtime.sendMessage({ type: 'DISMISS_DRAFT', itemId } satisfies ExtensionMessage);
  };

  const handleRescan = () => {
    chrome.runtime.sendMessage({ type: 'RESCAN_PAGE' } satisfies ExtensionMessage);
  };

  const updateSettings = (patch: Extract<ExtensionMessage, { type: 'UPDATE_SETTINGS' }>) => {
    chrome.runtime.sendMessage(patch satisfies ExtensionMessage);
  };

  useEffect(() => {
    if (showDrawer) {
      setLlmStatusChecked(false);
      chrome.runtime.sendMessage(
        { type: 'REFRESH_LLM_STATUS' } satisfies ExtensionMessage,
        () => setLlmStatusChecked(true),
      );
    }
  }, [showDrawer]);

  const activeProvider = panel?.settings.llmProvider ?? 'local';
  const llmStatus = panel?.llmStatus ?? null;

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    chrome.runtime.sendMessage(
      { type: 'LOGIN_WITH_PASSWORD', email, password } satisfies ExtensionMessage,
      () => {
        setAuthBusy(false);
        setPassword('');
      },
    );
  };

  const needsReauth = Boolean(panel?.lastError && /401|expired|token/i.test(panel.lastError));
  const totalTracked = pendingIds.length + queue.length;

  const jumpToTweet = (itemId: string, fallbackUrl?: string) => {
    const domMap = getVisibleElements();
    const el = domMap.get(itemId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      onHoverItem(itemId);
      if (!overlayEnabled) {
        updateSettings({ type: 'UPDATE_SETTINGS', ui: { overlayEnabled: true } });
      }
      return;
    }
    if (fallbackUrl) {
      window.open(fallbackUrl, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div className={`dt-layer ${overlayTheme === 'light' ? 'dt-theme-light' : ''}`}>
      {overlayEnabled &&
        positions.map((pos) => {
          if (pos.pendingOnly || !pos.entry) {
            const streamingText = streamingDrafts[pos.id] ?? '';
            const meta = pendingMeta[pos.id];
            const who = meta?.handle || meta?.author || '';
            return (
              <div
                key={`pending-${pos.id}`}
                ref={(el) => {
                  if (el) cardRefs.current.set(pos.id, el);
                  else cardRefs.current.delete(pos.id);
                }}
                className="dt-card dt-card--high"
                style={{ top: pos.top, left: pos.left, width: pos.width }}
              >
                {streamingText ? (
                  <>
                    <div className="dt-card-head">
                      <div className="dt-author-wrap">
                        <span className="dt-live-badge">
                          <span className="dt-live-dot" />
                          Streaming
                        </span>
                        {who && <span className="dt-handle">{who}</span>}
                      </div>
                      <span className="dt-count">{streamingText.length}c</span>
                    </div>
                    <div className="dt-stream-box">
                      {streamingText}
                      <span className="dt-cursor" aria-hidden="true" />
                    </div>
                    <div className="dt-foot">
                      <span className="dt-count">Generating live…</span>
                      <div className="dt-btns">
                        <button className="dt-btn dt-btn-primary" disabled>
                          Send
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="dt-shimmer">
                    {who ? `Drafting reply for ${who}...` : 'Drafting accurate reply...'}
                  </div>
                )}
              </div>
            );
          }

          const entry = pos.entry;
          const text = edits[entry.item.id] ?? entry.draft.draftText;
          const isHigh = entry.draft.score >= 7;
          const overXLimit = entry.item.platform === 'x' && !entry.item.isDM && text.length > 200;
          const err = errorById[entry.item.id];
          const isWhy = Boolean(whyOpen[entry.item.id]);
          const offset = cardOffsets[entry.item.id] ?? { dx: 0, dy: 0 };

          return (
            <div
              key={entry.item.id}
              ref={(el) => {
                if (el) cardRefs.current.set(entry.item.id, el);
                else cardRefs.current.delete(entry.item.id);
              }}
              className={`dt-card ${isHigh ? 'dt-card--high' : ''}`}
              style={{
                top: Math.max(8, pos.top + offset.dy),
                left: Math.max(8, pos.left + offset.dx),
                width: pos.width,
              }}
              onMouseEnter={() => onHoverItem(entry.item.id)}
              onMouseLeave={() => onHoverItem(null)}
            >
              <div
                className="dt-card-head"
                title="Drag card (double-click to snap back)"
                onPointerDown={(e) => startCardDrag(entry.item.id, e)}
                onDoubleClick={() =>
                  setCardOffsets((prev) => {
                    const copy = { ...prev };
                    delete copy[entry.item.id];
                    return copy;
                  })
                }
              >
                <div className="dt-author-wrap">
                  <span className={`dt-score ${isHigh ? 'dt-score--high' : ''}`}>
                    {entry.draft.score}/10
                  </span>
                  <span className="dt-handle">
                    {entry.item.authorHandle || entry.item.author}
                  </span>
                  {entry.item.threadContext && entry.item.threadContext.length > 0 && (
                    <span className="dt-tag">Thread</span>
                  )}
                </div>

                <div className="dt-head-actions">
                  <button
                    className="dt-icon-btn"
                    title="Regenerate reply"
                    disabled={regenId === entry.item.id}
                    onClick={() => handleRegenerate(entry)}
                  >
                    ↻
                  </button>
                  <button
                    className="dt-icon-btn"
                    title="Skip this post"
                    onClick={() => handleDismiss(entry.item.id)}
                  >
                    ✕
                  </button>
                </div>
              </div>

              <textarea
                className="dt-textarea"
                rows={3}
                value={text}
                onChange={(e) =>
                  setEdits((prev) => ({ ...prev, [entry.item.id]: e.target.value }))
                }
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    handleAction(entry, true);
                  }
                }}
              />

              {isWhy && (
                <div className="dt-why-box">
                  {entry.draft.summaryBullets && (
                    <ul>
                      {entry.draft.summaryBullets.map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  )}
                  {entry.draft.searchCitations && entry.draft.searchCitations.length > 0 && (
                    <div style={{ marginTop: 4 }}>
                      {entry.draft.searchCitations.map((c, i) => (
                        <a key={i} href={c.url} target="_blank" rel="noreferrer">
                          {c.title || c.url}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="dt-foot">
                <div className="dt-meta-left">
                  <span className={`dt-count ${overXLimit ? 'dt-count--warn' : ''}`}>
                    {text.length}
                    {entry.item.platform === 'x' && !entry.item.isDM ? '/200' : 'c'}
                  </span>
                  {(entry.draft.summaryBullets ||
                    (entry.draft.searchCitations?.length ?? 0) > 0) && (
                    <button
                      className="dt-why-btn"
                      onClick={() =>
                        setWhyOpen((prev) => ({ ...prev, [entry.item.id]: !isWhy }))
                      }
                    >
                      {isWhy ? 'Hide why' : 'Why'}
                    </button>
                  )}
                </div>

                <div className="dt-btns">
                  <button
                    className="dt-btn"
                    disabled={busyId === entry.item.id}
                    onClick={() => handleAction(entry, false)}
                  >
                    Insert
                  </button>
                  <button
                    className="dt-btn dt-btn-primary"
                    disabled={busyId === entry.item.id || !text.trim()}
                    onClick={() => handleAction(entry, true)}
                  >
                    {busyId === entry.item.id ? 'Posting...' : 'Post ↵'}
                  </button>
                </div>
              </div>

              {err && <div className="dt-err">{err}</div>}
            </div>
          );
        })}

      <div
        ref={hudWrapRef}
        className={`dt-hud-wrap ${hudPos && hudPos.y < window.innerHeight * 0.42 ? 'dt-hud-wrap--below' : ''}`}
        style={
          hudPos
            ? {
                left: hudPos.x,
                top: hudPos.y,
                right: 'auto',
                bottom: 'auto',
                alignItems: hudPos.x < window.innerWidth * 0.4 ? 'flex-start' : 'flex-end',
              }
            : undefined
        }
      >
        {(showDrawer || needsReauth) && panel && (
          <div className="dt-drawer">
            <div
              className="dt-row"
              style={{ cursor: 'grab' }}
              title="Drag assistant (double-click grip to reset)"
              onPointerDown={startHudDrag}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <span className="dt-drag-grip" onDoubleClick={resetHudPos}>
                  ⋮⋮
                </span>
                <strong className="dt-drawer-title">Digital Twin</strong>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  className="dt-why-btn"
                  title="Switch Light / Dark editorial theme"
                  onClick={toggleOverlayTheme}
                >
                  {overlayTheme === 'dark' ? 'Light' : 'Dark'}
                </button>
                {hudPos && (
                  <button
                    type="button"
                    className="dt-why-btn"
                    title="Snap back to bottom-right"
                    onClick={resetHudPos}
                  >
                    Reset
                  </button>
                )}
                <a
                  className="dt-link"
                  href={`${DEFAULT_WEB_URL}/dashboard`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Dashboard ↗
                </a>
              </div>
            </div>

            {panel.lastError && <div className="dt-err">{panel.lastError}</div>}

            {(needsReauth || !panel.settings.authToken) && (
              <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ color: '#94a3b8', fontSize: 11 }}>
                  {needsReauth ? 'Session expired — sign in once:' : 'Sign in to save & use your RAG profile:'}
                </div>
                <input
                  type="email"
                  className="dt-input"
                  placeholder="Email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
                <input
                  type="password"
                  className="dt-input"
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <button type="submit" className="dt-btn dt-btn-primary" disabled={authBusy}>
                  {authBusy ? 'Signing in...' : 'Sign In & Rescan'}
                </button>
              </form>
            )}

            <label className="dt-label">
              Relevance Threshold
              <select
                className="dt-select"
                value={panel.settings.minScore}
                onChange={(e) =>
                  updateSettings({
                    type: 'UPDATE_SETTINGS',
                    settings: { minScore: Number(e.target.value) },
                  })
                }
              >
                <option value={1}>Every Post (1+/10)</option>
                <option value={4}>Relevant Posts (4+/10)</option>
                <option value={7}>High-Signal Only (7+/10)</option>
              </select>
            </label>

            <label className="dt-row" style={{ cursor: 'pointer', color: '#cbd5e1' }}>
              <span>Dim X right sidebar (Focus Mode)</span>
              <input
                type="checkbox"
                checked={dimSidebar}
                onChange={(e) =>
                  updateSettings({
                    type: 'UPDATE_SETTINGS',
                    ui: { dimSidebar: e.target.checked },
                  })
                }
              />
            </label>

            <label className="dt-label">
              AI Engine / Provider
              <select
                className="dt-select"
                value={activeProvider}
                onChange={(e) =>
                  updateSettings({
                    type: 'UPDATE_SETTINGS',
                    settings: {
                      llmProvider: e.target.value as 'local' | 'auto' | 'openrouter',
                    },
                  })
                }
              >
                <option value="local">Local (Qwen 2.5 1.5B · Free &amp; Fast)</option>
                <option value="auto">Auto (Local first, OpenRouter fallback)</option>
                <option value="openrouter">OpenRouter (Cloud / BYOK)</option>
              </select>
              <span
                style={{
                  fontSize: 11,
                  color: llmStatus?.localAvailable ? '#86efac' : '#9e9e9e',
                  marginTop: 4,
                  display: 'block',
                }}
              >
                {llmStatus === null
                  ? llmStatusChecked
                    ? '○ Could not reach API /api/config/llm'
                    : 'Checking local LLM status...'
                  : llmStatus.localAvailable
                    ? `● Local ready: ${llmStatus.localModel}${llmStatus.localLatencyMs !== null ? ` (${llmStatus.localLatencyMs}ms)` : ''}`
                    : '○ Local offline — run bash scripts/start-local-llm.sh'}
              </span>
            </label>

            {activeProvider !== 'local' && (
              <label className="dt-label">
                Personal OpenRouter Key (optional BYOK)
                <input
                  type="password"
                  className="dt-input"
                  placeholder="sk-or-v1-... (uses team host if blank)"
                  value={panel.settings.openRouterKey ?? ''}
                  onChange={(e) =>
                    updateSettings({
                      type: 'UPDATE_SETTINGS',
                      settings: { openRouterKey: e.target.value },
                    })
                  }
                />
              </label>
            )}

            <div className="dt-row">
              <button
                className="dt-btn"
                onClick={() =>
                  chrome.runtime.sendMessage({ type: 'SYNC_SESSION' } satisfies ExtensionMessage)
                }
              >
                Sync Session
              </button>
              <span style={{ color: '#8f9bb3', fontSize: 11 }}>
                {panel.budget.count}/{panel.autopilot.dailyCap} auto · Alt+D
              </span>
            </div>
          </div>
        )}

        {showQueueDrop && (
          <div className="dt-drawer dt-queue-drop">
            <div className="dt-row" style={{ marginBottom: 4 }}>
              <strong className="dt-drawer-title">
                Active Queue ({totalTracked})
              </strong>
              <button
                type="button"
                className="dt-why-btn"
                onClick={() => setShowQueueDrop(false)}
              >
                Close
              </button>
            </div>

            {totalTracked === 0 ? (
              <div className="dt-drop-empty">
                No posts drafted yet. Scroll X or click Scan.
              </div>
            ) : (
              <div className="dt-drop-list">
                {pendingIds.map((id) => {
                  const meta = pendingMeta[id];
                  const who = meta?.handle || meta?.author || id;
                  const sText = streamingDrafts[id] ?? '';
                  return (
                    <div
                      key={`q-pending-${id}`}
                      className="dt-drop-item dt-drop-item--live"
                      onClick={() => jumpToTweet(id)}
                      title="Click to jump to tweet"
                    >
                      <div className="dt-row">
                        <span className="dt-live-badge">
                          <span className="dt-live-dot" />
                          {sText ? 'Streaming' : 'Drafting'}
                        </span>
                        <span className="dt-handle">{who}</span>
                      </div>
                      <p className="dt-drop-preview">
                        {sText ? `${sText.slice(0, 120)}${sText.length > 120 ? '…' : ''}` : 'Generating reply…'}
                      </p>
                    </div>
                  );
                })}

                {queue.map((entry) => {
                  const draftTxt = edits[entry.item.id] ?? entry.draft.draftText;
                  const who = entry.item.authorHandle || entry.item.author;
                  return (
                    <div key={`q-ready-${entry.item.id}`} className="dt-drop-item">
                      <div
                        style={{ cursor: 'pointer' }}
                        onClick={() => jumpToTweet(entry.item.id, entry.item.url)}
                        title="Click to jump to tweet"
                      >
                        <div className="dt-row">
                          <span className={`dt-score ${entry.draft.score >= 7 ? 'dt-score--high' : ''}`}>
                            {entry.draft.score}/10
                          </span>
                          <span className="dt-handle">{who}</span>
                        </div>
                        <p className="dt-drop-preview">
                          {draftTxt.slice(0, 120)}
                          {draftTxt.length > 120 ? '…' : ''}
                        </p>
                      </div>
                      <div className="dt-row" style={{ marginTop: 4 }}>
                        <button
                          type="button"
                          className="dt-why-btn"
                          onClick={() => jumpToTweet(entry.item.id, entry.item.url)}
                        >
                          Jump ↗
                        </button>
                        <div className="dt-btns">
                          <button
                            type="button"
                            className="dt-btn"
                            onClick={() => handleDismiss(entry.item.id)}
                          >
                            Skip
                          </button>
                          <button
                            type="button"
                            className="dt-btn dt-btn-primary"
                            disabled={busyId === entry.item.id || !draftTxt.trim()}
                            onClick={() => handleAction(entry, true)}
                          >
                            {busyId === entry.item.id ? 'Posting…' : 'Post'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div
          className="dt-hud"
          title="Drag anywhere (double-click grip to reset)"
          onPointerDown={startHudDrag}
        >
          <span className="dt-drag-grip" onDoubleClick={resetHudPos}>
            ⋮⋮
          </span>
          <span
            className={`dt-dot ${
              panel?.lastError
                ? 'dt-dot--err'
                : panel?.scanning || pendingIds.length > 0
                  ? 'dt-dot--scan'
                  : ''
            }`}
          />
          <strong className="dt-hud-title">
            {panel?.scanning || pendingIds.length > 0
              ? activeLabel
                ? `Drafting ${activeLabel} (${pendingIds.length || 1})`
                : `Drafting (${pendingIds.length || queue.length})`
              : panel?.lastError
                ? 'Error (see ⚙)'
                : `${positions.length}/${queue.length} visible`}
          </strong>
          <button className="dt-btn dt-btn-primary" onClick={handleRescan}>
            Scan
          </button>
          <button
            className="dt-btn"
            onClick={() =>
              updateSettings({
                type: 'UPDATE_SETTINGS',
                ui: { overlayEnabled: !overlayEnabled },
              })
            }
          >
            {overlayEnabled ? 'Hide' : 'Show'}
          </button>
          <button
            className="dt-btn"
            title="Show all drafted & streaming posts"
            onClick={() => {
              setShowQueueDrop((v) => !v);
              setShowDrawer(false);
            }}
          >
            {showQueueDrop ? '▴' : '▾'} {totalTracked}
          </button>
          <button
            className="dt-btn"
            onClick={() => {
              setShowDrawer((v) => !v);
              setShowQueueDrop(false);
            }}
          >
            {showDrawer ? 'Close' : '⚙'}
          </button>
        </div>
      </div>
    </div>
  );
}
