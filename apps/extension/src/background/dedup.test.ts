import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NormalizedSocialItem } from '@digital-twin/shared';
import { BatchAccumulator, ViewportDedupCache } from './dedup.ts';

function makeItem(id: string, text: string, dmCount = 0): NormalizedSocialItem {
  return {
    id,
    platform: 'x',
    url: `https://x.com/user/status/${id}`,
    author: 'Alice',
    text,
    isDM: dmCount > 0,
    dmHistory:
      dmCount > 0
        ? Array.from({ length: dmCount }, (_, i) => ({
            sender: i % 2 === 0 ? 'other' : 'self',
            authorName: i % 2 === 0 ? 'Alice' : 'Me',
            text: `msg-${i}`,
          }))
        : undefined,
    media: [],
    capturedAt: '2026-12-14T10:00:00Z',
  };
}

describe('ViewportDedupCache & BatchAccumulator', () => {
  it('suppresses unchanged items and re-emits DM items when new turns arrive', () => {
    const cache = new ViewportDedupCache(2);
    const first = cache.filterNew([makeItem('1', 'hello world')]);
    assert.equal(first.length, 1);

    const dup = cache.filterNew([makeItem('1', 'hello world')]);
    assert.equal(dup.length, 0);

    const dm1 = cache.filterNew([makeItem('dm-1', 'dm', 2)]);
    assert.equal(dm1.length, 1);
    const dm2 = cache.filterNew([makeItem('dm-1', 'dm', 3)]);
    assert.equal(dm2.length, 1);

    // Cache size is 2: inserting '2' evicts '1'
    cache.filterNew([makeItem('2', 'another post')]);
    assert.equal(cache.filterNew([makeItem('1', 'hello world')]).length, 1);
  });

  it('flushes batches immediately at maxBatchSize or after timer', async () => {
    const batches: number[][] = [];
    const acc = new BatchAccumulator<number>((b) => {
      batches.push(b);
    }, 30, 3);

    acc.push([1, 2]);
    assert.equal(batches.length, 0);
    acc.push([3]);
    assert.deepEqual(batches, [[1, 2, 3]]);

    acc.push([4]);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(batches, [[1, 2, 3], [4]]);
    acc.dispose();
  });
});
