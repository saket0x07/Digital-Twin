export const OVERLAY_STYLES = `
:host {
  all: initial;
  display: block;
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483640;
  font-family: "Kinfolk-Sans", "Helvetica Neue", Arial, sans-serif;
  color: #f5f5f5;
}

*, *::before, *::after {
  box-sizing: border-box;
  border-radius: 0;
}

.dt-layer {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483640;
  --dt-bg: #0f0f10;
  --dt-surface: #1d1d1e;
  --dt-surface-raised: #29292a;
  --dt-text: #f5f5f5;
  --dt-muted: #9e9e9e;
  --dt-border: #353536;
  --dt-border-strong: #666666;
  --dt-btn-primary-bg: #f5f5f5;
  --dt-btn-primary-fg: #0b0b0c;
  --dt-serif: "Kinfolk-Serif-Deck", "Kinfolk-Serif-Text", Georgia, serif;
  --dt-sans: "Kinfolk-Sans", "Helvetica Neue", Arial, sans-serif;
  color: var(--dt-text);
  font-family: var(--dt-sans);
}

.dt-layer.dt-theme-light {
  --dt-bg: #ffffff;
  --dt-surface: #dbded5;
  --dt-surface-raised: #d2d5cc;
  --dt-text: #000000;
  --dt-muted: #595959;
  --dt-border: #e0e0e0;
  --dt-border-strong: #000000;
  --dt-btn-primary-bg: #000000;
  --dt-btn-primary-fg: #ffffff;
}

.dt-card {
  position: fixed;
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  border-radius: 0;
  background: var(--dt-bg);
  border: 1px solid var(--dt-border);
  box-shadow: none;
  color: var(--dt-text);
  font-size: 14px;
  line-height: 1.38;
  transition: border-color 0.14s ease, background-color 0.14s ease;
}

.dt-card:hover {
  border-color: var(--dt-border-strong);
  background: var(--dt-surface);
}

.dt-card::before {
  content: "";
  position: absolute;
  left: -6px;
  top: 18px;
  width: 10px;
  height: 10px;
  background: var(--dt-bg);
  border-left: 1px solid var(--dt-border);
  border-bottom: 1px solid var(--dt-border);
  transform: rotate(45deg);
}

.dt-card:hover::before {
  background: var(--dt-surface);
  border-color: var(--dt-border-strong);
}

.dt-card--high {
  border-left: 3px solid var(--dt-text);
}

.dt-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--dt-border);
  cursor: grab;
  touch-action: none;
}

.dt-card-head:active {
  cursor: grabbing;
}

.dt-author-wrap {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.dt-handle {
  font-family: var(--dt-serif);
  font-size: 16px;
  font-weight: 400;
  letter-spacing: -0.16px;
  color: var(--dt-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dt-score {
  flex-shrink: 0;
  font-family: var(--dt-sans);
  font-size: 11px;
  font-weight: 400;
  letter-spacing: 0.78px;
  text-transform: uppercase;
  padding: 2px 6px;
  border-radius: 0;
  background: var(--dt-surface);
  color: var(--dt-muted);
  border: 1px solid var(--dt-border);
}

.dt-score--high {
  background: var(--dt-btn-primary-bg);
  color: var(--dt-btn-primary-fg);
  border-color: var(--dt-btn-primary-bg);
}

.dt-tag {
  font-family: var(--dt-sans);
  font-size: 10px;
  letter-spacing: 0.78px;
  text-transform: uppercase;
  padding: 2px 5px;
  background: var(--dt-surface);
  border: 1px solid var(--dt-border);
  color: var(--dt-muted);
}

.dt-head-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.dt-icon-btn {
  appearance: none;
  border: 1px solid var(--dt-border);
  background: transparent;
  color: var(--dt-text);
  border-radius: 0;
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: Arial, sans-serif;
  font-size: 13px;
  cursor: pointer;
  padding: 1px 6px;
  transition: color 0.12s ease, border-color 0.12s ease;
}

.dt-icon-btn:hover:not(:disabled) {
  color: var(--dt-muted);
  border-color: var(--dt-border-strong);
}

.dt-icon-btn:disabled {
  color: var(--dt-muted);
  cursor: wait;
}

.dt-textarea {
  width: 100%;
  min-height: 78px;
  max-height: 170px;
  resize: vertical;
  background: var(--dt-bg);
  color: var(--dt-text);
  border: 2px solid var(--dt-border);
  border-radius: 0;
  padding: 10px 12px;
  font-family: var(--dt-sans);
  font-size: 14px;
  line-height: 1.38;
  letter-spacing: 0.15px;
  outline: none;
  box-shadow: none;
  transition: border-color 0.14s ease;
}

.dt-textarea:focus {
  border-color: var(--dt-border-strong);
  outline: none;
  box-shadow: none;
}

.dt-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dt-meta-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dt-count {
  font-size: 12px;
  letter-spacing: 0.39px;
  color: var(--dt-muted);
  font-variant-numeric: tabular-nums;
}

.dt-count--warn {
  color: var(--dt-text);
  text-decoration: underline;
}

.dt-why-btn {
  appearance: none;
  background: transparent;
  border: none;
  color: var(--dt-text);
  font-family: var(--dt-sans);
  font-size: 12px;
  letter-spacing: 0.78px;
  text-transform: uppercase;
  cursor: pointer;
  padding: 2px 4px;
  text-decoration: underline;
}

.dt-why-btn:hover {
  color: rgb(148, 148, 148);
}

.dt-btns {
  display: flex;
  align-items: center;
  gap: 6px;
}

.dt-btn {
  appearance: none;
  border: 1px solid var(--dt-border-strong);
  background: transparent;
  color: var(--dt-text);
  border-radius: 0;
  height: 32px;
  padding: 4px 12px;
  font-family: var(--dt-sans);
  font-size: 12px;
  font-weight: 400;
  letter-spacing: 0.78px;
  text-transform: uppercase;
  cursor: pointer;
  box-shadow: none;
  transition: color 0.12s ease, background-color 0.12s ease;
}

.dt-btn:hover:not(:disabled) {
  color: rgb(148, 148, 148);
}

.dt-btn:disabled {
  color: rgb(148, 148, 148);
  cursor: not-allowed;
}

.dt-btn-primary {
  background: var(--dt-btn-primary-bg);
  border-color: var(--dt-btn-primary-bg);
  color: var(--dt-btn-primary-fg);
}

.dt-btn-primary:hover:not(:disabled) {
  color: rgb(148, 148, 148);
}

.dt-why-box {
  background: var(--dt-surface);
  border: 1px solid var(--dt-border);
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.38;
  color: var(--dt-muted);
}

.dt-why-box ul {
  margin: 0;
  padding-left: 16px;
}

.dt-why-box a {
  color: var(--dt-text);
  text-decoration: underline;
  margin-right: 8px;
}

.dt-err {
  font-size: 12px;
  line-height: 1.35;
  color: var(--dt-text);
  background: var(--dt-surface-raised);
  border-left: 2px solid var(--dt-text);
  padding: 6px 8px;
}

.dt-shimmer {
  height: 36px;
  background: var(--dt-surface);
  border: 1px solid var(--dt-border);
  display: flex;
  align-items: center;
  padding: 0 12px;
  color: var(--dt-muted);
  font-size: 12px;
  letter-spacing: 0.78px;
  text-transform: uppercase;
  animation: dtPulse 1.4s infinite ease-in-out;
}

@keyframes dtPulse {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 1; }
}

.dt-hud-wrap {
  position: fixed;
  right: 18px;
  bottom: 18px;
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  z-index: 2147483645;
  user-select: none;
}

.dt-hud-wrap--below {
  flex-direction: column-reverse;
}

.dt-drag-grip {
  cursor: grab;
  color: var(--dt-muted);
  font-size: 13px;
  letter-spacing: -1px;
  padding: 0 4px;
  line-height: 1;
  touch-action: none;
}

.dt-drag-grip:active {
  cursor: grabbing;
  color: var(--dt-text);
}

.dt-hud {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 0;
  background: var(--dt-bg);
  border: 1px solid var(--dt-border-strong);
  box-shadow: none;
  font-size: 12px;
  letter-spacing: 0.39px;
  cursor: grab;
  touch-action: none;
}

.dt-hud:active {
  cursor: grabbing;
}

.dt-hud-title {
  font-family: var(--dt-serif);
  font-size: 14px;
  font-weight: 400;
  color: var(--dt-text);
}

.dt-dot {
  width: 7px;
  height: 7px;
  border-radius: 0;
  background: var(--dt-text);
}

.dt-dot--scan {
  background: var(--dt-text);
  animation: dtBlink 0.7s infinite alternate;
}

.dt-dot--err {
  background: var(--dt-muted);
  border: 1px solid var(--dt-text);
}

@keyframes dtBlink {
  from { opacity: 0.25; }
  to { opacity: 1; }
}

.dt-drawer {
  width: 332px;
  padding: 16px;
  border-radius: 0;
  background: var(--dt-bg);
  border: 1px solid var(--dt-border-strong);
  box-shadow: none;
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-size: 13px;
}

.dt-drawer-title {
  font-family: var(--dt-serif);
  font-size: 20px;
  font-weight: 400;
  line-height: 1.19;
  letter-spacing: -0.16px;
  color: var(--dt-text);
}

.dt-input, .dt-select {
  width: 100%;
  margin-top: 4px;
  padding: 8px 10px;
  border-radius: 0;
  border: 2px solid var(--dt-border);
  background: var(--dt-bg);
  color: var(--dt-text);
  font-family: var(--dt-sans);
  font-size: 13px;
  line-height: 1.33;
  letter-spacing: 0.15px;
  outline: none;
  box-shadow: none;
}

.dt-input:focus, .dt-select:focus {
  border-color: var(--dt-border-strong);
  outline: none;
  box-shadow: none;
}

.dt-label {
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--dt-muted);
  font-size: 11px;
  letter-spacing: 0.78px;
  text-transform: uppercase;
}

.dt-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dt-link {
  color: var(--dt-text);
  font-size: 12px;
  letter-spacing: 0.78px;
  text-transform: uppercase;
  text-decoration: underline;
}

.dt-link:hover {
  color: rgb(148, 148, 148);
}

@keyframes dt-blink {
  0%, 49% { opacity: 1; }
  50%, 100% { opacity: 0; }
}

@keyframes dt-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}

.dt-live-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 10px;
  letter-spacing: 0.78px;
  text-transform: uppercase;
  color: var(--dt-text);
  border: 1px solid var(--dt-border-strong);
  padding: 2px 6px;
}

.dt-live-dot {
  width: 6px;
  height: 6px;
  background: var(--dt-text);
  animation: dt-pulse 1.1s ease-in-out infinite;
}

.dt-stream-box {
  min-height: 60px;
  padding: 8px 10px;
  border: 1px solid var(--dt-border);
  background: var(--dt-bg);
  color: var(--dt-text);
  font-family: var(--dt-sans);
  font-size: 13px;
  line-height: 1.42;
  white-space: pre-wrap;
  word-break: break-word;
}

.dt-cursor {
  display: inline-block;
  width: 6px;
  height: 13px;
  background: var(--dt-text);
  margin-left: 2px;
  vertical-align: -2px;
  animation: dt-blink 0.9s steps(1) infinite;
}

.dt-queue-drop {
  width: 310px;
  max-height: 380px;
  overflow-y: auto;
}

.dt-drop-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dt-drop-item {
  border: 1px solid var(--dt-border);
  background: var(--dt-bg);
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dt-drop-item--live {
  border-left: 3px solid var(--dt-text);
  cursor: pointer;
}

.dt-drop-preview {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.38;
  color: var(--dt-text);
  word-break: break-word;
}

.dt-drop-empty {
  font-size: 12px;
  color: var(--dt-muted);
  padding: 8px 0;
}
`;
