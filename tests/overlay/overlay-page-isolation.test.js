import { describe, test, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { loadOverlay, occ, waitFor } from '../helpers/overlayHarness.js';

const SOURCE = 'Inline Script #1';
const contentMap = { [SOURCE]: 'const token = "AKIA_TEST_VALUE";' };
const secrets = { 'Potential Secrets': { AKIA_TEST_VALUE: [occ(SOURCE, { secretLength: 14 })] } };
const mapUrl = 'https://cdn.example.test/app.js.map';

/** Records every anchor click with the root it lives in, and every node appended to document.body. */
function recordDownloads() {
  const downloads = [];
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() {
    downloads.push({ download: this.download, root: this.getRootNode() });
  });
  const bodyAppend = jest.spyOn(document.body, 'appendChild');
  return { downloads, bodyAppend };
}

beforeEach(() => {
  URL.createObjectURL = jest.fn(() => 'blob:test');
  URL.revokeObjectURL = jest.fn();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('overlay keeps its DOM away from the page', () => {
  test('the shadow root is closed, yet the overlay still renders', async () => {
    const { host, root } = await loadOverlay({ results: secrets, contentMap });
    expect(host.shadowRoot).toBeNull();
    expect(root.querySelector('.scanner-overlay__results > *')).not.toBeNull();
  });

  test('export downloads through the shadow root, not document.body', async () => {
    const { root } = await loadOverlay({ results: secrets, contentMap });
    const { downloads, bodyAppend } = recordDownloads();

    root.getElementById('export-button').click();

    expect(downloads).toHaveLength(1);
    expect(downloads[0].root).toBe(root);
    expect(bodyAppend).not.toHaveBeenCalled();
  });

  test('source-map modal downloads go through the shadow root, not document.body', async () => {
    const { root } = await loadOverlay({
      results: { 'Source Maps': { [mapUrl]: [occ('https://cdn.example.test/app.js')] } },
      contentMap: {},
    });
    chrome.runtime.sendMessage.mockImplementation(async (msg) =>
      msg.type === 'FETCH_FROM_CONTENT_SCRIPT'
        ? { sources: ['src/a.js'], sourcesContent: ['const a = 1;'] }
        : undefined);
    root.querySelector('.source-map-link').click();
    const modal = await waitFor(() => root.getElementById('context-modal'));
    modal.querySelector('a.file-link[data-filename="src/a.js"] svg path')
      .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    const { downloads, bodyAppend } = recordDownloads();
    root.getElementById('download-file-button').click();
    root.getElementById('download-all-button').click();

    expect(downloads).toHaveLength(2);
    expect(downloads.every((d) => d.root === root)).toBe(true);
    expect(bodyAppend).not.toHaveBeenCalled();
  });
});
