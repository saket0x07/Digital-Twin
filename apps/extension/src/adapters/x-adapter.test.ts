import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { XAdapter } from './x-adapter.ts';

function setGlobalDom(html: string, url = 'https://x.com/home') {
  const dom = new JSDOM(html, { url });
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.InputEvent = dom.window.InputEvent;
  g.HTMLElement = dom.window.HTMLElement;
  return dom;
}

afterEach(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  delete g.window;
  delete g.document;
  delete g.InputEvent;
  delete g.HTMLElement;
});

describe('XAdapter DOM extraction & injection', () => {
  it('extracts feed tweets with author, media, and engagement metrics', () => {
    const dom = setGlobalDom(`
      <main>
        <article data-testid="tweet">
          <div data-testid="User-Name">Ada Lovelace @ada_dev · 2h</div>
          <a href="/ada_dev/status/1890001">link</a>
          <div data-testid="tweetText">Just open-sourced our fast pgvector indexer.</div>
          <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/chart.png" alt="Latency chart" /></div>
          <button data-testid="reply" aria-label="14 Replies"></button>
          <button data-testid="retweet" aria-label="32 Reposts"></button>
          <button data-testid="like" aria-label="1,204 Likes"></button>
        </article>
        <article data-testid="tweet">
          <span>Ad</span>
          <div data-testid="tweetText">Promoted ad without status link</div>
        </article>
        <div role="article">
          <a href="/sahil_baishya/status/999001">2h</a>
          <div lang="en" dir="auto">If you are in tech, let us connect!</div>
        </div>
      </main>
    `);

    const adapter = new XAdapter();
    assert.equal(adapter.matchesHost('x.com'), true);
    assert.equal(adapter.matchesHost('linkedin.com'), false);

    const items = adapter.scanViewport(dom.window.document, 'https://x.com');
    assert.equal(items.length, 2);
    assert.equal(items[1].author, 'sahil_baishya');
    assert.equal(items[1].authorHandle, '@sahil_baishya');
    assert.deepEqual(
      {
        id: items[0].id,
        author: items[0].author,
        handle: items[0].authorHandle,
        text: items[0].text,
        mediaCount: items[0].media.length,
        likes: items[0].engagement?.likes,
      },
      {
        id: '1890001',
        author: 'Ada Lovelace',
        handle: '@ada_dev',
        text: 'Just open-sourced our fast pgvector indexer.',
        mediaCount: 1,
        likes: 1204,
      },
    );
  });

  it('extracts up to last 10 DM turns from X Messages', () => {
    const turns = Array.from({ length: 12 }, (_, i) => {
      const cls = i % 2 === 0 ? 'incoming' : 'outgoing';
      return `<div data-testid="messageEntry" class="${cls}">Turn ${i + 1}</div>`;
    }).join('');
    const dom = setGlobalDom(`<section>${turns}</section>`, 'https://x.com/messages/987');

    const adapter = new XAdapter();
    const items = adapter.scanViewport(dom.window.document, 'https://x.com');
    assert.equal(items.length, 1);
    assert.equal(items[0].isDM, true);
    assert.equal(items[0].id, 'dm-987');
    assert.equal(items[0].dmHistory?.length, 10);
    assert.equal(items[0].dmHistory?.[0].text, 'Turn 3');
    assert.equal(items[0].dmHistory?.[9].sender, 'self');
  });

  it('opens reply box, injects into dialog (not home composer), and clicks Send when submit=true', async () => {
    const dom = setGlobalDom(`
      <div id="home-composer">
        <div data-testid="tweetTextarea_0" contenteditable="true"></div>
      </div>
      <article data-testid="tweet">
        <a href="/founder/status/4242">link</a>
        <div data-testid="tweetText">Looking for feedback on our RAG pipeline</div>
        <button data-testid="reply">Reply</button>
        <button data-testid="like">Like</button>
      </article>
      <div id="composer-slot"></div>
    `);

    const doc = dom.window.document;
    let submitted = false;
    let liked = false;
    doc.querySelector('[data-testid="like"]')!.addEventListener('click', () => {
      liked = true;
    });
    const replyBtn = doc.querySelector('[data-testid="reply"]')!;
    replyBtn.addEventListener('click', () => {
      doc.getElementById('composer-slot')!.innerHTML = `
        <button data-testid="tweetButtonInline" disabled aria-disabled="true">Disabled Inline</button>
        <div role="dialog">
          <div data-testid="tweetTextarea_0" contenteditable="true"></div>
          <button data-testid="tweetButtonInline">Reply</button>
        </div>
      `;
      doc.querySelector('[role="dialog"] button')!.addEventListener('click', () => {
        submitted = true;
      });
    });

    const adapter = new XAdapter();
    const ok = await adapter.injectReply(
      '4242',
      'Curious how you tuned chunk overlap?',
      false,
      true,
    );
    assert.equal(ok, true);
    assert.equal(submitted, true);
    assert.equal(liked, true);
    assert.equal(doc.querySelector('#home-composer [data-testid="tweetTextarea_0"]')?.textContent, '');
    assert.equal(
      doc.querySelector('[role="dialog"] [data-testid="tweetTextarea_0"]')?.textContent,
      'Curious how you tuned chunk overlap?',
    );
  });

  it('captures thread/quoted context and maps visible elements by item id', () => {
    const dom = setGlobalDom(
      `
      <main>
        <article data-testid="tweet">
          <div data-testid="User-Name">Tanuj @tanujDE3180 · 4h</div>
          <a href="/tanujDE3180/status/100">link</a>
          <div data-testid="tweetText">Remove .env from git tracking first</div>
        </article>
        <article data-testid="tweet">
          <div data-testid="User-Name">Sakshi @SakshiSugandhi · 4h</div>
          <a href="/SakshiSugandhi/status/101">link</a>
          <div>Replying to @tanujDE3180</div>
          <div data-testid="tweetText">Use git rm --cached .env</div>
        </article>
      </main>
    `,
      'https://x.com/tanujDE3180/status/100',
    );
    const adapter = new XAdapter();
    const items = adapter.scanViewport(dom.window.document, 'https://x.com');
    assert.equal(items.length, 2);
    assert.ok(items[1].threadContext?.some((c) => c.includes('Replying to @tanujDE3180')));
    assert.ok(items[1].threadContext?.some((c) => c.includes('Remove .env from git tracking first')));
    const elMap = adapter.getVisibleElementMap(dom.window.document);
    assert.equal(elMap.size, 2);
    assert.ok(elMap.has('100') && elMap.has('101'));
  });
});
