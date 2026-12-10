import { describe, test, expect, beforeEach, jest } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { loadOverlay, occ, waitFor, ROOT } from '../helpers/overlayHarness.js';

const SOURCE = 'Inline Script #1';
const contentMap = { [SOURCE]: 'const token = "AKIA_TEST_VALUE";' };
const secretResults = { 'Potential Secrets': { AKIA_TEST_VALUE: [occ(SOURCE, { secretLength: 14 })] } };

const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

describe('overlay.html semantics (G)', () => {
  const html = fs.readFileSync(path.join(ROOT, 'src/overlay/overlay.html'), 'utf8');

  test('no html/body wrappers, no main or h1 elements', () => {
    expect(html).not.toMatch(/<html[\s>]/);
    expect(html).not.toMatch(/<body[\s>]/);
    expect(html).not.toMatch(/<main[\s>]/);
    expect(html).not.toMatch(/<h1[\s>]/);
    expect(html).toMatch(/<h2 class="scanner-overlay__title"/);
    expect(html).toMatch(/<div class="scanner-overlay__results"/);
  });

  test('the scanner container is a labelled dialog', () => {
    expect(html).toMatch(/<div class="scanner"[^>]*role="dialog"/);
    expect(html).toMatch(/<div class="scanner"[^>]*aria-label="[^"]+"/);
  });
});

describe('overlay controls and modals (G)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  test('clickable sources are buttons', async () => {
    const { root } = await loadOverlay({ results: secretResults, contentMap });
    const source = root.querySelector('.clickable-source');
    expect(source.tagName).toBe('BUTTON');
    expect(source.type).toBe('button');
  });

  test('context modal: dialog semantics, focus in, Escape closes modal first, focus returns to opener', async () => {
    const { host, root } = await loadOverlay({ results: secretResults, contentMap });
    const opener = root.querySelector('.clickable-source');
    opener.click();

    const modal = await waitFor(() => root.getElementById('context-modal'));
    const dialog = modal.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-label')).toBeTruthy();

    const close = modal.querySelector('.modal-close');
    expect(close.tagName).toBe('BUTTON');
    expect(close.type).toBe('button');
    expect(close.getAttribute('aria-label')).toBe('Close');
    expect(root.activeElement).toBe(close);

    esc();
    expect(root.getElementById('context-modal')).toBeNull();
    expect(host.isConnected).toBe(true);
    expect(root.activeElement).toBe(opener);

    esc();
    expect(host.isConnected).toBe(false);
  });

  test('source-map modal: dialog, focus, file tree SVG click works, Escape order', async () => {
    const mapUrl = 'https://cdn.example.test/app.js.map';
    const { host, root } = await loadOverlay({
      results: { 'Source Maps': { [mapUrl]: [occ('https://cdn.example.test/app.js')] } },
      contentMap: {},
    });
    chrome.runtime.sendMessage.mockImplementation(async (msg) =>
      msg.type === 'FETCH_FROM_CONTENT_SCRIPT'
        ? { sources: ['src/a.js', 'src/b/c.js'], sourcesContent: ['const a = 1;', 'const c = 3;'] }
        : undefined);

    const opener = root.querySelector('.source-map-link');
    opener.click();

    const modal = await waitFor(() => root.getElementById('context-modal'));
    const dialog = modal.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-label')).toBeTruthy();
    expect(root.activeElement).toBe(modal.querySelector('.modal-close'));

    const svgPath = modal.querySelector('a.file-link[data-filename="src/a.js"] svg path');
    svgPath.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(root.getElementById('code-filename').textContent).toBe('src/a.js');
    expect(root.getElementById('code-content').textContent).toBe('const a = 1;');

    esc();
    expect(root.getElementById('context-modal')).toBeNull();
    expect(host.isConnected).toBe(true);
    expect(root.activeElement).toBe(opener);
    esc();
    expect(host.isConnected).toBe(false);
  });
});
