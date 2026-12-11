import { describe, test, expect, beforeEach, afterEach, jest } from '@jest/globals';
import path from 'node:path';
import { importOverlay, waitFor, OVERLAY_ID, OVERLAY_HTML, ROOT } from '../helpers/overlayHarness.js';
import { isBlockedHttpUrl } from '../../src/utils/urlPolicy.js';

const PAGE = 'https://app.example.com/';
const VENDOR = 'https://10.0.0.9/vendor.js';
const MAP = 'http://10.0.0.9/app.js.map';
const SAFE_MAP = 'app.js.map';

const findSection = (root, title) =>
  [...root.querySelectorAll('.scanner-overlay__results > details')]
    .find((details) => details.querySelector('summary')?.textContent.startsWith(title));

beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  document.getElementById(OVERLAY_ID)?.remove();
  jest.resetModules();
  chrome.runtime.getURL = (p) => path.join(ROOT, p);
  global.fetch = jest.fn(async () => ({ text: async () => OVERLAY_HTML }));
  chrome.storage.local.get = jest.fn(async () => ({}));
  chrome.storage.sync.get = jest.fn(async (defaults) => defaults);
  chrome.runtime.sendMessage = jest.fn(async (msg) => {
    if (msg.type === 'GET_PAGE_SOURCES') return { status: 'success', scripts: [], externalScriptUrls: [VENDOR], privateFrameUrls: [], otherFrameUrls: [] };
    if (msg.type === 'FETCH_SCRIPTS') return [];
    if (msg.type === 'CLASSIFY_URLS') return msg.urls.filter((url) => isBlockedHttpUrl(url, PAGE));
    return undefined;
  });

  const vendor = document.createElement('script');
  vendor.src = VENDOR;
  document.head.appendChild(vendor);
  const inline = document.createElement('script');
  inline.type = 'text/x-scanned';
  inline.textContent = `var a = 1;\n//# sourceMappingURL=${MAP}\n//# sourceMappingURL=${SAFE_MAP}`;
  document.head.appendChild(inline);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('Local/Private References', () => {
  test('lists blocked script and source map URLs in their own section, with a Copy button', async () => {
    const { root } = await importOverlay();
    const section = await waitFor(() => findSection(root, '[!] Local/Private References'));

    const items = [...section.querySelectorAll('ul > li')].map((li) => li.textContent);
    expect(items.sort()).toEqual([MAP, VENDOR].sort());
    expect(section.querySelector('button.btn--copy-section')).not.toBeNull();
  });

  test('blocked URLs are not listed as External Scripts or Source Maps', async () => {
    const { root } = await importOverlay();
    await waitFor(() => findSection(root, '[!] Local/Private References'));

    const external = findSection(root, '[S] External Scripts');
    expect(external?.textContent ?? '').not.toContain(VENDOR);
    expect(root.querySelector(`a.source-map-link[data-url="${MAP}"]`)).toBeNull();
    expect(findSection(root, '[M] Source Maps').textContent).toContain(SAFE_MAP);
  });

  test('a redirect that the background discarded is listed by its final address', async () => {
    const REDIRECTED = 'http://127.0.0.1/secret.js';
    chrome.runtime.sendMessage.mockImplementation(async (msg) => {
      if (msg.type === 'FETCH_SCRIPTS') return [];
      if (msg.type === 'CLASSIFY_URLS') return [...msg.urls.filter((url) => isBlockedHttpUrl(url, PAGE)), REDIRECTED];
      return undefined;
    });
    const { root } = await importOverlay();
    const section = await waitFor(() => findSection(root, '[!] Local/Private References'));

    expect([...section.querySelectorAll('ul > li')].map((li) => li.textContent)).toContain(REDIRECTED);
  });

  test('the section is part of the export', async () => {
    const { root } = await importOverlay();
    await waitFor(() => findSection(root, '[!] Local/Private References'));
    const exported = [];
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() {
      exported.push(JSON.parse(decodeURIComponent(this.getAttribute('href').split(',').slice(1).join(','))));
    });

    root.getElementById('export-button').click();

    expect(Object.keys(exported[0].findings['Local/Private References'])).toEqual(expect.arrayContaining([MAP, VENDOR]));
  });
});
