import { buildStableSelector, serializeElement } from '../src/shared/elementSnapshot';

describe('element snapshot', () => {
  it('keeps only allowed attributes and truncates content', () => {
    document.body.innerHTML = `
      <main>
        <button
          id="submit-btn"
          class="ignored"
          onclick="alert('x')"
          aria-label="Primary submit"
          data-testid="submit-button"
          role="button"
        >${'a'.repeat(700)}</button>
      </main>
    `;

    const button = document.querySelector('button') as HTMLButtonElement;
    button.getBoundingClientRect = () =>
      ({ x: 10, y: 20, width: 120, height: 32 } as DOMRect);

    const snapshot = serializeElement(button, {
      url: 'https://example.com',
      capturedAt: '2026-01-01T00:00:00.000Z'
    });

    expect(snapshot.tagName).toBe('button');
    expect(snapshot.selector).toBe('#submit-btn');
    expect(snapshot.text.length).toBeLessThanOrEqual(600);
    expect(snapshot.attributes).toEqual({
      id: 'submit-btn',
      'aria-label': 'Primary submit',
      'data-testid': 'submit-button',
      role: 'button'
    });
    expect(snapshot.bounds).toEqual({ x: 10, y: 20, width: 120, height: 32 });
    expect(snapshot.url).toBe('https://example.com');
    expect(snapshot.capturedAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('builds a stable nested selector without ids', () => {
    document.body.innerHTML = `
      <div>
        <ul>
          <li>first</li>
          <li><span>second</span></li>
        </ul>
      </div>
    `;

    const target = document.querySelector('span') as HTMLSpanElement;
    const selector = buildStableSelector(target);

    expect(selector).toBe('body > div > ul > li:nth-of-type(2) > span');
  });
});
