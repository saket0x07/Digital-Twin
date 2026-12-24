import type {
  DmTurn,
  ExtractedMedia,
  NormalizedSocialItem,
  PlatformAdapter,
} from '@digital-twin/shared';
import { isElementInViewport, observeDomChanges, randomBetween, sleep } from './base.ts';

export interface XSelectors {
  tweetArticle: string;
  tweetText: string;
  userName: string;
  replyButton: string;
  replyBox: string;
  submitButton: string;
  dmMessage: string;
  dmComposer: string;
  dmSendButton: string;
}

export const DEFAULT_X_SELECTORS: XSelectors = {
  tweetArticle:
    'article[data-testid="tweet"], [data-testid="tweet"], [data-testid="cellInnerDiv"] article, [role="article"]',
  tweetText: '[data-testid="tweetText"], [lang][dir="auto"]',
  userName: '[data-testid="User-Name"]',
  replyButton: '[data-testid="reply"], button[aria-label*="Repl"], [role="button"][aria-label*="Repl"]',
  replyBox:
    '[role="dialog"] [data-testid="tweetTextarea_0"], [aria-modal="true"] [data-testid="tweetTextarea_0"], [role="dialog"] [role="textbox"], [aria-modal="true"] [role="textbox"], [role="dialog"] [contenteditable], [aria-modal="true"] [contenteditable], [data-testid="tweetTextarea_0"]',
  submitButton:
    '[role="dialog"] [data-testid="tweetButton"], [aria-modal="true"] [data-testid="tweetButton"], [data-testid="tweetButtonInline"], [data-testid="tweetButton"]',
  dmMessage: '[data-testid="messageEntry"]',
  dmComposer: '[data-testid="dmComposerTextInput"]',
  dmSendButton: '[data-testid="dmComposerSendButton"]',
};

function stableFallbackId(seed: string): string {
  let hash = 0;
  for (let i = 0; i < Math.min(seed.length, 100); i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return `tw-${Math.abs(hash)}`;
}

function isPromotedAd(article: Element): boolean {
  if (article.querySelector('[data-testid="placementTracking"]')) return true;
  if (article.querySelector('a[href*="twclid="]')) return true;
  for (const el of article.querySelectorAll('span, div, a')) {
    if (el.children.length > 0) continue;
    const txt = el.textContent?.trim() ?? '';
    if (!txt) continue;
    if (
      txt === 'Ad' ||
      txt === 'Promoted' ||
      txt === 'Sponsored' ||
      /^Ad\s+from\s+/i.test(txt) ||
      /^Promoted\s+by\s+/i.test(txt) ||
      /^Paid\s+partnership/i.test(txt)
    ) {
      return true;
    }
  }
  return false;
}

function parseStatusUrl(
  article: Element,
  origin: string,
  fallbackSeed: string,
): { id: string; url: string } {
  const link = article.querySelector<HTMLAnchorElement>('a[href*="/status/"]');
  const href = link?.getAttribute('href');
  if (href) {
    const match = href.match(/\/status\/(\d+)/);
    if (match) {
      const url = href.startsWith('http') ? href : `${origin}${href}`;
      return { id: match[1], url };
    }
  }
  return { id: stableFallbackId(fallbackSeed), url: `${origin}/home` };
}

function parseAuthor(
  article: Element,
  selector: string,
  statusUrl: string,
): { author: string; handle?: string } {
  const block = article.querySelector(`${selector}, [data-testid="User-Names"]`);
  const raw = block?.textContent?.trim() ?? '';
  const handleMatch = raw.match(/@[A-Za-z0-9_]+/);
  let handle = handleMatch?.[0];
  let author = handle ? raw.split(handle)[0].trim() : '';

  if (!handle) {
    const urlMatch = statusUrl.match(/x\.com\/([A-Za-z0-9_]+)\/status\//);
    if (urlMatch && urlMatch[1] !== 'i') handle = `@${urlMatch[1]}`;
  }
  if (!author) {
    const nameSpan = article.querySelector('a[role="link"][href^="/"] span')?.textContent?.trim();
    author =
      (nameSpan && !nameSpan.startsWith('@') ? nameSpan : '') ||
      (raw && !raw.startsWith('@') ? raw.split('·')[0].trim() : '') ||
      handle?.slice(1) ||
      'X User';
  }
  return { author, handle };
}

function extractMedia(article: Element): ExtractedMedia[] {
  const media: ExtractedMedia[] = [];
  for (const img of article.querySelectorAll<HTMLImageElement>('[data-testid="tweetPhoto"] img')) {
    if (img.src) media.push({ type: 'image', url: img.src, altText: img.alt || undefined });
  }
  for (const video of article.querySelectorAll<HTMLVideoElement>('video[poster]')) {
    if (video.poster) media.push({ type: 'video_poster', url: video.poster });
  }
  return media;
}

function parseMetricCount(el: Element | null): number | undefined {
  const label = el?.getAttribute('aria-label') ?? '';
  const match = label.match(/(\d[\d,]*)/);
  return match ? Number(match[1].replaceAll(',', '')) : undefined;
}

function extractThreadContext(
  article: Element,
  candidates: Element[],
  tweetTextSelector: string,
  userNameSelector: string,
  primaryText: string,
  pathname: string,
): string[] | undefined {
  const ctx: string[] = [];

  // 1. Capture quoted tweet text nested inside this card
  const textEls = [...article.querySelectorAll(tweetTextSelector)];
  for (const el of textEls.slice(1)) {
    const qt = el.textContent?.trim();
    if (qt && qt !== primaryText && !primaryText.includes(qt)) {
      ctx.push(`Quoted post: "${qt.slice(0, 260)}"`);
      break;
    }
  }

  // 2. Capture "Replying to @handle" context
  for (const div of article.querySelectorAll('div, span')) {
    const txt = div.textContent?.trim() ?? '';
    if (txt.startsWith('Replying to ') && txt.length < 120) {
      ctx.push(txt);
      break;
    }
  }

  // 3. On /status/ detail threads, include the root/parent tweet above replies
  if (pathname.includes('/status/') && candidates.length > 1) {
    const idx = candidates.indexOf(article);
    if (idx > 0) {
      const root = candidates[0];
      const rootText = root.querySelector(tweetTextSelector)?.textContent?.trim() ?? '';
      const rootAuthor =
        root.querySelector(`${userNameSelector}, [data-testid="User-Names"]`)?.textContent?.trim() ?? '';
      if (rootText && rootText !== primaryText) {
        const who = rootAuthor ? rootAuthor.split('·')[0].trim() : 'Original post';
        ctx.push(`Thread parent (${who}): "${rootText.slice(0, 280)}"`);
      }
    }
  }

  return ctx.length > 0 ? ctx : undefined;
}

export class XAdapter implements PlatformAdapter {
  readonly platform = 'x' as const;
  private selectors: XSelectors;

  constructor(selectors: Partial<XSelectors> = {}) {
    this.selectors = { ...DEFAULT_X_SELECTORS, ...selectors };
  }

  updateSelectors(overrides: Partial<XSelectors>): void {
    this.selectors = { ...this.selectors, ...overrides };
  }

  matchesHost(hostname: string): boolean {
    return hostname === 'x.com' || hostname.endsWith('.x.com') || hostname === 'twitter.com';
  }

  scanViewport(
    doc: Document = document,
    origin = 'https://x.com',
    includeOffscreenFallback = false,
  ): NormalizedSocialItem[] {
    const items: NormalizedSocialItem[] = [];
    const seenIds = new Set<string>();
    const now = new Date().toISOString();
    const candidates = [...doc.querySelectorAll(this.selectors.tweetArticle)];

    const collect = (checkViewport: boolean) => {
      for (const article of candidates) {
        if (article.parentElement?.closest(this.selectors.tweetArticle)) continue;
        if (checkViewport && !isElementInViewport(article)) continue;
        if (isPromotedAd(article)) continue;

        const text = article.querySelector(this.selectors.tweetText)?.textContent?.trim() ?? '';
        if (!text) continue;

        const preUrl =
          article.querySelector<HTMLAnchorElement>('a[href*="/status/"]')?.getAttribute('href') ?? '';
        const status = parseStatusUrl(article, origin, text);
        const { author, handle } = parseAuthor(
          article,
          this.selectors.userName,
          preUrl.startsWith('http') ? preUrl : `${origin}${preUrl}`,
        );
        if (seenIds.has(status.id)) continue;
        seenIds.add(status.id);

        const threadContext = extractThreadContext(
          article,
          candidates,
          this.selectors.tweetText,
          this.selectors.userName,
          text,
          doc.location?.pathname ?? '',
        );

        items.push({
          id: status.id,
          platform: 'x',
          url: status.url,
          author,
          authorHandle: handle,
          text,
          isDM: false,
          threadContext,
          media: extractMedia(article),
          engagement: {
            replies: parseMetricCount(article.querySelector(this.selectors.replyButton)),
            reposts: parseMetricCount(article.querySelector('[data-testid="retweet"]')),
            likes: parseMetricCount(article.querySelector('[data-testid="like"]')),
          },
          capturedAt: now,
        });
      }
    };

    collect(true);
    if (items.length === 0 && includeOffscreenFallback && candidates.length > 0) {
      collect(false);
    }

    const dmItem = this.extractDmThread(doc, origin, now);
    if (dmItem) items.push(dmItem);
    return items;
  }

  private extractDmThread(
    doc: Document,
    origin: string,
    capturedAt: string,
  ): NormalizedSocialItem | null {
    const entries = [...doc.querySelectorAll(this.selectors.dmMessage)];
    if (entries.length === 0) return null;

    const recent = entries.slice(-10);
    const dmHistory: DmTurn[] = recent
      .map((entry): DmTurn | null => {
        const text = entry.textContent?.trim() ?? '';
        if (!text) return null;
        const isSelf =
          entry.getAttribute('data-sender') === 'self' ||
          entry.className.includes('outgoing') ||
          entry.closest('[data-testid="outgoingMessage"]') !== null;
        return {
          sender: isSelf ? 'self' : 'other',
          authorName: isSelf ? 'You' : 'Contact',
          text,
        };
      })
      .filter((turn): turn is DmTurn => turn !== null);

    if (dmHistory.length === 0) return null;
    const path = doc.location?.pathname || '/messages';
    const convId = path.split('/').filter(Boolean).pop() || 'active-dm';
    const lastInbound =
      [...dmHistory].reverse().find((t) => t.sender === 'other') ?? dmHistory.at(-1)!;

    return {
      id: `dm-${convId}`,
      platform: 'x',
      url: `${origin}${path}`,
      author: lastInbound.authorName,
      text: lastInbound.text,
      isDM: true,
      dmHistory,
      media: [],
      capturedAt,
    };
  }

  scanNow(): NormalizedSocialItem[] {
    return this.scanViewport(document, window.location.origin, true);
  }

  getVisibleElementMap(doc: Document = document): Map<string, HTMLElement> {
    const map = new Map<string, HTMLElement>();
    const origin = doc.location?.origin || 'https://x.com';
    const articles = [...doc.querySelectorAll<HTMLElement>(this.selectors.tweetArticle)].filter(
      (a) => !a.parentElement?.closest(this.selectors.tweetArticle),
    );
    for (const article of articles) {
      if (isPromotedAd(article)) continue;
      const text = article.querySelector(this.selectors.tweetText)?.textContent?.trim() ?? '';
      if (!text) continue;
      const { id } = parseStatusUrl(article, origin, text);
      if (!map.has(id)) map.set(id, article);
    }
    return map;
  }

  observeViewport(onItems: (items: NormalizedSocialItem[]) => void): () => void {
    return observeDomChanges(document.body, () => {
      const items = this.scanViewport(document, window.location.origin);
      if (items.length > 0) onItems(items);
    });
  }

  private findArticleById(itemId: string): Element | null {
    const origin = window.location.origin;
    const articles = [...document.querySelectorAll(this.selectors.tweetArticle)].filter(
      (a) => !a.parentElement?.closest(this.selectors.tweetArticle),
    );
    if (window.location.pathname.includes(`/status/${itemId}`) && articles.length > 0) {
      return articles[0];
    }
    for (const article of articles) {
      const text = article.querySelector(this.selectors.tweetText)?.textContent?.trim() ?? '';
      if (parseStatusUrl(article, origin, text).id === itemId) {
        return article;
      }
    }
    return null;
  }

  lastError = '';

  private findModalEditor(): HTMLElement | null {
    const selectors = [
      '[role="dialog"] textarea',
      '[aria-modal="true"] textarea',
      '[role="dialog"] [data-testid*="tweetTextarea"]',
      '[aria-modal="true"] [data-testid*="tweetTextarea"]',
      '[role="dialog"] [role="textbox"]',
      '[aria-modal="true"] [role="textbox"]',
      '[role="dialog"] [contenteditable]',
      '[aria-modal="true"] [contenteditable]',
      '#layers textarea',
      '#layers [data-testid*="tweetTextarea"]',
      '#layers [contenteditable="true"]',
    ];
    for (const sel of selectors) {
      const el = document.querySelector<HTMLElement>(sel);
      if (el) return el;
    }
    if (window.location.pathname.startsWith('/compose/')) {
      const composeEl = document.querySelector<HTMLElement>(
        'textarea, [data-testid*="tweetTextarea"], [role="textbox"], [contenteditable]',
      );
      if (composeEl) return composeEl;
    }
    const active = document.activeElement as HTMLElement | null;
    if (active && (active.tagName === 'TEXTAREA' || active.isContentEditable)) return active;
    return null;
  }

  private clickReplyPlaceholderInDialog(): void {
    const dialog = document.querySelector('[role="dialog"], [aria-modal="true"]');
    if (!dialog) return;
    for (const el of dialog.querySelectorAll<HTMLElement>('span, div, p')) {
      if (el.textContent?.trim() === 'Post your reply') {
        el.click();
        return;
      }
    }
  }

  async openReplyBox(itemId: string): Promise<boolean> {
    if (itemId.startsWith('dm-')) {
      const dmInput = document.querySelector<HTMLElement>(this.selectors.dmComposer);
      dmInput?.focus();
      return dmInput !== null;
    }

    const article = this.findArticleById(itemId);
    if (!article) {
      this.lastError = `Post ${itemId} not in current DOM`;
      return false;
    }
    const replyBtn = article.querySelector<HTMLElement>(this.selectors.replyButton);
    if (!replyBtn) {
      this.lastError = 'Reply button not found on tweet';
      return false;
    }
    replyBtn.click();

    for (let i = 0; i < 40; i++) {
      await sleep(150);
      if (this.findModalEditor()) return true;
      if (i % 4 === 2) this.clickReplyPlaceholderInDialog();
    }
    const dialog = document.querySelector('[role="dialog"], [aria-modal="true"]');
    const dialogSummary = dialog
      ? [
          ...dialog.querySelectorAll(
            'textarea, input, iframe, [contenteditable], [role="textbox"], [data-testid], [aria-label]',
          ),
        ]
          .slice(0, 20)
          .map(
            (e) =>
              `${e.tagName.toLowerCase()}${e.getAttribute('data-testid') ? `[${e.getAttribute('data-testid')}]` : ''}${e.getAttribute('aria-label') ? `(aria=${e.getAttribute('aria-label')})` : ''}`,
          )
          .join('>')
      : 'none';
    this.lastError = `Reply editor did not open (path=${window.location.pathname}, nodes=${dialogSummary.slice(0, 240)})`;
    return false;
  }

  async injectReply(
    itemId: string,
    text: string,
    simulateTyping = false,
    submit = false,
  ): Promise<boolean> {
    this.lastError = '';
    const isDm = itemId.startsWith('dm-');
    let box: HTMLElement | null = null;

    if (isDm) {
      box = document.querySelector<HTMLElement>(this.selectors.dmComposer);
      if (!box) this.lastError = 'DM composer box not found';
    } else {
      const onPostDetail = window.location.pathname.includes(`/status/${itemId}`);
      if (window.location.pathname.startsWith('/compose/') || this.findModalEditor()) {
        box = this.findModalEditor();
      } else if (onPostDetail) {
        const findInlineEditor = () =>
          document.querySelector<HTMLElement>(
            '[data-testid="tweetTextarea_0"], [role="textbox"][contenteditable], [contenteditable]',
          );

        for (let i = 0; i < 25; i++) {
          box = findInlineEditor();
          if (box) break;

          const inlineBtn = document.querySelector<HTMLElement>('[data-testid="tweetButtonInline"]');
          const inlineRoot = inlineBtn?.parentElement?.parentElement?.parentElement;
          const trigger =
            document.querySelector<HTMLElement>(
              '[data-testid="tweetTextarea_0_label"], [data-testid="inline_reply_offscreen"]',
            ) ??
            inlineRoot?.querySelector<HTMLElement>('[role="textbox"], [data-testid*="tweetTextarea"]') ??
            inlineRoot;

          if (trigger) {
            trigger.click();
            await sleep(180);
            box = findInlineEditor();
            if (box) break;
          }
          await sleep(150);
        }
        if (!box) {
          await this.openReplyBox(itemId);
          box = this.findModalEditor();
        }
      } else {
        await this.openReplyBox(itemId);
        box = this.findModalEditor();
      }
      if (!box && !this.lastError) {
        const inlineBtns = document.querySelectorAll('[data-testid="tweetButtonInline"]').length;
        const editables = document.querySelectorAll('[contenteditable]').length;
        this.lastError = `Tweet reply editor not found (inlineBtns=${inlineBtns}, editables=${editables})`;
      }
    }
    if (!box) return false;

    box.click();
    box.focus();

    if (box.tagName === 'TEXTAREA') {
      const ta = box as HTMLTextAreaElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) setter.call(ta, text);
      else ta.value = text;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      const sel = window.getSelection?.();
      if (sel) {
        const targetNode =
          box.querySelector<HTMLElement>('[data-text="true"], [data-block="true"]') ?? box;
        const range = document.createRange();
        range.selectNodeContents(targetNode);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }

      const pasteText = async (val: string): Promise<boolean> => {
        if (typeof DataTransfer === 'undefined' || typeof ClipboardEvent === 'undefined')
          return false;
        const dt = new DataTransfer();
        dt.setData('text/plain', val);
        const evt = new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt,
        });
        box!.dispatchEvent(evt);
        await sleep(100);
        return (box!.textContent ?? '').includes(val.slice(0, 12));
      };

      const insertChunk = (chunk: string, resetIfFallback: boolean) => {
        box!.dispatchEvent(
          new InputEvent('beforeinput', {
            bubbles: true,
            cancelable: true,
            inputType: 'insertText',
            data: chunk,
          }),
        );
        const usedExec =
          typeof document.execCommand === 'function' &&
          document.execCommand('insertText', false, chunk);
        if (!usedExec && !(box!.textContent ?? '').includes(chunk)) {
          box!.textContent = resetIfFallback ? chunk : (box!.textContent ?? '') + chunk;
        }
        box!.dispatchEvent(
          new InputEvent('input', {
            bubbles: true,
            cancelable: true,
            inputType: 'insertText',
            data: chunk,
          }),
        );
      };

      if (!simulateTyping) {
        if (!(await pasteText(text))) {
          insertChunk(text, true);
        }
      } else {
        for (let i = 0; i < text.length; i++) {
          insertChunk(text[i], i === 0);
          await sleep(randomBetween(15, 40));
        }
      }
    }

    if (submit) {
      const findEnabledSubmit = (): HTMLElement | null => {
        if (isDm) {
          const dmBtn = document.querySelector<HTMLElement>(this.selectors.dmSendButton);
          const disabled =
            !dmBtn ||
            (dmBtn as HTMLButtonElement).disabled ||
            dmBtn.getAttribute('aria-disabled') === 'true';
          return disabled ? null : dmBtn;
        }

        const isEnabled = (el: HTMLElement) =>
          !(el as HTMLButtonElement).disabled && el.getAttribute('aria-disabled') !== 'true';

        // 1. Check all testid buttons inside open dialog/modal first (modal may use tweetButtonInline too)
        for (const sel of [
          '[role="dialog"] [data-testid*="tweetButton"]',
          '[aria-modal="true"] [data-testid*="tweetButton"]',
          '#layers [data-testid*="tweetButton"]',
        ]) {
          for (const el of document.querySelectorAll<HTMLElement>(sel)) {
            if (isEnabled(el)) return el;
          }
        }

        // 2. Fallback inside dialog/modal: any enabled button labeled "Reply" or "Post"
        const modal = document.querySelector('[role="dialog"], [aria-modal="true"]');
        if (modal) {
          for (const el of modal.querySelectorAll<HTMLElement>('button, [role="button"]')) {
            const label = el.textContent?.trim();
            if ((label === 'Reply' || label === 'Post') && isEnabled(el)) return el;
          }
        }

        // 3. Inline / compose fallback outside modal (e.g. /status/ page)
        for (const el of document.querySelectorAll<HTMLElement>('[data-testid*="tweetButton"]')) {
          if (isEnabled(el)) return el;
        }
        return null;
      };

      let btn: HTMLElement | null = null;
      for (let i = 0; i < 15; i++) {
        await sleep(100);
        btn = findEnabledSubmit();
        if (btn) break;
      }
      if (!btn) {
        const modalBtns = [
          ...document.querySelectorAll('[role="dialog"] button, [role="dialog"] [role="button"]'),
        ]
          .map(
            (b) =>
              `${b.getAttribute('data-testid') || b.textContent?.trim() || 'btn'}(dis=${(b as HTMLButtonElement).disabled}|aria=${b.getAttribute('aria-disabled')})`,
          )
          .slice(0, 8)
          .join(',');
        this.lastError = `Submit button stayed disabled (modalBtns=${modalBtns})`;
        return false;
      }
      btn.click();
      if (!isDm) {
        const sourceArticle = this.findArticleById(itemId);
        sourceArticle?.querySelector<HTMLElement>('[data-testid="like"]')?.click();
      }
    }
    return true;
  }
}
