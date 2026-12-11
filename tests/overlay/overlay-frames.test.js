import { describe, test, expect, beforeEach, afterEach, jest } from '@jest/globals';
import path from 'node:path';
import { importOverlay, loadOverlay, waitFor, OVERLAY_ID, OVERLAY_HTML, ROOT } from '../helpers/overlayHarness.js';
import { isBlockedHttpUrl } from '../../src/utils/urlPolicy.js';

const PAGE = 'https://app.example.com/';
const FRAME = 'https://frame.example.com/f.html';
const PRIVATE_FRAME = 'http://127.0.0.1:9000/frame.html';
const OTHER_FRAME = 'https://ads.example.net/slot.html';
const FRAME_SOURCE = `Inline Script #1 (frame ${FRAME})`;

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
    if (msg.type === 'GET_PAGE_SOURCES') {
      return {
        status: 'success',
        scripts: [{ source: FRAME_SOURCE, code: 'const key = "AKIA' + 'Q7X3PLMN2RT5KWZB";' }],
        externalScriptUrls: [],
        privateFrameUrls: [PRIVATE_FRAME],
        otherFrameUrls: [OTHER_FRAME],
      };
    }
    if (msg.type === 'FETCH_SCRIPTS') return [];
    if (msg.type === 'CLASSIFY_URLS') return msg.urls.filter((url) => isBlockedHttpUrl(url, PAGE));
    return undefined;
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('frame sources in the active scan', () => {
  test('a private frame URL is listed under Local/Private References', async () => {
    const { root } = await importOverlay();
    const section = await waitFor(() => findSection(root, '[!] Local/Private References'));

    expect([...section.querySelectorAll('ul > li')].map((li) => li.textContent)).toEqual([PRIVATE_FRAME]);
    expect(section.querySelector('a')).toBeNull();
    expect(section.querySelector('.frame-link')).toBeNull();
  });

  test('other-site frame URLs are listed under Other Frames as links with a Copy button', async () => {
    const { root } = await importOverlay();
    const section = await waitFor(() => findSection(root, '[?] Other Frames'));

    const link = section.querySelector('ul > li > a');
    expect(link?.textContent).toBe(OTHER_FRAME);
    expect(link?.getAttribute('href')).toBe(OTHER_FRAME);
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link?.classList.contains('script-link')).toBe(false);
    expect(link?.classList.contains('frame-link')).toBe(true);
    expect(section.querySelector('button.btn--copy-section')).not.toBeNull();
  });

  test('Copy on Other Frames copies the frame URLs', async () => {
    const writeText = jest.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    const { root } = await importOverlay();
    const section = await waitFor(() => findSection(root, '[?] Other Frames'));

    section.querySelector('button.btn--copy-section').click();

    await waitFor(() => writeText.mock.calls.length > 0);
    expect(writeText).toHaveBeenCalledWith(OTHER_FRAME);
  });

  test('Other Frames is part of the export', async () => {
    const { root } = await importOverlay();
    await waitFor(() => findSection(root, '[?] Other Frames'));
    const exported = [];
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() {
      exported.push(JSON.parse(decodeURIComponent(this.getAttribute('href').split(',').slice(1).join(','))));
    });

    root.getElementById('export-button').click();

    expect(Object.keys(exported[0].findings['Other Frames'])).toEqual([OTHER_FRAME]);
  });

  test('Other Frames restored from the cache is rendered', async () => {
    const { root } = await loadOverlay({ results: { 'Other Frames': { [OTHER_FRAME]: [] } } });

    const section = await waitFor(() => findSection(root, '[?] Other Frames'));
    expect([...section.querySelectorAll('ul > li')].map((li) => li.textContent)).toEqual([OTHER_FRAME]);
  });

  test('a finding in a frame script shows the frame and is not listed as an external script', async () => {
    const { root } = await importOverlay();
    await waitFor(() => root.querySelector(`button.clickable-source[data-source="${FRAME_SOURCE}"]`));

    const external = findSection(root, '[S] External Scripts');
    expect(external?.textContent ?? '').not.toContain(FRAME);
    expect(root.querySelector(`a.script-link[data-source-key="${FRAME}"]`)).toBeNull();
  });
});
