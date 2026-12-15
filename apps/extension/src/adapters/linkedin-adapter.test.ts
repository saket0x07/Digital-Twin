import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { LinkedInAdapter } from './linkedin-adapter.ts';

function setGlobalDom(html: string, url = 'https://www.linkedin.com/feed/') {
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

describe('LinkedInAdapter DOM extraction & Quill injection', () => {
  it('extracts Ember feed articles with ARIA/semantic fallbacks', () => {
    const dom = setGlobalDom(`
      <main>
        <div role="article" data-urn="urn:li:activity:777">
          <span class="update-components-actor__name">Grace Hopper</span>
          <div class="update-components-text">Compiler optimizations for inference graphs.</div>
          <img src="https://media.licdn.com/arch.png" alt="Architecture" />
          <button aria-label="Comment on Grace Hopper's post">Comment</button>
        </div>
      </main>
    `);

    const adapter = new LinkedInAdapter();
    assert.equal(adapter.matchesHost('www.linkedin.com'), true);
    assert.equal(adapter.matchesHost('x.com'), false);

    const items = adapter.scanViewport(dom.window.document, 'https://www.linkedin.com');
    assert.equal(items.length, 1);
    assert.equal(items[0].id, 'urn:li:activity:777');
    assert.equal(items[0].author, 'Grace Hopper');
    assert.equal(items[0].media.length, 1);
  });

  it('opens Quill comment editor and injects formatted text with InputEvent', async () => {
    const dom = setGlobalDom(`
      <div role="article" data-urn="urn:li:activity:888">
        <div class="update-components-text">Sharing our open-source agent eval suite.</div>
        <button aria-label="Comment">Comment</button>
        <button aria-label="Like" aria-pressed="false">Like</button>
      </div>
      <div id="quill-host"></div>
    `);
    const doc = dom.window.document;
    let submitted = false;
    let liked = false;
    doc.querySelector('button[aria-label="Like"]')!.addEventListener('click', () => {
      liked = true;
    });
    doc.querySelector('button[aria-label="Comment"]')!.addEventListener('click', () => {
      doc.getElementById('quill-host')!.innerHTML =
        '<div class="ql-editor" contenteditable="true"><p><br></p></div>' +
        '<button class="comments-comment-box__submit-button">Post</button>';
      doc
        .querySelector('.comments-comment-box__submit-button')!
        .addEventListener('click', () => {
          submitted = true;
        });
    });

    let inputDispatched = false;
    doc.addEventListener('input', (e) => {
      if ((e as InputEvent).inputType === 'insertText') inputDispatched = true;
    });

    const adapter = new LinkedInAdapter();
    const ok = await adapter.injectReply(
      'urn:li:activity:888',
      'Great benchmark.\n\nHow are you scoring regression drift?',
      false,
      true,
    );
    assert.equal(ok, true);
    assert.equal(inputDispatched, true);
    assert.equal(submitted, true);
    assert.equal(liked, true);
    assert.ok(doc.querySelector('.ql-editor')?.textContent?.includes('regression drift?'));
  });
});
