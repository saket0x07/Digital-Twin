export const OVERLAY_STYLES = `
:host {
  all: initial;
  display: block;
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483640;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
  color: #e8edf7;
}

*, *::before, *::after {
  box-sizing: border-box;
}

.dt-layer {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483640;
}

.dt-card {
  position: fixed;
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 11px 12px;
  border-radius: 14px;
  background: rgba(13, 17, 27, 0.92);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  border: 1px solid rgba(99, 130, 194, 0.28);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.04) inset;
  color: #e8edf7;
  font-size: 12.5px;
  line-height: 1.4;
  transition: transform 0.14s ease, border-color 0.16s ease, box-shadow 0.16s ease;
}

.dt-card:hover {
  border-color: rgba(59, 130, 246, 0.65);
  box-shadow: 0 16px 38px rgba(0, 0, 0, 0.58), 0 0 18px rgba(59, 130, 246, 0.14);
}

.dt-card::before {
  content: "";
  position: absolute;
  left: -7px;
  top: 18px;
  width: 12px;
  height: 12px;
  background: rgba(13, 17, 27, 0.95);
  border-left: 1px solid rgba(99, 130, 194, 0.35);
  border-bottom: 1px solid rgba(99, 130, 194, 0.35);
  transform: rotate(45deg);
}

.dt-card--high {
  border-color: rgba(16, 185, 129, 0.42);
}

.dt-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  cursor: grab;
  touch-action: none;
}

.dt-card-head:active {
  cursor: grabbing;
}

.dt-author-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dt-handle {
  font-weight: 700;
  font-size: 12px;
  color: #f1f5ff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dt-score {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(59, 130, 246, 0.16);
  color: #7cb3ff;
  border: 1px solid rgba(59, 130, 246, 0.3);
}

.dt-score--high {
  background: rgba(16, 185, 129, 0.16);
  color: #5eead4;
  border-color: rgba(16, 185, 129, 0.35);
}

.dt-tag {
  font-size: 10px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.14);
  color: #a6b4cc;
}

.dt-head-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.dt-icon-btn {
  appearance: none;
  border: 1px solid rgba(148, 163, 184, 0.22);
  background: rgba(255, 255, 255, 0.04);
  color: #cbd5e1;
  border-radius: 7px;
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  cursor: pointer;
  padding: 0;
  transition: background 0.12s ease, color 0.12s ease;
}

.dt-icon-btn:hover:not(:disabled) {
  background: rgba(59, 130, 246, 0.2);
  color: #fff;
  border-color: rgba(59, 130, 246, 0.5);
}

.dt-icon-btn:disabled {
  opacity: 0.45;
  cursor: wait;
}

.dt-textarea {
  width: 100%;
  min-height: 78px;
  max-height: 165px;
  resize: vertical;
  background: rgba(7, 10, 17, 0.85);
  color: #f8fafc;
  border: 1px solid rgba(148, 163, 184, 0.22);
  border-radius: 9px;
  padding: 8px 9px;
  font: inherit;
  font-size: 12.5px;
  line-height: 1.42;
  outline: none;
  transition: border-color 0.14s ease;
}

.dt-textarea:focus {
  border-color: #3b82f6;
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
  gap: 6px;
}

.dt-count {
  font-size: 11px;
  color: #8f9bb3;
  font-variant-numeric: tabular-nums;
}

.dt-count--warn {
  color: #fbbf24;
  font-weight: 600;
}

.dt-why-btn {
  appearance: none;
  background: transparent;
  border: none;
  color: #7cb3ff;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 4px;
}

.dt-why-btn:hover {
  background: rgba(59, 130, 246, 0.14);
}

.dt-btns {
  display: flex;
  align-items: center;
  gap: 6px;
}

.dt-btn {
  appearance: none;
  border: 1px solid rgba(148, 163, 184, 0.25);
  background: rgba(26, 33, 48, 0.9);
  color: #e2e8f0;
  border-radius: 8px;
  padding: 5px 10px;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.12s ease, transform 0.1s ease;
}

.dt-btn:hover:not(:disabled) {
  background: rgba(41, 52, 74, 0.95);
}

.dt-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.dt-btn-primary {
  background: linear-gradient(135deg, #2563eb, #3b82f6);
  border-color: rgba(96, 165, 250, 0.6);
  color: #ffffff;
  box-shadow: 0 4px 12px rgba(37, 99, 235, 0.35);
}

.dt-btn-primary:hover:not(:disabled) {
  background: linear-gradient(135deg, #1d4ed8, #2563eb);
}

.dt-why-box {
  background: rgba(8, 11, 18, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.16);
  border-radius: 8px;
  padding: 7px 9px;
  font-size: 11px;
  color: #9fb0ca;
}

.dt-why-box ul {
  margin: 0;
  padding-left: 14px;
}

.dt-why-box a {
  color: #7cb3ff;
  text-decoration: underline;
  margin-right: 6px;
}

.dt-err {
  font-size: 11px;
  color: #fca5a5;
  background: rgba(239, 68, 68, 0.12);
  border: 1px solid rgba(239, 68, 68, 0.25);
  border-radius: 7px;
  padding: 4px 7px;
}

.dt-shimmer {
  height: 36px;
  border-radius: 8px;
  background: linear-gradient(90deg, rgba(30, 41, 59, 0.6) 25%, rgba(51, 65, 85, 0.7) 50%, rgba(30, 41, 59, 0.6) 75%);
  background-size: 200% 100%;
  animation: dtPulse 1.3s infinite linear;
  display: flex;
  align-items: center;
  padding: 0 10px;
  color: #94a3b8;
  font-size: 11.5px;
}

@keyframes dtPulse {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

.dt-hud-wrap {
  position: fixed;
  right: 18px;
  bottom: 18px;
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  z-index: 2147483645;
  user-select: none;
}

.dt-hud-wrap--below {
  flex-direction: column-reverse;
}

.dt-drag-grip {
  cursor: grab;
  color: #7e8ea8;
  font-size: 13px;
  letter-spacing: -1px;
  padding: 0 3px;
  line-height: 1;
  touch-action: none;
}

.dt-drag-grip:active {
  cursor: grabbing;
  color: #cbd5e1;
}

.dt-hud {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 999px;
  background: rgba(11, 15, 24, 0.94);
  backdrop-filter: blur(16px);
  border: 1px solid rgba(99, 130, 194, 0.34);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.55);
  font-size: 12px;
  cursor: grab;
  touch-action: none;
}

.dt-hud:active {
  cursor: grabbing;
}

.dt-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #10b981;
  box-shadow: 0 0 8px #10b981;
}

.dt-dot--scan {
  background: #3b82f6;
  box-shadow: 0 0 10px #3b82f6;
  animation: dtBlink 0.9s infinite alternate;
}

.dt-dot--err {
  background: #ef4444;
  box-shadow: 0 0 8px #ef4444;
}

@keyframes dtBlink {
  from { opacity: 0.4; }
  to { opacity: 1; }
}

.dt-drawer {
  width: 315px;
  padding: 13px;
  border-radius: 14px;
  background: rgba(13, 17, 27, 0.96);
  backdrop-filter: blur(18px);
  border: 1px solid rgba(99, 130, 194, 0.34);
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.65);
  display: flex;
  flex-direction: column;
  gap: 9px;
  font-size: 12px;
}

.dt-input, .dt-select {
  width: 100%;
  margin-top: 3px;
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid rgba(148, 163, 184, 0.25);
  background: rgba(8, 11, 18, 0.9);
  color: #f8fafc;
  font: inherit;
  font-size: 12px;
}

.dt-label {
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: #94a3b8;
  font-size: 11px;
}

.dt-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dt-link {
  color: #7cb3ff;
  font-weight: 600;
  text-decoration: none;
}

.dt-link:hover {
  text-decoration: underline;
}
`;
