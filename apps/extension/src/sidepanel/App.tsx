import { useEffect, useState } from 'react';
import { DEFAULT_WEB_URL } from '../background/api-client.ts';
import type { ActionResponse, ExtensionMessage, PanelState, QueuedDraft } from '../shared/messages.ts';

export function App() {
  const [panel, setPanel] = useState<PanelState | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [errorById, setErrorById] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    chrome.runtime.sendMessage({ type: 'GET_STATE' } satisfies ExtensionMessage, (res) => {
      if (res?.state) setPanel(res.state as PanelState);
    });

    const listener = (msg: ExtensionMessage) => {
      if (msg.type === 'STATE_UPDATED') setPanel(msg.state);
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

  const queue = panel?.queue ?? [];
  const autopilotOn = Boolean(panel?.autopilot.enabled && panel?.autopilot.consentAcceptedAt);
  const activeProvider = panel?.settings.llmProvider ?? 'local';
  const llmStatus = panel?.llmStatus ?? null;

  useEffect(() => {
    if (showSettings) {
      chrome.runtime.sendMessage({ type: 'REFRESH_LLM_STATUS' } satisfies ExtensionMessage);
    }
  }, [showSettings]);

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
            [entry.item.id]: res?.error ?? 'Could not inject reply',
          }));
        }
      },
    );
  };

  const handleDismiss = (itemId: string) => {
    chrome.runtime.sendMessage({ type: 'DISMISS_DRAFT', itemId } satisfies ExtensionMessage);
  };

  const handleScanFeed = () => {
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
    <main className="panel">
      <header className="header">
        <div>
          <strong>Digital Twin</strong>
          <div className="muted">
            {queue.length} queued · {panel?.budget.count ?? 0}/{panel?.autopilot.dailyCap ?? 12} auto
          </div>
        </div>
        <div className="actions">
          <button
            className="btn btn-primary"
            disabled={panel?.scanning}
            onClick={handleScanFeed}
          >
            {panel?.scanning ? 'Scanning...' : 'Scan Feed'}
          </button>
          <button className="btn" onClick={() => setShowSettings((v) => !v)}>
            {showSettings ? 'Close' : 'Settings'}
          </button>
        </div>
      </header>

      <div className="row-between">
        <span className="badge">{autopilotOn ? 'Guarded Autopilot' : 'Copilot Mode'}</span>
        <span className="muted">Filter: {panel?.settings.minScore ?? 1}+/10</span>
      </div>

      <div className="muted" style={{ fontSize: 11, background: '#111827', padding: '6px 8px', borderRadius: 6, border: '1px solid #232a3b' }}>
        Right-of-tweet overlay runs directly on X/LinkedIn. Refresh X once after reloading the extension and close this side panel to view full-width cards.
      </div>

      {panel?.lastError && <div className="err-text">{panel.lastError}</div>}

      {needsReauth && (
        <section className="card">
          <strong>Session Expired — Sign In Once (Auto-Refreshes)</strong>
          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <input
              type="email"
              className="input-field"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <input
              type="password"
              className="input-field"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <button type="submit" className="btn btn-primary" disabled={authBusy}>
              {authBusy ? 'Signing in...' : 'Sign In & Scan Feed'}
            </button>
          </form>
        </section>
      )}

      {showSettings && panel && (
        <section className="card">
          <div className="row-between">
            <strong>Settings</strong>
            <a href={`${DEFAULT_WEB_URL}/dashboard`} target="_blank" rel="noreferrer">
              Open Dashboard →
            </a>
          </div>
          <label className="muted">
            Feed Suggestion Threshold
            <select
              className="input-field"
              value={panel.settings.minScore}
              onChange={(e) =>
                updateSettings({
                  type: 'UPDATE_SETTINGS',
                  settings: { minScore: Number(e.target.value) },
                })
              }
            >
              <option value={1}>Every Tweet / Post (1+/10)</option>
              <option value={4}>Relevant Posts (4+/10)</option>
              <option value={7}>High-Signal Only (7+/10)</option>
            </select>
          </label>
          <label className="muted">
            AI Engine / Provider
            <select
              className="input-field"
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
              className="muted"
              style={{
                display: 'block',
                fontSize: 11,
                marginTop: 4,
                color: llmStatus?.localAvailable ? '#86efac' : undefined,
              }}
            >
              {llmStatus === null
                ? 'Checking local LLM status...'
                : llmStatus.localAvailable
                  ? `● Local ready: ${llmStatus.localModel}${llmStatus.localLatencyMs !== null ? ` (${llmStatus.localLatencyMs}ms)` : ''}`
                  : '○ Local offline — run ./scripts/start-local-llm.sh'}
            </span>
          </label>
          {activeProvider !== 'local' && (
            <label className="muted">
              Personal OpenRouter Key (optional BYOK)
              <input
                type="password"
                className="input-field"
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
          <button
            className="btn"
            onClick={() => chrome.runtime.sendMessage({ type: 'SYNC_SESSION' } satisfies ExtensionMessage)}
          >
            Sync Session from Dashboard
          </button>
          <label className="muted" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              type="checkbox"
              checked={Boolean(panel.autopilot.consentAcceptedAt)}
              onChange={(e) =>
                updateSettings({
                  type: 'UPDATE_SETTINGS',
                  autopilot: {
                    consentAcceptedAt: e.target.checked ? new Date().toISOString() : undefined,
                    enabled: e.target.checked ? panel.autopilot.enabled : false,
                  },
                })
              }
            />
            Accept Autopilot consent waiver (≥9/10 only, 45–180s jitter)
          </label>
          {panel.autopilot.consentAcceptedAt && (
            <label className="muted" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                type="checkbox"
                checked={panel.autopilot.enabled}
                onChange={(e) =>
                  updateSettings({
                    type: 'UPDATE_SETTINGS',
                    autopilot: { enabled: e.target.checked },
                  })
                }
              />
              Enable Guarded Autopilot
            </label>
          )}
          <details>
            <summary className="muted" style={{ cursor: 'pointer' }}>
              Advanced (Server URL / Raw Token)
            </summary>
            <label className="muted">
              Backend API URL
              <input
                className="input-field"
                value={panel.settings.apiBaseUrl}
                onChange={(e) =>
                  updateSettings({
                    type: 'UPDATE_SETTINGS',
                    settings: { apiBaseUrl: e.target.value },
                  })
                }
              />
            </label>
            <label className="muted">
              Bearer / Sync Token
              <input
                type="password"
                className="input-field"
                value={panel.settings.authToken}
                onChange={(e) =>
                  updateSettings({
                    type: 'UPDATE_SETTINGS',
                    settings: { authToken: e.target.value },
                  })
                }
              />
            </label>
          </details>
        </section>
      )}

      {queue.length === 0 ? (
        <section className="card">
          <div>{panel?.scanning ? 'Drafting suggestions for your feed...' : 'Queue is clear.'}</div>
          <div className="muted">
            Click <strong>Scan Feed</strong> above (or scroll X / LinkedIn) to generate 1-click comment suggestions.
          </div>
        </section>
      ) : (
        queue.map((entry) => {
          const text = edits[entry.item.id] ?? entry.draft.draftText;
          const overXLimit = entry.item.platform === 'x' && !entry.item.isDM && text.length > 200;
          const err = errorById[entry.item.id];

          return (
            <article key={entry.item.id} className="card">
              <div className="row-between">
                <a
                  href={entry.item.url}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: 'inherit', fontWeight: 700, textDecoration: 'underline' }}
                >
                  {entry.item.author} {entry.item.authorHandle ? `(${entry.item.authorHandle})` : ''}
                </a>
                <span className="badge">
                  {entry.item.isDM ? 'DM' : entry.item.platform.toUpperCase()} · {entry.draft.score}/10
                </span>
              </div>

              <div className="muted">{entry.item.text.slice(0, 160)}</div>

              {entry.draft.summaryBullets && (
                <ul className="summary-list">
                  {entry.draft.summaryBullets.map((b, idx) => (
                    <li key={idx}>{b}</li>
                  ))}
                </ul>
              )}

              {entry.draft.searchCitations && entry.draft.searchCitations.length > 0 && (
                <div className="muted">
                  Grounded:{' '}
                  {entry.draft.searchCitations.map((c, idx) => (
                    <a key={idx} href={c.url} target="_blank" rel="noreferrer" style={{ marginRight: 6 }}>
                      {c.title || c.url}
                    </a>
                  ))}
                </div>
              )}

              <textarea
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

              <div className="row-between">
                <span className={overXLimit ? 'warn-text' : 'muted'}>
                  {text.length} chars {overXLimit ? '(over 200 X target)' : ''}
                </span>
                <div className="actions">
                  <button className="btn" onClick={() => handleDismiss(entry.item.id)}>
                    Skip
                  </button>
                  <button
                    className="btn"
                    disabled={busyId === entry.item.id}
                    onClick={() => handleAction(entry, false)}
                  >
                    Insert
                  </button>
                  <button
                    className="btn btn-primary"
                    disabled={busyId === entry.item.id}
                    onClick={() => handleAction(entry, true)}
                  >
                    {busyId === entry.item.id ? 'Sending...' : 'Send Comment'}
                  </button>
                </div>
              </div>

              {err && <div className="err-text">{err}</div>}
            </article>
          );
        })
      )}
    </main>
  );
}
