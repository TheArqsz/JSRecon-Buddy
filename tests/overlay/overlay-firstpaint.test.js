import { describe, test, expect, jest } from '@jest/globals';
import path from 'node:path';
import { ROOT, OVERLAY_HTML, OVERLAY_ID, waitFor } from '../helpers/overlayHarness.js';

describe('overlay first paint', () => {
  test('markup is not attached until the stylesheet has loaded', async () => {
    chrome.runtime.getURL = (p) => path.join(ROOT, p);
    global.fetch = jest.fn(async () => ({ text: async () => OVERLAY_HTML }));
    chrome.storage.local.get = jest.fn(async (key) => ({ [key]: { timestamp: Date.now(), results: {}, contentMap: {} } }));
    chrome.storage.sync.get = jest.fn(async () => ({}));
    chrome.runtime.sendMessage = jest.fn(async () => undefined);
    // Hold back the stylesheet load listeners (and drop error listeners) so the test decides when the sheet has loaded.
    const held = [];
    const realAdd = HTMLStyleElement.prototype.addEventListener;
    HTMLStyleElement.prototype.addEventListener = function (type, listener) {
      if (type === 'load') held.push(listener);
      else if (type !== 'error') realAdd.call(this, type, listener);
    };

    try {
      await import(path.join(ROOT, 'src/overlay/overlay.js'));
      const host = await waitFor(() => document.getElementById(OVERLAY_ID));
      const root = host.shadowRoot;
      await waitFor(() => root.querySelector('style'));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(root.querySelector('.scanner')).toBeNull();

      held.forEach((listener) => listener(new Event('load')));
      await waitFor(() => root.querySelector('.scanner'));
    } finally {
      HTMLStyleElement.prototype.addEventListener = realAdd;
    }
  });
});
