import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findBannedPhrases, isAutopilotEligible, type AutopilotConfig } from './agent.ts';

const baseConfig: AutopilotConfig = {
  enabled: true,
  consentAcceptedAt: '2026-12-14T10:00:00Z',
  dailyCap: 12,
  minScore: 9,
  minJitterMs: 45_000,
  maxJitterMs: 180_000,
};

describe('shared agent guards', () => {
  it('flags default and custom banned AI phrases case-insensitively', () => {
    assert.deepEqual(
      findBannedPhrases('Let us Delve into this Game-Changer', ['synergy']),
      ['delve', 'game-changer'],
    );
    assert.deepEqual(findBannedPhrases('Solid benchmark, latency dropped 40%.'), []);
  });

  it('enforces consent, score >= 9, meme exclusion, and daily cap on autopilot', () => {
    assert.equal(isAutopilotEligible({ score: 9 }, baseConfig, 0), true);
    assert.equal(isAutopilotEligible({ score: 8 }, baseConfig, 0), false);
    assert.equal(
      isAutopilotEligible({ score: 10, isControversialOrMeme: true }, baseConfig, 0),
      false,
    );
    assert.equal(isAutopilotEligible({ score: 10 }, baseConfig, 12), false);
    assert.equal(
      isAutopilotEligible({ score: 10 }, { ...baseConfig, consentAcceptedAt: undefined }, 0),
      false,
    );
  });
});
