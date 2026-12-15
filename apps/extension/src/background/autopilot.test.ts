import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AutopilotConfig, DraftResult } from '@digital-twin/shared';
import { canAutoDispatch, normalizeBudget, pickAutopilotDelayMs } from './autopilot.ts';

const baseConfig: AutopilotConfig = {
  enabled: true,
  consentAcceptedAt: '2026-12-14T00:00:00Z',
  dailyCap: 12,
  minScore: 9,
  minJitterMs: 45_000,
  maxJitterMs: 180_000,
};

function makeDraft(score: number, isControversialOrMeme = false): DraftResult {
  return {
    itemId: 'post-1',
    platform: 'x',
    score,
    summaryBullets: null,
    draftText: 'Clean architecture.',
    confidence: score,
    isControversialOrMeme,
  };
}

describe('Guarded Autopilot safety engine', () => {
  it('blocks scores 7-8, missing consent, memes, and exhausted daily budget', () => {
    const today = new Date('2026-12-14T12:00:00Z');
    assert.equal(canAutoDispatch(makeDraft(8), baseConfig, { date: '2026-12-14', count: 0 }, today), false);
    assert.equal(canAutoDispatch(makeDraft(9), baseConfig, { date: '2026-12-14', count: 0 }, today), true);
    assert.equal(canAutoDispatch(makeDraft(10, true), baseConfig, { date: '2026-12-14', count: 0 }, today), false);
    assert.equal(canAutoDispatch(makeDraft(10), baseConfig, { date: '2026-12-14', count: 12 }, today), false);
    assert.equal(
      canAutoDispatch(makeDraft(10), { ...baseConfig, consentAcceptedAt: undefined }, { date: '2026-12-14', count: 0 }, today),
      false,
    );
  });

  it('resets daily budget on UTC rollover and clamps jitter to 45s-180s', () => {
    const rolled = normalizeBudget(
      { date: '2026-12-13', count: 15 },
      new Date('2026-12-14T01:00:00Z'),
    );
    assert.deepEqual(rolled, { date: '2026-12-14', count: 0 });

    for (let i = 0; i < 20; i++) {
      const delay = pickAutopilotDelayMs(baseConfig);
      assert.ok(delay >= 45_000 && delay <= 180_000);
    }
  });
});
