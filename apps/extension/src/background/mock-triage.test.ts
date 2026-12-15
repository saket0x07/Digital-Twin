import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NormalizedSocialItem } from '@digital-twin/shared';
import { scoreAndDraftMock } from './mock-triage.ts';

function item(id: string, text: string, isDM = false): NormalizedSocialItem {
  return {
    id,
    platform: 'x',
    url: `https://x.com/user/status/${id}`,
    author: 'Sam Altman',
    text,
    isDM,
    media: [],
    capturedAt: '2026-12-14T10:00:00Z',
  };
}

describe('scoreAndDraftMock', () => {
  it('filters by minScore and drafts high-signal posts and DMs', () => {
    const out = scoreAndDraftMock(
      [
        item('noise', 'Had an awesome coffee this morning!'),
        item(
          'signal',
          'Benchmarking our FastAPI + pgvector RAG architecture for AI agent latency on open-source LLM pipelines with TypeScript clients and live launch feedback.',
        ),
        item('dm-1', 'Hey, saw your repo — open to chatting?', true),
      ],
      7,
    );

    assert.equal(out.length, 2);
    assert.equal(out[0].itemId, 'signal');
    assert.ok(out[0].score >= 7);
    assert.equal(out[0].summaryBullets?.length, 2);
    assert.equal(out[1].itemId, 'dm-1');
    assert.ok(out[1].draftText.endsWith('?'));
  });
});
