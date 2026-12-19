import { describe, test, expect, beforeEach, afterEach, jest } from '@jest/globals';
import path from 'node:path';
import { importOverlay, waitFor, OVERLAY_ID, OVERLAY_HTML, ROOT } from '../helpers/overlayHarness.js';
import { isBlockedHttpUrl } from '../../src/utils/urlPolicy.js';

const PAGE = 'https://app.example.com/';
const PAGE_SCRIPT = 'https://app.example.com/_next/static/chunks/pages/index.js';
const MANIFEST = 'https://app.example.com/_next/static/b1/_buildManifest.js';
const chunkUrl = (n) => `https://app.example.com/_next/static/chunks/c${n}.js`;
const SECRET_KEY = 'AKIA' + 'Q3EGXX7ZJ4LKMN2P';
const SECRET_CHUNK = chunkUrl(1);

const manifestCode = `self.__BUILD_MANIFEST=function(s){return{__rewrites:{afterFiles:[{has:f,source:"/signup",destination:f},{source:"/old-api/:path*",destination:"/api/:path*"}]},"/":[s,"static/chunks/pages/index.js","static/css/app.css"],"/about":["static/chunks/pages/about.js"],sortedPages:["/"]}}("static/chunks/framework.js",${Array.from({ length: 60 }, (_, i) => `"static/chunks/c${i + 1}.js"`).join(',')})`;

const findSection = (root, title) =>
  [...root.querySelectorAll('.scanner-overlay__results > details')]
    .find((details) => details.querySelector('summary')?.textContent.startsWith(title));

const sectionItems = (root, title) =>
  [...(findSection(root, title)?.querySelectorAll('ul > li') ?? [])].map((li) => li.textContent);

let fetchCalls;

beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  document.getElementById(OVERLAY_ID)?.remove();
  jest.resetModules();
  chrome.runtime.getURL = (p) => path.join(ROOT, p);
  global.fetch = jest.fn(async () => ({ text: async () => OVERLAY_HTML }));
  chrome.storage.local.get = jest.fn(async () => ({}));
  chrome.storage.sync.get = jest.fn(async (defaults) => defaults);
  fetchCalls = [];
  chrome.runtime.sendMessage = jest.fn(async (msg) => {
    if (msg.type === 'GET_PAGE_SOURCES') {
      return { status: 'success', scripts: [], externalScriptUrls: [PAGE_SCRIPT], privateFrameUrls: [], otherFrameUrls: [] };
    }
    if (msg.type === 'FETCH_NEXTJS_MANIFEST') return { status: 'success', data: manifestCode };
    if (msg.type === 'FETCH_SCRIPTS') {
      fetchCalls.push(msg.urls);
      return msg.urls.map((url) => ({
        source: url,
        code: url === SECRET_CHUNK ? `var key = "${SECRET_KEY}";` : 'var a = 1;',
      }));
    }
    if (msg.type === 'CLASSIFY_URLS') return msg.urls.filter((url) => isBlockedHttpUrl(url, PAGE));
    return undefined;
  });

  document.body.insertAdjacentHTML(
    'beforeend',
    `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ buildId: 'b1', assetPrefix: 'https://app.example.com' })}</script>`
  );
  const pageScript = document.createElement('script');
  pageScript.src = PAGE_SCRIPT;
  document.head.appendChild(pageScript);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('Next.js chunks in the same scan pass', () => {
  test('fetches manifest chunks through FETCH_SCRIPTS, skipping page scripts and honouring the cap', async () => {
    const { root } = await importOverlay();
    await waitFor(() => findSection(root, '[S] External Scripts'));

    const chunkRequest = fetchCalls.find((urls) => urls.includes(chunkUrl(1)));
    expect(chunkRequest).toBeDefined();
    expect(chunkRequest).not.toContain(PAGE_SCRIPT);
    expect(chunkRequest.every((url) => url.includes('/_next/static/chunks/'))).toBe(true);
    expect(chunkRequest.length).toBeLessThanOrEqual(50);
    expect(new Set(chunkRequest).size).toBe(chunkRequest.length);
  });

  test('a finding inside a chunk is reported with the chunk as its source', async () => {
    const { root } = await importOverlay();
    const section = await waitFor(() => findSection(root, '[!] Potential Secrets'));
    expect(section.textContent).toContain(SECRET_CHUNK);
  });

  test('chunks are listed under External Scripts', async () => {
    const { root } = await importOverlay();
    await waitFor(() => findSection(root, '[S] External Scripts'));
    expect(sectionItems(root, '[S] External Scripts')).toContain(SECRET_CHUNK);
  });

  test('literal rewrites and routes are listed under Endpoints', async () => {
    const { root } = await importOverlay();
    await waitFor(() => findSection(root, '[/] Endpoints'));
    const endpoints = sectionItems(root, '[/] Endpoints');
    expect(endpoints.some((item) => item.includes('/signup'))).toBe(true);
    expect(endpoints.some((item) => item.includes('/old-api/:path*'))).toBe(true);
    expect(endpoints.some((item) => item.includes('/api/:path*'))).toBe(true);
    expect(endpoints.some((item) => item.includes('/about'))).toBe(true);
  });

  test('the manifest is requested only once', async () => {
    await importOverlay();
    await waitFor(() => chrome.runtime.sendMessage.mock.calls.some(([msg]) => msg.type === 'CLASSIFY_URLS'));
    const manifestRequests = chrome.runtime.sendMessage.mock.calls.filter(([msg]) => msg.type === 'FETCH_NEXTJS_MANIFEST');
    expect(manifestRequests).toHaveLength(1);
  });
});

describe('Next.js chunk cap and failure handling', () => {
  const withSendMessage = (override) => {
    const base = chrome.runtime.sendMessage;
    chrome.runtime.sendMessage = jest.fn(async (msg) => override(msg) ?? base(msg));
  };

  test('known page scripts are skipped before the cap of new chunks is applied', async () => {
    const known = Array.from({ length: 10 }, (_, i) => chunkUrl(i + 1));
    withSendMessage((msg) => {
      if (msg.type === 'GET_PAGE_SOURCES') {
        return { status: 'success', scripts: [], externalScriptUrls: [PAGE_SCRIPT, ...known], privateFrameUrls: [], otherFrameUrls: [] };
      }
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { root } = await importOverlay();
    await waitFor(() => findSection(root, '[S] External Scripts'));

    const chunkRequest = fetchCalls.find((urls) => urls.includes(chunkUrl(11)));
    expect(chunkRequest).toHaveLength(50);
    expect(chunkRequest.some((url) => known.includes(url) || url === PAGE_SCRIPT)).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('skipped 2.'));
  });

  test('a failing chunk fetch is logged and the scan still completes', async () => {
    withSendMessage((msg) => {
      if (msg.type === 'FETCH_SCRIPTS' && msg.urls.includes(chunkUrl(1))) throw new Error('boom');
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { root } = await importOverlay();
    await waitFor(() => findSection(root, '[/] Endpoints'));

    expect(warn).toHaveBeenCalledWith('[JS Recon Buddy] Error fetching Next.js chunks:', expect.any(Error));
    expect(sectionItems(root, '[S] External Scripts').some((item) => item.includes(PAGE_SCRIPT))).toBe(true);
    expect(sectionItems(root, '[/] Endpoints').some((item) => item.includes('/signup'))).toBe(true);
    expect(findSection(root, '[!] Potential Secrets')).toBeUndefined();
    const classify = chrome.runtime.sendMessage.mock.calls.find(([msg]) => msg.type === 'CLASSIFY_URLS');
    expect(classify[0].urls).not.toContain(chunkUrl(1));
  });
});
