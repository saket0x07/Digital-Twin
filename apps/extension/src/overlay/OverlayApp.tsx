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
      return (
        <div className="dt-hud-wrap">
          <div className="dt-hud">
            <span className="dt-dot dt-dot--err" />
            <span>Overlay error: {this.state.err}</span>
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
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [whyOpen, setWhyOpen] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [regenId, setRegenId] = useState<string | null>(null);
  const [errorById, setErrorById] = useState<Record<string, string>>({});
  const [positions, setPositions] = useState<PositionedItem[]>([]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const rafRef = useRef<number | null>(null);

  const routeKey = `${window.location.hostname}${window.location.pathname}`;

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
  }, [queue, pendingIds, overlayEnabled, edits, whyOpen]);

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

  return (
    <div className="dt-layer">
      {overlayEnabled &&
        positions.map((pos) => {
          if (pos.pendingOnly || !pos.entry) {
            return (
              <div
                key={`pending-${pos.id}`}
                ref={(el) => {
                  if (el) cardRefs.current.set(pos.id, el);
                  else cardRefs.current.delete(pos.id);
                }}
                className="dt-card"
                style={{ top: pos.top, left: pos.left, width: pos.width }}
              >
                <div className="dt-shimmer">Drafting accurate reply...</div>
              </div>
            );
          }

          const entry = pos.entry;
          const text = edits[entry.item.id] ?? entry.draft.draftText;
          const isHigh = entry.draft.score >= 7;
          const overXLimit = entry.item.platform === 'x' && !entry.item.isDM && text.length > 200;
          const err = errorById[entry.item.id];
          const isWhy = Boolean(whyOpen[entry.item.id]);

          return (
            <div
              key={entry.item.id}
              ref={(el) => {
                if (el) cardRefs.current.set(entry.item.id, el);
                else cardRefs.current.delete(entry.item.id);
              }}
              className={`dt-card ${isHigh ? 'dt-card--high' : ''}`}
              style={{ top: pos.top, left: pos.left, width: pos.width }}
              onMouseEnter={() => onHoverItem(entry.item.id)}
              onMouseLeave={() => onHoverItem(null)}
            >
              <div className="dt-card-head">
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

      <div className="dt-hud-wrap">
        {(showDrawer || needsReauth) && panel && (
          <div className="dt-drawer">
            <div className="dt-row">
              <strong>Digital Twin Copilot</strong>
              <a
                className="dt-link"
                href={`${DEFAULT_WEB_URL}/dashboard`}
                target="_blank"
                rel="noreferrer"
              >
                Profile Dashboard ↗
              </a>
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

        <div className="dt-hud">
          <span
            className={`dt-dot ${
              panel?.lastError
                ? 'dt-dot--err'
                : panel?.scanning || pendingIds.length > 0
                  ? 'dt-dot--scan'
                  : ''
            }`}
          />
          <strong>
            {panel?.scanning || pendingIds.length > 0
              ? `Drafting (${pendingIds.length || queue.length})`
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
          <button className="dt-btn" onClick={() => setShowDrawer((v) => !v)}>
            {showDrawer ? 'Close' : '⚙'}
          </button>
        </div>
      </div>
    </div>
  );
}
