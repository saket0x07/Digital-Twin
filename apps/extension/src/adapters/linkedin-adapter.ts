import type {
  DmTurn,
  ExtractedMedia,
  NormalizedSocialItem,
  PlatformAdapter,
} from '@digital-twin/shared';
import { isElementInViewport, observeDomChanges, randomBetween, sleep } from './base.ts';

export interface LinkedInSelectors {
  feedPost: string;
  postText: string;
  authorName: string;
  commentButton: string;
  commentEditor: string;
  commentSubmitButton: string;
  dmMessage: string;
  dmEditor: string;
  dmSendButton: string;
}

export const DEFAULT_LINKEDIN_SELECTORS: LinkedInSelectors = {
  feedPost: '[role="article"], .feed-shared-update-v2',
  postText:
    '.feed-shared-update-v2__description, [data-test-id="main-feed-activity-card__commentary"], .update-components-text',
  authorName:
    '.update-components-actor__name, .feed-shared-actor__name, [data-test-id="actor-name"]',
  commentButton: 'button[aria-label*="Comment"]',
  commentEditor: '.ql-editor[contenteditable="true"], [role="textbox"][contenteditable="true"]',
  commentSubmitButton:
    'button.comments-comment-box__submit-button--cr, button.comments-comment-box__submit-button',
  dmMessage: '.msg-s-event-listitem, [data-test-id="message-item"]',
  dmEditor: '.msg-form__contenteditable[contenteditable="true"]',
  dmSendButton: 'button.msg-form__send-button',
};

function stableIdForPost(el: Element, text: string): string {
  const urn = el.getAttribute('data-urn') || el.getAttribute('data-id');
  if (urn) return urn;
  let hash = 0;
  for (let i = 0; i < Math.min(text.length, 80); i++) {
    hash = (hash * 31 + text.charCodeAt(i)) | 0;
  }
  return `li-${Math.abs(hash)}`;
}

function extractMedia(post: Element): ExtractedMedia[] {
  const media: ExtractedMedia[] = [];
  for (const img of post.querySelectorAll<HTMLImageElement>('img')) {
    if (img.src && !img.className.includes('avatar')) {
      media.push({ type: 'image', url: img.src, altText: img.alt || undefined });
    }
  }
  for (const video of post.querySelectorAll<HTMLVideoElement>('video[poster]')) {
    if (video.poster) media.push({ type: 'video_poster', url: video.poster });
  }
  return media;
}

export class LinkedInAdapter implements PlatformAdapter {
  readonly platform = 'linkedin' as const;
  private selectors: LinkedInSelectors;

  constructor(selectors: Partial<LinkedInSelectors> = {}) {
    this.selectors = { ...DEFAULT_LINKEDIN_SELECTORS, ...selectors };
  }

  updateSelectors(overrides: Partial<LinkedInSelectors>): void {
    this.selectors = { ...this.selectors, ...overrides };
  }

  matchesHost(hostname: string): boolean {
    return hostname === 'linkedin.com' || hostname.endsWith('.linkedin.com');
  }

  scanViewport(doc: Document = document, origin = 'https://www.linkedin.com'): NormalizedSocialItem[] {
    const items: NormalizedSocialItem[] = [];
    const now = new Date().toISOString();

    for (const post of doc.querySelectorAll(this.selectors.feedPost)) {
      if (!isElementInViewport(post)) continue;
      const text = post.querySelector(this.selectors.postText)?.textContent?.trim() ?? '';
      if (!text) continue;

      const author =
        post.querySelector(this.selectors.authorName)?.textContent?.trim() || 'LinkedIn Member';
      const id = stableIdForPost(post, text);
      items.push({
        id,
        platform: 'linkedin',
        url: `${origin}/feed/update/${encodeURIComponent(id)}`,
        author,
        text,
        isDM: false,
        media: extractMedia(post),
        capturedAt: now,
      });
    }

    const dm = this.extractMessaging(doc, origin, now);
    if (dm) items.push(dm);
    return items;
  }

  private extractMessaging(
    doc: Document,
    origin: string,
    capturedAt: string,
  ): NormalizedSocialItem | null {
    const entries = [...doc.querySelectorAll(this.selectors.dmMessage)];
    if (entries.length === 0) return null;

    const dmHistory: DmTurn[] = entries
      .slice(-10)
      .map((entry): DmTurn | null => {
        const text = entry.textContent?.trim() ?? '';
        if (!text) return null;
        const isSelf =
          entry.getAttribute('data-sender') === 'self' ||
          entry.className.includes('self') ||
          entry.className.includes('outgoing');
        return {
          sender: isSelf ? 'self' : 'other',
          authorName: isSelf ? 'You' : 'Connection',
          text,
        };
      })
      .filter((t): t is DmTurn => t !== null);

    if (dmHistory.length === 0) return null;
    const path = doc.location?.pathname || '/messaging';
    const threadId = path.split('/').filter(Boolean).pop() || 'active';
    const lastInbound = [...dmHistory].reverse().find((t) => t.sender === 'other') ?? dmHistory.at(-1)!;

    return {
      id: `li-dm-${threadId}`,
      platform: 'linkedin',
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
    return this.scanViewport(document, window.location.origin);
  }

  getVisibleElementMap(doc: Document = document): Map<string, HTMLElement> {
    const map = new Map<string, HTMLElement>();
    for (const post of doc.querySelectorAll<HTMLElement>(this.selectors.feedPost)) {
      const text = post.querySelector(this.selectors.postText)?.textContent?.trim() ?? '';
      if (!text) continue;
      const id = stableIdForPost(post, text);
      if (!map.has(id)) map.set(id, post);
    }
    return map;
  }

  observeViewport(onItems: (items: NormalizedSocialItem[]) => void): () => void {
    return observeDomChanges(document.body, () => {
      const items = this.scanViewport(document, window.location.origin);
      if (items.length > 0) onItems(items);
    });
  }

  private findPostElement(itemId: string): Element | null {
    for (const post of document.querySelectorAll(this.selectors.feedPost)) {
      const text = post.querySelector(this.selectors.postText)?.textContent?.trim() ?? '';
      if (stableIdForPost(post, text) === itemId) return post;
    }
    return null;
  }

  lastError = '';

  async openReplyBox(itemId: string): Promise<boolean> {
    if (itemId.startsWith('li-dm-')) {
      const box = document.querySelector<HTMLElement>(this.selectors.dmEditor);
      box?.focus();
      return box !== null;
    }

    const post = this.findPostElement(itemId);
    if (!post) {
      this.lastError = `Post ${itemId} not in current DOM`;
      return false;
    }
    if (!post.querySelector(this.selectors.commentEditor)) {
      post.querySelector<HTMLElement>(this.selectors.commentButton)?.click();
      for (let i = 0; i < 12; i++) {
        await sleep(120);
        if (post.querySelector(this.selectors.commentEditor)) return true;
      }
    }
    return (
      post.querySelector(this.selectors.commentEditor) !== null ||
      document.querySelector(this.selectors.commentEditor) !== null
    );
  }

  async injectReply(
    itemId: string,
    text: string,
    simulateTyping = false,
    submit = false,
  ): Promise<boolean> {
    const isDm = itemId.startsWith('li-dm-');
    let scope: ParentNode = document;
    let editor: HTMLElement | null = null;

    if (isDm) {
      editor = document.querySelector<HTMLElement>(this.selectors.dmEditor);
    } else {
      const post = this.findPostElement(itemId);
      if (post) scope = post;
      await this.openReplyBox(itemId);
      editor =
        scope.querySelector<HTMLElement>(this.selectors.commentEditor) ??
        document.querySelector<HTMLElement>(this.selectors.commentEditor);
    }
    if (!editor) return false;

    editor.focus();
    const applyChunk = (chunk: string, resetIfFallback: boolean) => {
      const usedExec =
        typeof document.execCommand === 'function' &&
        document.execCommand('insertText', false, chunk);
      if (!usedExec) {
        if (resetIfFallback) {
          editor!.innerHTML = '';
        }
        const current = editor!.textContent ?? '';
        editor!.textContent = resetIfFallback ? chunk : current + chunk;
      }
      editor!.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertText',
          data: chunk,
        }),
      );
    };

    if (!simulateTyping) {
      applyChunk(text, true);
    } else {
      for (let i = 0; i < text.length; i++) {
        applyChunk(text[i], i === 0);
        await sleep(randomBetween(15, 40));
      }
    }

    if (submit) {
      await sleep(180);
      const btnSel = isDm ? this.selectors.dmSendButton : this.selectors.commentSubmitButton;
      const btn =
        scope.querySelector<HTMLButtonElement>(btnSel) ??
        document.querySelector<HTMLButtonElement>(btnSel);
      if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') {
        return false;
      }
      btn.click();
      if (!isDm) {
        const likeBtn = scope.querySelector<HTMLElement>(
          'button[aria-label*="Like"][aria-pressed="false"], button.react-button__trigger[aria-pressed="false"]',
        );
        likeBtn?.click();
      }
    }
    return true;
  }
}
