import type { NormalizedSocialItem } from '@digital-twin/shared';

function fingerprintItem(item: NormalizedSocialItem): string {
  if (item.isDM) {
    const dmTail = item.dmHistory?.at(-1)?.text ?? '';
    return `dm|${item.dmHistory?.length ?? 0}|${dmTail}`;
  }
  // For feed tweets/posts, key strictly by post ID so scroll/DOM expansion never regenerates.
  return `post|${item.id}`;
}

export class ViewportDedupCache {
  private readonly seen = new Map<string, string>();
  private readonly maxSize: number;

  constructor(maxSize = 500) {
    this.maxSize = maxSize;
  }

  filterNew(items: readonly NormalizedSocialItem[]): NormalizedSocialItem[] {
    const fresh: NormalizedSocialItem[] = [];
    for (const item of items) {
      const key = `${item.platform}:${item.id}`;
      const sig = fingerprintItem(item);
      if (this.seen.get(key) === sig) continue;

      if (this.seen.has(key)) this.seen.delete(key);
      this.seen.set(key, sig);

      if (this.seen.size > this.maxSize) {
        const oldestKey = this.seen.keys().next().value;
        if (oldestKey !== undefined) this.seen.delete(oldestKey);
      }
      fresh.push(item);
    }
    return fresh;
  }

  clear(): void {
    this.seen.clear();
  }
}

export class BatchAccumulator<T> {
  private buffer: T[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly onFlush: (batch: T[]) => void | Promise<void>;
  private readonly flushMs: number;
  private readonly maxBatchSize: number;

  constructor(
    onFlush: (batch: T[]) => void | Promise<void>,
    flushMs = 800,
    maxBatchSize = 10,
  ) {
    this.onFlush = onFlush;
    this.flushMs = flushMs;
    this.maxBatchSize = maxBatchSize;
  }

  push(items: readonly T[]): void {
    if (items.length === 0) return;
    this.buffer.push(...items);
    if (this.buffer.length >= this.maxBatchSize) {
      this.flush();
      return;
    }
    if (!this.timer) {
      this.timer = setTimeout(() => this.flush(), this.flushMs);
    }
  }

  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.buffer.length === 0) return;
    const batch = this.buffer.splice(0, this.buffer.length);
    void this.onFlush(batch);
  }

  dispose(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.buffer = [];
  }
}
