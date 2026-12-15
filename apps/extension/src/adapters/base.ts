export function observeDomChanges(
  root: Node,
  onScan: () => void,
  debounceMs = 250,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      onScan();
    }, debounceMs);
  };

  const observer = new MutationObserver(schedule);
  observer.observe(root, { childList: true, subtree: true });
  onScan();

  return () => {
    if (timer) clearTimeout(timer);
    observer.disconnect();
  };
}

export function isElementInViewport(el: Element, marginPx = 200): boolean {
  if (typeof window === 'undefined') return true;
  const rect = el.getBoundingClientRect();
  // JSDOM defaults rects to 0x0; treat unmeasured layout elements as visible in tests
  if (rect.width === 0 && rect.height === 0) return true;
  const vh = window.innerHeight || document.documentElement.clientHeight;
  return rect.bottom >= -marginPx && rect.top <= vh + marginPx;
}

export function randomBetween(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
