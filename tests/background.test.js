import { jest, describe, beforeEach, afterEach, test, expect } from '@jest/globals';
import { PASSIVE_LOAD_GRACE_MS } from '../src/utils/constants.js';

let messageListener;
let tabUpdateListener;
let tabActivatedListener;
let webNavigationCompleteListener;
let webNavigationDOMContentLoadedListener;
let webNavigationCommittedListener;
let webNavigationHistoryStateListener;
let webNavigationFragmentListener;
let tabRemovedListener;

const PASSIVE_SCAN_RESULT_PREFIX = 'jsrb_passive_scan';

const poll = (assertion, { interval = 50, timeout = 1000 } = {}) => {
  return new Promise((resolve, reject) => {
    const startTime = Date.now();

    const tryAssert = () => {
      try {
        assertion();
        resolve();
      } catch (error) {
        if (Date.now() - startTime > timeout) {
          reject(error);
        } else {
          setTimeout(tryAssert, interval);
        }
      }
    };
    tryAssert();
  });
};

global.chrome = {
  runtime: {
    getURL: jest.fn(path => `chrome-extension://test-id/${path}`),
    getBrowserInfo: jest.fn().mockResolvedValue({ name: 'Chrome' }),
    onMessage: {
      addListener: jest.fn(listener => {
        messageListener = listener;
      }),
      hasListeners: jest.fn().mockReturnValue(true),
    },
    sendMessage: jest.fn(),
    getContexts: jest.fn().mockResolvedValue([]),
    onStartup: {
      addListener: jest.fn(),
    },
    onInstalled: {
      addListener: jest.fn(),
    },
  },
  tabs: {
    get: jest.fn().mockResolvedValue({ id: 1, url: 'https://example.com' }),
    query: jest.fn().mockResolvedValue([{ id: 1, url: 'https://example.com' }]),
    create: jest.fn(),
    onUpdated: {
      addListener: jest.fn(listener => {
        tabUpdateListener = listener;
      }),
    },
    onActivated: {
      addListener: jest.fn(listener => {
        tabActivatedListener = listener;
      }),
    },
    onRemoved: {
      addListener: jest.fn(listener => {
        tabRemovedListener = listener;
      }),
    },
  },
  webNavigation: {
    onCompleted: {
      addListener: jest.fn(listener => {
        webNavigationCompleteListener = listener;
      }),
    },
    onDOMContentLoaded: {
      addListener: jest.fn(listener => {
        webNavigationDOMContentLoadedListener = listener;
      }),
    },
    onCommitted: {
      addListener: jest.fn(listener => {
        webNavigationCommittedListener = listener;
      }),
    },
    onHistoryStateUpdated: {
      addListener: jest.fn(listener => {
        webNavigationHistoryStateListener = listener;
      }),
    },
    onReferenceFragmentUpdated: {
      addListener: jest.fn(listener => {
        webNavigationFragmentListener = listener;
      }),
    },
  },
  storage: {
    local: {
      get: jest.fn().mockResolvedValue({}),
      set: jest.fn().mockResolvedValue(),
      remove: jest.fn().mockResolvedValue(),
    },
    sync: {
      get: jest.fn().mockResolvedValue({}),
      set: jest.fn().mockResolvedValue(),
    },
    session: {
      get: jest.fn().mockResolvedValue({}),
    }
  },
  action: {
    setIcon: jest.fn(),
    setBadgeText: jest.fn(),
    setBadgeBackgroundColor: jest.fn(),
    setTitle: jest.fn(),
  },
  scripting: {
    insertCSS: jest.fn().mockResolvedValue(),
    executeScript: jest.fn().mockResolvedValue(),
  },
  offscreen: {
    createDocument: jest.fn().mockResolvedValue(),
    closeDocument: jest.fn().mockResolvedValue(),
    hasDocument: jest.fn().mockResolvedValue(false),
  }
};

global.fetch = jest.fn();
global.Worker = jest.fn(() => ({
  postMessage: jest.fn(),
  terminate: jest.fn(),
}));


describe('Background Script Logic', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    messageListener = undefined;
    tabUpdateListener = undefined;
    tabActivatedListener = undefined;
    webNavigationCompleteListener = undefined;
    webNavigationDOMContentLoadedListener = undefined;
    jest.resetModules();
  });

  const loadBackgroundScript = async (mocks) => {
    jest.unstable_mockModule('../src/utils/coreUtils.js', () => ({
      escapeHTML: jest.fn(),
      matchAllWithTimeout: jest.fn(),
      decodeWithOriginalMap: jest.fn(),
      isScannable: jest.fn().mockResolvedValue(true),
      isScanningGloballyEnabled: jest.fn().mockResolvedValue(true),
      isPassiveScanningEnabled: jest.fn().mockResolvedValue(true),
      createLRUCache: jest.fn((size) => {
        const map = new Map();
        return {
          has: (key) => map.has(key),
          get: (key) => map.get(key),
          set: (key, value) => {
            if (map.size >= size) {
              const firstKey = map.keys().next().value;
              map.delete(firstKey);
            }
            map.set(key, value);
          },
          delete: (key) => map.delete(key),
          keys: () => map.keys(),
        };
      }),
      ...mocks?.coreUtils
    }));
    jest.unstable_mockModule('../src/utils/rules.js', () => ({
      secretRules: [],
      ...mocks?.rules,
    }));
    await import('../src/background.js');
  };

  describe('Event Listeners', () => {
    test('onUpdated listener should trigger initial loading state for a scannable page', async () => {
      jest.unstable_mockModule('../src/utils/coreUtils.js', () => ({
      escapeHTML: jest.fn(),
      matchAllWithTimeout: jest.fn(),
      decodeWithOriginalMap: jest.fn(),
        isScannable: jest.fn().mockResolvedValue(true),
        isScanningGloballyEnabled: jest.fn().mockResolvedValue(true),
        isPassiveScanningEnabled: jest.fn().mockResolvedValue(true),
        createLRUCache: jest.fn((size) => {
          const map = new Map();
          return {
            has: (key) => map.has(key),
            get: (key) => map.get(key),
            set: (key, value) => {
              if (map.size >= size) {
                const firstKey = map.keys().next().value;
                map.delete(firstKey);
              }
              map.set(key, value);
            },
            delete: (key) => map.delete(key),
            keys: () => map.keys(),
          };
        }),
      }));
      jest.unstable_mockModule('../src/utils/rules.js', () => ({ secretRules: [] }));

      await import('../src/background.js');

      const tab = { id: 1, url: 'https://example.com' };

      await tabUpdateListener(1, { status: 'loading' }, tab);

      await new Promise(process.nextTick);

      expect(chrome.action.setIcon).toHaveBeenCalledWith(
        expect.objectContaining({ tabId: 1, path: expect.stringContaining('icon-scanning') })
      );
    });

    test('onUpdated listener should set disabled icon if passive scanning is off', async () => {
      jest.unstable_mockModule('../src/utils/coreUtils.js', () => ({
      escapeHTML: jest.fn(),
      matchAllWithTimeout: jest.fn(),
      decodeWithOriginalMap: jest.fn(),
        isScannable: jest.fn().mockResolvedValue(true),
        isScanningGloballyEnabled: jest.fn().mockResolvedValue(true),
        isPassiveScanningEnabled: jest.fn().mockResolvedValue(false),
        createLRUCache: jest.fn((size) => {
          const map = new Map();
          return {
            has: (key) => map.has(key),
            get: (key) => map.get(key),
            set: (key, value) => {
              if (map.size >= size) {
                const firstKey = map.keys().next().value;
                map.delete(firstKey);
              }
              map.set(key, value);
            },
            delete: (key) => map.delete(key),
            keys: () => map.keys(),
          };
        }),
      }));
      jest.unstable_mockModule('../src/utils/rules.js', () => ({ secretRules: [] }));

      await import('../src/background.js');

      const tab = { id: 1, url: 'https://example.com' };

      await tabUpdateListener(1, { status: 'complete' }, tab);
      await new Promise(process.nextTick);

      expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ tabId: 1, text: 'OFF' });
      expect(chrome.action.setTitle).toHaveBeenCalledWith({ tabId: 1, title: 'Scanning is turned off' });
    });

    test('onUpdated listener should do nothing if the URL is not scannable', async () => {
      jest.unstable_mockModule('../src/utils/coreUtils.js', () => ({
      escapeHTML: jest.fn(),
      matchAllWithTimeout: jest.fn(),
      decodeWithOriginalMap: jest.fn(),
        isScannable: jest.fn().mockResolvedValue(false),
        isScanningGloballyEnabled: jest.fn().mockResolvedValue(true),
        isPassiveScanningEnabled: jest.fn().mockResolvedValue(true),
        createLRUCache: jest.fn((size) => {
          const map = new Map();
          return {
            has: (key) => map.has(key),
            get: (key) => map.get(key),
            set: (key, value) => {
              if (map.size >= size) {
                const firstKey = map.keys().next().value;
                map.delete(firstKey);
              }
              map.set(key, value);
            },
            delete: (key) => map.delete(key),
            keys: () => map.keys(),
          };
        }),
      }));
      jest.unstable_mockModule('../src/utils/rules.js', () => ({ secretRules: [] }));

      await import('../src/background.js');
      const tab = { id: 1, url: 'chrome://extensions' };
      await tabUpdateListener(1, { status: 'loading' }, tab);

      expect(chrome.action.setIcon).not.toHaveBeenCalled();
      expect(chrome.action.setBadgeText).not.toHaveBeenCalled();
    });

    test('onRemoved listener should trigger cleanup logic', async () => {
      jest.unstable_mockModule('../src/utils/coreUtils.js', () => ({
      escapeHTML: jest.fn(),
      matchAllWithTimeout: jest.fn(),
      decodeWithOriginalMap: jest.fn(),
        isScannable: jest.fn().mockResolvedValue(true),
        isScanningGloballyEnabled: jest.fn().mockResolvedValue(true),
        isPassiveScanningEnabled: jest.fn().mockResolvedValue(true),
        createLRUCache: jest.fn((size) => {
          const map = new Map();
          const cache = {
            has: (key) => map.has(key),
            get: (key) => map.get(key),
            set: (key, value) => {
              if (map.size >= size) {
                const firstKey = map.keys().next().value;
                map.delete(firstKey);
              }
              map.set(key, value);
            },
            delete: (key) => map.delete(key),
            keys: () => map.keys(),
            [Symbol.iterator]: () => map.entries(),
          };
          cache.set('1|https://example.com', { findingsCount: 1 });
          return cache;
        }),
      }));
      jest.unstable_mockModule('../src/utils/rules.js', () => ({ secretRules: [] }));
      await import('../src/background.js');

      const tab = { id: 1, url: 'https://example.com' };

      tabRemovedListener(tab.id);
      await new Promise(process.nextTick);

      chrome.scripting.executeScript.mockResolvedValue([{
        result: { html: '', inlineScripts: [], externalScripts: [] }
      }]);
      chrome.runtime.sendMessage.mockImplementation((message) => {
        if (message.type === 'scanContent') {
          return new Promise(resolve => {
            setTimeout(() => {
              resolve({ status: 'success', data: [{ id: 'finding' }] });
            }, 100);
          });
        }
      });

      webNavigationCompleteListener({ tabId: tab.id, frameId: 0, url: tab.url });
      tabRemovedListener(tab.id);

      await new Promise(resolve => setTimeout(resolve, 100));

      const storageCalls = chrome.storage.local.set.mock.calls.filter(call => {
        const key = Object.keys(call[0])[0];
        return key.includes('jsrb_passive_scan');
      });

      expect(storageCalls.length).toBe(0);
    });

    test('onRemoved listener should mark tab as removed and cleanup cache', async () => {
      const cacheMap = new Map();
      cacheMap.set('1|https://example.com', { findingsCount: 1 });
      cacheMap.set('2|https://other.com', { findingsCount: 2 });

      jest.unstable_mockModule('../src/utils/coreUtils.js', () => ({
      escapeHTML: jest.fn(),
      matchAllWithTimeout: jest.fn(),
      decodeWithOriginalMap: jest.fn(),
        isScannable: jest.fn().mockResolvedValue(true),
        isScanningGloballyEnabled: jest.fn().mockResolvedValue(true),
        isPassiveScanningEnabled: jest.fn().mockResolvedValue(true),
        createLRUCache: jest.fn(() => ({
          has: (key) => cacheMap.has(key),
          get: (key) => cacheMap.get(key),
          set: (key, value) => cacheMap.set(key, value),
          delete: (key) => cacheMap.delete(key),
          keys: () => cacheMap.keys(),
        })),
      }));
      jest.unstable_mockModule('../src/utils/rules.js', () => ({ secretRules: [] }));
      await import('../src/background.js');

      expect(cacheMap.has('1|https://example.com')).toBe(true);

      tabRemovedListener(1);
      await new Promise(process.nextTick);

      expect(cacheMap.has('1|https://example.com')).toBe(false);
      expect(cacheMap.has('2|https://other.com')).toBe(true);
    });
  });

  describe('Message Handling', () => {
    beforeEach(async () => {
      jest.unstable_mockModule('../src/utils/coreUtils.js', () => ({
      escapeHTML: jest.fn(),
      matchAllWithTimeout: jest.fn(),
      decodeWithOriginalMap: jest.fn(),
        isScannable: jest.fn().mockResolvedValue(true),
        isScanningGloballyEnabled: jest.fn().mockResolvedValue(true),
        isPassiveScanningEnabled: jest.fn().mockResolvedValue(true),
        createLRUCache: jest.fn((size) => {
          const map = new Map();
          return {
            has: (key) => map.has(key),
            get: (key) => map.get(key),
            set: (key, value) => {
              if (map.size >= size) {
                const firstKey = map.keys().next().value;
                map.delete(firstKey);
              }
              map.set(key, value);
            },
            delete: (key) => map.delete(key),
            keys: () => map.keys(),
          };
        }),
      }));
      jest.unstable_mockModule('../src/utils/rules.js', () => ({ secretRules: [] }));
      await import('../src/background.js');
    });

    test('should handle SCAN_PAGE message by injecting scripts', async () => {
      const request = { type: 'SCAN_PAGE', tabId: 1 };
      const sendResponse = jest.fn();

      const isAsync = messageListener(request, {}, sendResponse);
      await new Promise(process.nextTick);

      // overlay.css is loaded by overlay.js via a shadow-root @import, so it must
      // never be injected page-wide (that would leak styles into the website).
      expect(chrome.scripting.insertCSS).not.toHaveBeenCalled();
      expect(chrome.scripting.executeScript).toHaveBeenCalledWith(expect.objectContaining({ files: ["src/overlay/overlay.js"] }));
      expect(sendResponse).toHaveBeenCalledWith({ status: 'ok' });
      expect(isAsync).toBe(true);
    });

    test('should handle OPEN_VIEWER_TAB message by creating a new tab', () => {
      const request = { type: 'OPEN_VIEWER_TAB', storageKey: 'test-key-123' };

      messageListener(request, {}, jest.fn());

      expect(chrome.tabs.create).toHaveBeenCalledWith({
        url: expect.stringContaining('source-viewer.html#test-key-123')
      });
    });

    test('should handle SCANNING_STATE_CHANGED message and update icons when disabled', async () => {
      const request = { type: 'SCANNING_STATE_CHANGED', isEnabled: false };

      messageListener(request, {}, jest.fn());
      await new Promise(process.nextTick);

      expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ tabId: 1, text: 'OFF' });
    });

    test('should handle VERIFY_NPM_PACKAGES and return only vulnerable packages', async () => {
      const request = {
        type: 'VERIFY_NPM_PACKAGES',
        packages: ['@private/package', 'react', '@another/private-one']
      };
      const sendResponse = jest.fn();

      global.fetch
        .mockResolvedValueOnce({ status: 404 })
        .mockResolvedValueOnce({ status: 200 })
        .mockResolvedValueOnce({ status: 404 });

      const isAsync = messageListener(request, {}, sendResponse);
      await new Promise(resolve => setTimeout(resolve, 300));

      expect(global.fetch).toHaveBeenCalledTimes(3);
      expect(sendResponse).toHaveBeenCalledWith(['@private/package', '@another/private-one']);
      expect(isAsync).toBe(true);
    });

    test('should block SCAN_PAGE if scanning is globally disabled', async () => {
      const { isScanningGloballyEnabled } = await import('../src/utils/coreUtils.js');
      isScanningGloballyEnabled.mockResolvedValue(false);
      const request = { type: 'SCAN_PAGE', tabId: 1 };
      const sendResponse = jest.fn();

      messageListener(request, {}, sendResponse);
      await new Promise(process.nextTick);

      expect(chrome.scripting.insertCSS).not.toHaveBeenCalled();
      expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
      expect(sendResponse).toHaveBeenCalledWith({ status: 'disabled' });
    });

    test('should handle VERIFY_NPM_PACKAGES with an empty package list', async () => {
      const request = { type: 'VERIFY_NPM_PACKAGES', packages: [] };
      const sendResponse = jest.fn();

      messageListener(request, {}, sendResponse);
      await new Promise(process.nextTick);

      expect(global.fetch).not.toHaveBeenCalled();
      expect(sendResponse).toHaveBeenCalledWith([]);
    });

    test('should handle PROBE_SOURCE_MAPS message and return valid maps', async () => {
      const request = {
        type: 'PROBE_SOURCE_MAPS',
        urls: ['https://example.com/valid.js.map', 'https://example.com/missing.js.map']
      };
      const sendResponse = jest.fn();

      global.fetch.mockImplementation(async (url, options) => {
        if (url === 'https://example.com/valid.js.map' && options.method === 'HEAD') {
          return {
            ok: true,
            status: 200,
            headers: {
              get: (name) => {
                const headers = {
                  'content-type': 'application/json',
                  'content-length': '5000'
                };
                return headers[name.toLowerCase()] || null;
              }
            }
          };
        }

        return {
          ok: false,
          status: 404,
          headers: {
            get: () => null
          }
        };
      });

      jest.useFakeTimers();

      const isAsync = messageListener(request, {}, sendResponse);

      await jest.runAllTimersAsync();

      expect(global.fetch).toHaveBeenCalledWith('https://example.com/valid.js.map', { method: 'HEAD' });
      expect(global.fetch).toHaveBeenCalledWith('https://example.com/missing.js.map', { method: 'HEAD' });

      expect(sendResponse).toHaveBeenCalledWith(['https://example.com/valid.js.map']);
      expect(isAsync).toBe(true);

      jest.useRealTimers();
    });

    test('should reject sourcemaps with HTML content-type (soft 404s)', async () => {
      const request = {
        type: 'PROBE_SOURCE_MAPS',
        urls: ['https://example.com/soft404.js.map']
      };
      const sendResponse = jest.fn();

      global.fetch.mockImplementation(async (url, options) => {
        return {
          ok: true,
          status: 200,
          headers: {
            get: (name) => {
              const headers = {
                'content-type': 'text/html',
                'content-length': '1000'
              };
              return headers[name.toLowerCase()] || null;
            }
          }
        };
      });

      jest.useFakeTimers();
      const isAsync = messageListener(request, {}, sendResponse);
      await jest.runAllTimersAsync();

      expect(sendResponse).toHaveBeenCalledWith([]);
      expect(isAsync).toBe(true);

      jest.useRealTimers();
    });

    test('should reject sourcemaps with invalid sizes', async () => {
      const request = {
        type: 'PROBE_SOURCE_MAPS',
        urls: [
          'https://example.com/tiny.js.map',
          'https://example.com/huge.js.map',
          'https://example.com/valid.js.map'
        ]
      };
      const sendResponse = jest.fn();

      global.fetch.mockImplementation(async (url, options) => {
        if (url.includes('tiny')) {
          return {
            ok: true,
            status: 200,
            headers: {
              get: (name) => {
                const headers = {
                  'content-type': 'application/json',
                  'content-length': '30'
                };
                return headers[name.toLowerCase()] || null;
              }
            }
          };
        }
        if (url.includes('huge')) {
          return {
            ok: true,
            status: 200,
            headers: {
              get: (name) => {
                const headers = {
                  'content-type': 'application/json',
                  'content-length': '100000000'
                };
                return headers[name.toLowerCase()] || null;
              }
            }
          };
        }
        return {
          ok: true,
          status: 200,
          headers: {
            get: (name) => {
              const headers = {
                'content-type': 'application/json',
                'content-length': '5000'
              };
              return headers[name.toLowerCase()] || null;
            }
          }
        };
      });

      jest.useFakeTimers();
      const isAsync = messageListener(request, {}, sendResponse);
      await jest.runAllTimersAsync();

      expect(sendResponse).toHaveBeenCalledWith(['https://example.com/valid.js.map']);
      expect(isAsync).toBe(true);

      jest.useRealTimers();
    });
  });

  describe('Caching and State Logic', () => {
    beforeEach(async () => {
      jest.unstable_mockModule('../src/utils/coreUtils.js', () => ({
      escapeHTML: jest.fn(),
      matchAllWithTimeout: jest.fn(),
      decodeWithOriginalMap: jest.fn(),
        isScannable: jest.fn().mockResolvedValue(true),
        isScanningGloballyEnabled: jest.fn().mockResolvedValue(true),
        isPassiveScanningEnabled: jest.fn().mockResolvedValue(true),
        createLRUCache: jest.fn((size) => {
          const map = new Map();
          return {
            has: (key) => map.has(key),
            get: (key) => map.get(key),
            set: (key, value) => {
              if (map.size >= size) {
                const firstKey = map.keys().next().value;
                map.delete(firstKey);
              }
              map.set(key, value);
            },
            delete: (key) => map.delete(key),
            keys: () => map.keys(),
          };
        }),
      }));
      jest.unstable_mockModule('../src/utils/rules.js', () => ({ secretRules: [] }));
    });

    test('should use cached results on page completion and not start a new scan', async () => {
      const storageKey = 'jsrb_passive_scan|https://example.com';
      const cachedResult = {
        [storageKey]: {
          status: 'complete',
          results: [{ id: 'test', secret: '123' }],
        }
      };
      chrome.storage.local.get.mockResolvedValue(cachedResult);
      await import('../src/background.js');

      await webNavigationCompleteListener({ tabId: 1, frameId: 0, url: 'https://example.com' });
      await new Promise(resolve => setTimeout(resolve, 100));

      await poll(() => {
        expect(chrome.action.setIcon).toHaveBeenCalledWith(expect.objectContaining({ path: expect.stringContaining('icon-found') }));
        expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ tabId: 1, text: '1' });
      });

      const scrapeCalls = chrome.scripting.executeScript.mock.calls.filter(call => !call[0].hasOwnProperty('args'));
      expect(scrapeCalls.length).toBe(0);

      const allStorageWrites = chrome.storage.local.set.mock.calls;

      allStorageWrites.forEach((call, index) => {
        const storageData = call[0];
        const key = Object.keys(storageData)[0];
        const value = storageData[key];

        if (value && typeof value === 'object' &&
          value.status === 'complete' &&
          'results' in value) {

          expect(value).toHaveProperty('contentMap');
          expect(value.contentMap).not.toBeUndefined();
          expect(typeof value.contentMap).toBe('object');
        }
      }, 10000);
    });
  });

  describe('URL policy enforcement', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      global.fetch = jest.fn();
    });

    test('blocks a private URL from a public page without fetching it', async () => {
      await loadBackgroundScript();
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const { throttledFetch } = await import('../src/background.js');

      const result = await throttledFetch('http://10.0.0.5/app.js', { pageUrl: 'https://app.example.com/' });

      expect(result).toBeNull();
      expect(global.fetch).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toMatch(/^\[JS Recon Buddy\]/);
    });

    test('fetches a private URL from a private page', async () => {
      await loadBackgroundScript();
      global.fetch.mockResolvedValue({ ok: true, url: 'http://localhost/a.js', text: () => Promise.resolve('ok') });
      const { throttledFetch } = await import('../src/background.js');

      const promise = throttledFetch('http://localhost/a.js', { pageUrl: 'http://localhost:8000/' });
      jest.runAllTimers();

      expect(await promise).toBe('ok');
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    test('discards a text response that redirected to a blocked address', async () => {
      await loadBackgroundScript();
      const text = jest.fn(() => Promise.resolve('secret'));
      const cancel = jest.fn(() => Promise.resolve());
      global.fetch.mockResolvedValue({ ok: true, url: 'http://127.0.0.1/secret.js', text, body: { cancel } });
      const { throttledFetch } = await import('../src/background.js');

      const promise = throttledFetch('https://cdn.example.com/a.js', { pageUrl: 'https://app.example.com/' });
      jest.runAllTimers();

      expect(await promise).toBeNull();
      expect(text).not.toHaveBeenCalled();
      expect(cancel).toHaveBeenCalled();
    });

    test('CLASSIFY_URLS reports the final address of a redirect it discarded, once', async () => {
      await loadBackgroundScript();
      global.fetch.mockResolvedValue({ ok: true, url: 'http://127.0.0.1/secret.js', text: () => Promise.resolve('x'), body: null });
      const { throttledFetch } = await import('../src/background.js');
      const page = 'https://app.example.com/';

      const promise = throttledFetch('https://cdn.example.com/a.js', { pageUrl: page });
      jest.runAllTimers();
      await promise;

      const sendResponse = jest.fn();
      messageListener({ type: 'CLASSIFY_URLS', urls: [] }, { tab: { url: page } }, sendResponse);
      expect(sendResponse).toHaveBeenLastCalledWith(['http://127.0.0.1/secret.js']);

      messageListener({ type: 'CLASSIFY_URLS', urls: [] }, { tab: { url: page } }, sendResponse);
      expect(sendResponse).toHaveBeenLastCalledWith([]);
    });

    test('discards a response object that redirected to a blocked address', async () => {
      await loadBackgroundScript();
      global.fetch.mockResolvedValue({ ok: true, status: 200, url: 'http://169.254.169.254/latest/', body: null });
      const { throttledFetch } = await import('../src/background.js');

      const promise = throttledFetch('https://cdn.example.com/a.js', { pageUrl: 'https://app.example.com/', responseType: 'response' });
      jest.runAllTimers();

      expect(await promise).toBeNull();
    });

    test('discards a HEAD probe that redirected to a blocked address', async () => {
      await loadBackgroundScript();
      global.fetch.mockResolvedValue({ ok: true, status: 200, url: 'http://192.168.0.1/app.js.map', body: null });
      const { throttledFetch } = await import('../src/background.js');

      const promise = throttledFetch('https://cdn.example.com/app.js.map', {
        method: 'HEAD', responseType: 'response', pageUrl: 'https://app.example.com/',
      });
      jest.runAllTimers();

      expect(await promise).toBeNull();
    });

    test('FETCH_SCRIPTS takes the page from the sender tab, not from the request', async () => {
      await loadBackgroundScript();
      const sendResponse = jest.fn();

      messageListener({ type: 'FETCH_SCRIPTS', urls: ['http://10.0.0.5/app.js'], pageUrl: 'http://localhost:8000/' },
        { tab: { url: 'https://app.example.com/' } }, sendResponse);
      await jest.runAllTimersAsync();

      expect(global.fetch).not.toHaveBeenCalled();
      expect(sendResponse).toHaveBeenCalledWith([]);
    });
  });

  describe('Throttled Fetch Logic', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    test('should fetch and return text content by default', async () => {
      await loadBackgroundScript();
      const mockResponse = { ok: true, text: () => Promise.resolve('test content') };
      global.fetch.mockResolvedValue(mockResponse);

      const throttledFetch = (await import('../src/background.js')).throttledFetch;
      const promise = throttledFetch('https://example.com/script.js');
      jest.runAllTimers();
      const result = await promise;

      expect(global.fetch).toHaveBeenCalledWith('https://example.com/script.js', { "method": "GET" });
      expect(result).toBe('test content');
    });

    test('should reject text responses larger than the content-size cap', async () => {
      await loadBackgroundScript();
      const mockResponse = {
        ok: true,
        headers: {
          get: (name) => (name.toLowerCase() === 'content-length' ? String(6 * 1024 * 1024) : null),
        },
        text: jest.fn(),
      };
      global.fetch.mockResolvedValue(mockResponse);

      const throttledFetch = (await import('../src/background.js')).throttledFetch;
      const promise = throttledFetch('https://example.com/huge.js');
      jest.runAllTimers();
      const result = await promise;

      expect(result).toBeNull();
      expect(mockResponse.text).not.toHaveBeenCalled();
    });

    test('should warn with the status and URL when a text fetch is not OK', async () => {
      await loadBackgroundScript();
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      global.fetch.mockResolvedValue({ ok: false, status: 404, headers: { get: () => null }, text: jest.fn() });

      const throttledFetch = (await import('../src/background.js')).throttledFetch;
      const promise = throttledFetch('https://example.com/missing.js');
      jest.runAllTimers();
      const result = await promise;

      expect(result).toBeNull();
      expect(warn).toHaveBeenCalledWith('[JS Recon Buddy] Skipped https://example.com/missing.js: HTTP 404');
      warn.mockRestore();
    });

    test('should warn with the URL when a text response exceeds the content-size cap', async () => {
      await loadBackgroundScript();
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      global.fetch.mockResolvedValue({
        ok: true,
        headers: {
          get: (name) => (name.toLowerCase() === 'content-length' ? String(6 * 1024 * 1024) : null),
        },
        text: jest.fn(),
      });

      const throttledFetch = (await import('../src/background.js')).throttledFetch;
      const promise = throttledFetch('https://example.com/huge.js');
      jest.runAllTimers();
      expect(await promise).toBeNull();

      expect(warn).toHaveBeenCalledWith('[JS Recon Buddy] Skipped https://example.com/huge.js: larger than the content size limit');
      warn.mockRestore();
    });

    test('should not warn when a text fetch succeeds', async () => {
      await loadBackgroundScript();
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      global.fetch.mockResolvedValue({ ok: true, headers: { get: () => null }, text: () => Promise.resolve('ok') });

      const throttledFetch = (await import('../src/background.js')).throttledFetch;
      const promise = throttledFetch('https://example.com/good.js');
      jest.runAllTimers();
      await promise;

      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    test('should not warn for a HEAD request or a response-object request with a 404', async () => {
      await loadBackgroundScript();
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const throttledFetch = (await import('../src/background.js')).throttledFetch;

      global.fetch.mockResolvedValue({ ok: false, status: 404, headers: { get: () => null } });
      const head = throttledFetch('https://example.com/check.map', { method: 'HEAD' });
      jest.runAllTimers();
      expect(await head).toBe(false);

      const full = throttledFetch('https://example.com/other.map', { responseType: 'response' });
      jest.runAllTimers();
      expect((await full).status).toBe(404);

      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    test('should return the full response object when specified', async () => {
      await loadBackgroundScript();
      const mockResponse = { status: 404 };
      global.fetch.mockResolvedValue(mockResponse);

      const throttledFetch = (await import('../src/background.js')).throttledFetch;
      const promise = throttledFetch('https://registry.npmjs.org/@private/pkg', { responseType: 'response' });
      jest.runAllTimers();
      const result = await promise;

      expect(result.status).toBe(404);
    });

    test('should respect concurrency and rate limits when fetching scripts', async () => {
      await loadBackgroundScript();
      const request = {
        type: 'FETCH_SCRIPTS',
        urls: ['https://cdn.example.com/1.js', 'https://cdn.example.com/2.js', 'https://cdn.example.com/3.js', 'https://cdn.example.com/4.js', 'https://cdn.example.com/5.js']
      };
      global.fetch.mockResolvedValue({ ok: true, text: () => Promise.resolve('content') });

      messageListener(request, {}, jest.fn());

      expect(global.fetch).toHaveBeenCalledTimes(3);

      await jest.advanceTimersByTimeAsync(1);

      expect(global.fetch).toHaveBeenCalledTimes(3);

      await jest.advanceTimersByTimeAsync(200);

      expect(global.fetch).toHaveBeenCalledTimes(5);
    });

    test('should support HEAD method in throttledFetch and return boolean', async () => {
      await loadBackgroundScript();

      const mockResponse = {
        ok: true,
        status: 200,
        headers: { get: () => null }
      };
      global.fetch.mockResolvedValue(mockResponse);

      const throttledFetch = (await import('../src/background.js')).throttledFetch;

      const promise = throttledFetch('https://example.com/check.map', { method: 'HEAD' });

      jest.runAllTimers();

      const result = await promise;

      expect(global.fetch).toHaveBeenCalledWith('https://example.com/check.map', { method: 'HEAD' });

      expect(result).toBe(true);
    });

    test('should reject oversized FETCH_FROM_CONTENT_SCRIPT responses', async () => {
      await loadBackgroundScript();
      const sendResponse = jest.fn();
      global.fetch.mockResolvedValue({
        ok: true,
        status: 200,
        headers: {
          get: (name) => (name.toLowerCase() === 'content-length' ? String(6 * 1024 * 1024) : null),
        },
      });

      messageListener(
        { type: 'FETCH_FROM_CONTENT_SCRIPT', url: 'https://example.com/huge.map' },
        {},
        sendResponse
      );
      await jest.runAllTimersAsync();

      expect(sendResponse).toHaveBeenCalledWith({
        status: 'error',
        message: 'The response exceeds the maximum content size.',
      });
    });
  });

  describe('Error Handling', () => {
    beforeEach(async () => {
      await loadBackgroundScript();
    });

    test('should log a specific warning if updating UI for a closed tab', async () => {
      jest.useFakeTimers();
      const mockError = new Error('No tab with id: 1');
      chrome.tabs.get.mockRejectedValue(mockError);
      const consoleSpy = jest.spyOn(console, 'warn').mockImplementation(() => { });

      const storageKey = 'jsrb_passive_scan|https://example.com';
      chrome.storage.local.get.mockResolvedValue({
        [storageKey]: {
          status: 'complete',
          results: [{ id: 'finding' }],
          timestamp: Date.now()
        }
      });

      await tabUpdateListener(1, { status: 'loading' }, { id: 1, url: 'https://example.com' });

      await jest.runAllTimersAsync();

      expect(chrome.action.setIcon).not.toHaveBeenCalled();

      consoleSpy.mockRestore();
    });

    test('should log a generic error for other UI update failures', async () => {
      jest.useFakeTimers();
      const mockError = new Error('Permission denied');
      chrome.action.setIcon.mockRejectedValue(mockError);
      chrome.tabs.get.mockResolvedValue({ id: 1, url: 'https://example.com' });
      const consoleSpy = jest.spyOn(console, 'warn').mockImplementation(() => { });

      await loadBackgroundScript();

      chrome.scripting.executeScript.mockResolvedValue([{
        result: { html: '', inlineScripts: [], externalScripts: [] }
      }]);
      chrome.runtime.sendMessage.mockResolvedValue({
        status: 'success',
        data: [{ id: 'finding' }]
      });

      await webNavigationCompleteListener({ tabId: 1, frameId: 0, url: 'https://example.com' });
      await jest.runAllTimersAsync();

      expect(consoleSpy).toHaveBeenCalledWith(
        "[JS Recon Buddy] There was an uncaught error when updating the tab icon: ",
        mockError
      );
      consoleSpy.mockRestore();
    });
  });

  describe('GET_PAGE_SOURCES', () => {
    const TOP = 'https://app.example.com/index.html';
    const topPage = {
      href: TOP,
      html: '<html></html>',
      inlineScripts: ['console.log("top");'],
      externalScripts: ['https://app.example.com/top.js'],
    };
    const framePage = (href, inlineScripts = ['frame();'], externalScripts = []) => ({
      href,
      html: '<frame></frame>',
      inlineScripts,
      externalScripts,
    });
    const FRAME_URL = 'https://cdn.app.example.com/frame.html';
    let sendResponse;

    beforeEach(() => {
      jest.useRealTimers();
      sendResponse = jest.fn();
      globalThis.chrome.webNavigation.getAllFrames = jest.fn().mockResolvedValue([]);
    });

    afterEach(() => {
      delete globalThis.chrome.webNavigation.getAllFrames;
      global.chrome.scripting.executeScript.mockReset();
    });

    const request = () => messageListener({ type: 'GET_PAGE_SOURCES' }, { tab: { id: 7, url: TOP } }, sendResponse);

    test('reads the sender tab and returns the top page scripts, not request data', async () => {
      await loadBackgroundScript();
      global.chrome.scripting.executeScript.mockResolvedValue([{ result: topPage }]);

      expect(request()).toBe(true);
      await poll(() => expect(sendResponse).toHaveBeenCalled());

      expect(global.chrome.scripting.executeScript).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: 7 }, args: [false, true] }));
      const response = sendResponse.mock.calls[0][0];
      expect(response.status).toBe('success');
      expect(response.scripts).toEqual([{ source: 'Inline Script #1', code: 'console.log("top");' }]);
      expect(response.externalScriptUrls).toEqual(['https://app.example.com/top.js']);
    });

    test('a same-site frame is injected by its frame id and its scripts carry the frame URL', async () => {
      await loadBackgroundScript();
      globalThis.chrome.webNavigation.getAllFrames.mockResolvedValue([
        { frameId: 0, parentFrameId: -1, url: TOP },
        { frameId: 3, parentFrameId: 0, url: FRAME_URL },
      ]);
      global.chrome.scripting.executeScript.mockImplementation(async ({ target }) => (
        target.frameIds
          ? [{ frameId: 3, result: framePage(FRAME_URL, ['frame();'], ['https://app.example.com/top.js', 'https://cdn.app.example.com/f.js']) }]
          : [{ result: topPage }]
      ));

      request();
      await poll(() => expect(sendResponse).toHaveBeenCalled());

      expect(global.chrome.scripting.executeScript).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: 7, frameIds: [3] } }));
      const response = sendResponse.mock.calls[0][0];
      expect(response.scripts).toEqual([
        { source: 'Inline Script #1', code: 'console.log("top");' },
        { source: `Main HTML Document (frame ${FRAME_URL})`, code: '<frame></frame>' },
        { source: `Inline Script #1 (frame ${FRAME_URL})`, code: 'frame();' },
      ]);
      expect(response.externalScriptUrls).toEqual(['https://app.example.com/top.js', 'https://cdn.app.example.com/f.js']);
    });

    test('a frame that navigated to another site before injection is dropped', async () => {
      await loadBackgroundScript();
      globalThis.chrome.webNavigation.getAllFrames.mockResolvedValue([
        { frameId: 0, parentFrameId: -1, url: TOP },
        { frameId: 3, parentFrameId: 0, url: FRAME_URL },
      ]);
      global.chrome.scripting.executeScript.mockImplementation(async ({ target }) => (
        target.frameIds
          ? [{ frameId: 3, result: framePage('https://evil.example.net/') }]
          : [{ result: topPage }]
      ));

      request();
      await poll(() => expect(sendResponse).toHaveBeenCalled());

      const response = sendResponse.mock.calls[0][0];
      expect(response.scripts.map(s => s.source)).toEqual(['Inline Script #1']);
    });

    test('a frame that does not answer within 3 seconds is dropped without failing the scan', async () => {
      jest.useFakeTimers();
      try {
        await loadBackgroundScript();
        globalThis.chrome.webNavigation.getAllFrames.mockResolvedValue([
          { frameId: 0, parentFrameId: -1, url: TOP },
          { frameId: 3, parentFrameId: 0, url: FRAME_URL },
        ]);
        global.chrome.scripting.executeScript.mockImplementation(async ({ target }) => (
          target.frameIds ? new Promise(() => { }) : [{ result: topPage }]
        ));

        request();
        await jest.advanceTimersByTimeAsync(3000);

        expect(sendResponse).toHaveBeenCalledTimes(1);
        const response = sendResponse.mock.calls[0][0];
        expect(response.status).toBe('success');
        expect(response.scripts).toEqual([{ source: 'Inline Script #1', code: 'console.log("top");' }]);
      } finally {
        jest.useRealTimers();
      }
    });

    test('when listing frames fails, only the top page is scanned', async () => {
      await loadBackgroundScript();
      globalThis.chrome.webNavigation.getAllFrames.mockRejectedValue(new Error('no frames'));
      global.chrome.scripting.executeScript.mockResolvedValue([{ result: topPage }]);

      request();
      await poll(() => expect(sendResponse).toHaveBeenCalled());

      expect(global.chrome.scripting.executeScript).toHaveBeenCalledTimes(1);
      expect(sendResponse.mock.calls[0][0].scripts).toEqual([{ source: 'Inline Script #1', code: 'console.log("top");' }]);
    });

    test('frames with the same URL get distinct source names', async () => {
      await loadBackgroundScript();
      globalThis.chrome.webNavigation.getAllFrames.mockResolvedValue([
        { frameId: 0, parentFrameId: -1, url: TOP },
        { frameId: 1, parentFrameId: 0, url: 'about:srcdoc' },
        { frameId: 2, parentFrameId: 0, url: 'about:srcdoc' },
      ]);
      global.chrome.scripting.executeScript.mockImplementation(async ({ target }) => (
        target.frameIds
          ? [{ frameId: target.frameIds[0], result: framePage('about:srcdoc', [`frame${target.frameIds[0]}();`]) }]
          : [{ result: topPage }]
      ));

      request();
      await poll(() => expect(sendResponse).toHaveBeenCalled());

      expect(sendResponse.mock.calls[0][0].scripts.map(s => s.source)).toEqual([
        'Inline Script #1',
        'Main HTML Document (frame about:srcdoc)',
        'Inline Script #1 (frame about:srcdoc)',
        'Main HTML Document (frame about:srcdoc #2)',
        'Inline Script #1 (frame about:srcdoc #2)',
      ]);
    });

    test('a long frame URL is cut to 100 characters in its source name', async () => {
      await loadBackgroundScript();
      const longUrl = `data:text/html,${'a'.repeat(300)}`;
      globalThis.chrome.webNavigation.getAllFrames.mockResolvedValue([
        { frameId: 0, parentFrameId: -1, url: TOP },
        { frameId: 1, parentFrameId: 0, url: longUrl },
      ]);
      global.chrome.scripting.executeScript.mockImplementation(async ({ target }) => (
        target.frameIds
          ? [{ frameId: 1, result: framePage(longUrl, ['frame();']) }]
          : [{ result: topPage }]
      ));

      request();
      await poll(() => expect(sendResponse).toHaveBeenCalled());

      const sources = sendResponse.mock.calls[0][0].scripts.map(s => s.source);
      expect(sources).toContain(`Inline Script #1 (frame ${longUrl.slice(0, 100)})`);
    });

    test('a failing top page injection answers with an error', async () => {
      await loadBackgroundScript();
      global.chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));

      request();
      await poll(() => expect(sendResponse).toHaveBeenCalled());

      expect(sendResponse.mock.calls[0][0]).toEqual({ status: 'error', message: 'Cannot access contents of the page' });
    });
  });

  describe('Injected Function: scrapePageContent', () => {
    let scrapePageContent;

    beforeEach(async () => {
      await loadBackgroundScript();
      ({ scrapePageContent } = await import('../src/background.js'));
    });

    afterEach(() => {
      delete globalThis.chrome.dom;
      document.body.innerHTML = '';
    });

    test('returns the page URL and scripts from open and closed shadow roots after document scripts', () => {
      document.body.innerHTML = `
        <script>console.log("light");</script>
        <div id="open-host"></div>
        <closed-host id="closed-host"></closed-host>
      `;
      const openRoot = document.getElementById('open-host').attachShadow({ mode: 'open' });
      openRoot.innerHTML = `<script>console.log("open");</script>`;
      const closedHost = document.getElementById('closed-host');
      const closedRoot = closedHost.attachShadow({ mode: 'closed' });
      closedRoot.innerHTML = `<script src="https://example.com/closed.js"></script>`;
      globalThis.chrome.dom = { openOrClosedShadowRoot: (el) => el.shadowRoot ?? (el.id === 'closed-host' ? closedRoot : null) };

      const result = scrapePageContent();

      expect(result.href).toBe(location.href);
      expect(result.inlineScripts).toEqual(['console.log("light");', 'console.log("open");']);
      expect(result.externalScripts).toEqual(['https://example.com/closed.js']);
    });

    test('an inline SVG is skipped, because the shadow-root lookup only accepts HTML elements', () => {
      document.body.innerHTML = `<svg><circle r="1"></circle></svg><script>console.log("after svg");</script>`;
      globalThis.chrome.dom = {
        openOrClosedShadowRoot: (el) => {
          if (!(el instanceof HTMLElement)) {
            throw new TypeError('Failed to execute openOrClosedShadowRoot: parameter 1 is not of type HTMLElement');
          }
          return null;
        },
      };

      expect(scrapePageContent().inlineScripts).toEqual(['console.log("after svg");']);
    });

    test('the closed-root lookup runs only for custom elements without an open root', () => {
      document.body.innerHTML = `<div id="plain"></div><span></span><my-widget id="custom"></my-widget>`;
      const lookup = jest.fn(() => null);
      globalThis.chrome.dom = { openOrClosedShadowRoot: lookup };

      scrapePageContent();

      expect(lookup).toHaveBeenCalledTimes(1);
      expect(lookup.mock.calls[0][0].id).toBe('custom');
    });

    test('an open root on a plain div is found without the closed-root lookup', () => {
      document.body.innerHTML = `<div id="plain"></div>`;
      document.getElementById('plain').attachShadow({ mode: 'open' }).innerHTML = `<script>console.log("div open");</script>`;
      globalThis.chrome.dom = { openOrClosedShadowRoot: jest.fn(() => null) };

      expect(scrapePageContent().inlineScripts).toEqual(['console.log("div open");']);
      expect(globalThis.chrome.dom.openOrClosedShadowRoot).not.toHaveBeenCalled();
    });

    test('omits the HTML when asked not to return it', () => {
      document.body.innerHTML = `<p>hi</p>`;

      expect(scrapePageContent(false).html).toBe('');
      expect(scrapePageContent().html).toContain('<p>hi</p>');
    });

    test('walks nested shadow roots', () => {
      document.body.innerHTML = `<div id="outer"></div>`;
      const outerRoot = document.getElementById('outer').attachShadow({ mode: 'open' });
      outerRoot.innerHTML = `<div id="inner"></div>`;
      const innerRoot = outerRoot.getElementById('inner').attachShadow({ mode: 'open' });
      innerRoot.innerHTML = `<script>console.log("deep");</script>`;

      expect(scrapePageContent().inlineScripts).toEqual(['console.log("deep");']);
    });

    test('falls back to el.shadowRoot when chrome.dom is unavailable', () => {
      document.body.innerHTML = `<div id="host"></div>`;
      document.getElementById('host').attachShadow({ mode: 'open' }).innerHTML = `<script>console.log("fallback");</script>`;

      expect(scrapePageContent().inlineScripts).toEqual(['console.log("fallback");']);
    });

    test('should correctly separate inline and external scripts from the DOM', () => {
      document.documentElement.innerHTML = `
        <head></head>
        <body>
            <script>console.log("inline 1");</script>
            <script src="https://example.com/script1.js"></script>
            <script>console.log("inline 2");</script>
            <script src="/local/script2.js"></script>
        </body>
      `;

      const result = scrapePageContent();

      expect(result.inlineScripts).toEqual(['console.log("inline 1");', 'console.log("inline 2");']);
      expect(result.externalScripts).toEqual(['https://example.com/script1.js', 'http://localhost/local/script2.js']);
      expect(result.html).toContain('<script src="https://example.com/script1.js"');
    });

    test('should handle a document with no scripts gracefully', () => {
      document.documentElement.innerHTML = `
        <head></head>
        <body>
            <p>No scripts here.</p>
        </body>
      `;

      const result = scrapePageContent();

      expect(result.inlineScripts).toEqual([]);
      expect(result.externalScripts).toEqual([]);
    });
  });

  describe('Passive Scan Queue Bookkeeping', () => {
    const pending = () => new Promise(() => {});
    const deferred = () => {
      let resolve;
      const promise = new Promise(r => { resolve = r; });
      return { promise, resolve };
    };

    beforeEach(() => {
      jest.useRealTimers();
      chrome.tabs.get.mockImplementation(async id => ({ id, url: `https://site${id}.example.com/` }));
      chrome.action.setIcon.mockReset();
      chrome.action.setTitle.mockReset();
      chrome.action.setBadgeText.mockReset();
      chrome.action.setBadgeBackgroundColor.mockReset();
    });

    afterEach(() => {
      chrome.tabs.get.mockResolvedValue({ id: 1, url: 'https://example.com' });
      chrome.scripting.executeScript.mockReset().mockResolvedValue();
      chrome.storage.local.get.mockReset().mockResolvedValue({});
    });

    test('an early-returned queue item must not free a concurrency slot twice', async () => {
      chrome.scripting.executeScript.mockImplementation(pending);
      await loadBackgroundScript();

      await webNavigationCompleteListener({ tabId: 1, frameId: 0, url: 'https://site1.example.com/' });
      await poll(() => expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(1));

      await webNavigationCompleteListener({ tabId: 1, frameId: 0, url: 'https://site1.example.com/' });
      await new Promise(resolve => setTimeout(resolve, 300));

      for (let tabId = 2; tabId <= 8; tabId++) {
        await webNavigationCompleteListener({ tabId, frameId: 0, url: `https://site${tabId}.example.com/` });
      }
      await new Promise(resolve => setTimeout(resolve, 500));

      expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(7);
    });

    test('a skipped run must not remove the in-progress entry of the run that replaced it', async () => {
      const first = deferred();
      chrome.scripting.executeScript
        .mockImplementationOnce(() => first.promise)
        .mockImplementation(pending);
      await loadBackgroundScript();

      await webNavigationCompleteListener({ tabId: 1, frameId: 0, url: 'https://site1.example.com/' });
      await poll(() => expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(1));

      await messageListener({ type: 'FORCE_PASSIVE_RESCAN', tabId: 1 }, {}, jest.fn());
      await poll(() => expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(2));

      first.resolve([{ result: undefined }]);
      await new Promise(resolve => setTimeout(resolve, 100));

      await webNavigationCompleteListener({ tabId: 1, frameId: 0, url: 'https://site1.example.com/' });
      await new Promise(resolve => setTimeout(resolve, 500));

      expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(2);
    });

    test('loading state marker should carry a timestamp', async () => {
      await loadBackgroundScript();

      await tabUpdateListener(1, { status: 'loading' }, { id: 1, url: 'https://site1.example.com/' });
      await new Promise(resolve => setTimeout(resolve, 100));

      const markerWrite = chrome.storage.local.set.mock.calls
        .map(call => call[0])
        .find(data => data['jsrb_passive_scan|https://site1.example.com/']);
      const marker = markerWrite['jsrb_passive_scan|https://site1.example.com/'];

      expect(marker.status).toBe('scanning');
      expect(typeof marker.timestamp).toBe('number');
    });
  });

  describe('Scan outcome storage', () => {
    const PAGE = 'https://site1.example.com/';
    const KEY = `jsrb_passive_scan|${PAGE}`;
    const PAGE2 = 'https://site1.example.com/next';
    const KEY2 = `jsrb_passive_scan|${PAGE2}`;
    const PAGE3 = 'https://site1.example.com/third';
    const KEY3 = `jsrb_passive_scan|${PAGE3}`;
    const deferred = () => {
      let resolve;
      const promise = new Promise(r => { resolve = r; });
      return { promise, resolve };
    };
    let store;
    let pageUrl;
    let tabGone;
    let consoleSpy;

    const engineWith = (handler) => chrome.runtime.sendMessage.mockImplementation(
      async message => (message.type === 'scanContent' ? handler() : undefined)
    );

    const settleScan = async () => {
      await loadBackgroundScript();
      await webNavigationCompleteListener({ tabId: 1, frameId: 0, url: PAGE });
      await poll(() => expect(chrome.scripting.executeScript).toHaveBeenCalled());
      await new Promise(resolve => setTimeout(resolve, 300));
    };

    beforeEach(() => {
      jest.useRealTimers();
      store = new Map();
      pageUrl = PAGE;
      tabGone = false;
      chrome.tabs.get.mockImplementation(async id => {
        if (tabGone) throw new Error(`No tab with id: ${id}.`);
        return { id, url: pageUrl };
      });
      chrome.storage.local.get.mockImplementation(async key => ({ [key]: store.get(key) }));
      chrome.storage.local.set.mockImplementation(async items => {
        Object.entries(items).forEach(([key, value]) => store.set(key, value));
      });
      chrome.storage.local.remove.mockImplementation(async key => { store.delete(key); });
      chrome.scripting.executeScript.mockResolvedValue([{
        result: { html: '<html></html>', inlineScripts: [], externalScripts: [] }
      }]);
      chrome.runtime.sendMessage.mockImplementation(async message => (
        message.type === 'scanContent' ? { status: 'success', data: [] } : undefined
      ));
      consoleSpy = {
        log: jest.spyOn(console, 'log').mockImplementation(() => {}),
        warn: jest.spyOn(console, 'warn').mockImplementation(() => {}),
      };
    });

    afterEach(() => {
      delete global.chrome.webNavigation.getAllFrames;
      consoleSpy.log.mockRestore();
      consoleSpy.warn.mockRestore();
      chrome.tabs.get.mockReset().mockResolvedValue({ id: 1, url: 'https://example.com' });
      chrome.scripting.executeScript.mockReset().mockResolvedValue();
      chrome.storage.local.get.mockReset().mockResolvedValue({});
      chrome.storage.local.set.mockReset().mockResolvedValue();
      chrome.storage.local.remove.mockReset().mockResolvedValue();
      chrome.runtime.sendMessage.mockReset();
    });

    test('a passive scan sends only the top page sources, not its frames', async () => {
      const FRAME = `${PAGE}frame.html`;
      global.chrome.webNavigation.getAllFrames = jest.fn().mockResolvedValue([
        { frameId: 0, parentFrameId: -1, url: PAGE },
        { frameId: 4, parentFrameId: 0, url: FRAME },
      ]);
      chrome.scripting.executeScript.mockImplementation(async ({ target }) => (
        target.frameIds
          ? [{ frameId: 4, result: { href: FRAME, html: '<f></f>', inlineScripts: ['frame();'], externalScripts: [] } }]
          : [{ result: { href: PAGE, html: '<html></html>', inlineScripts: ['top();'], externalScripts: [] } }]
      ));
      let sent;
      chrome.runtime.sendMessage.mockImplementation(async message => {
        if (message.type === 'scanContent') sent = message.allContentSources;
        return message.type === 'scanContent' ? { status: 'success', data: [] } : undefined;
      });

      await settleScan();

      expect(global.chrome.webNavigation.getAllFrames).not.toHaveBeenCalled();
      expect(sent.map(s => s.source)).toEqual(['HTML Document', 'Inline Script #1']);
    });

    test('a failed executeScript leaves an unavailable marker instead of scanning', async () => {
      chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));

      await settleScan();

      expect(store.get(KEY)).toEqual({ status: 'unavailable', timestamp: expect.any(Number) });
      expect(consoleSpy.warn).toHaveBeenCalledWith(
        expect.stringContaining('[JS Recon Buddy]'),
        'Cannot access contents of the page'
      );
    });

    test('a missing host permission is logged with console.log and leaves an unavailable marker', async () => {
      chrome.scripting.executeScript.mockRejectedValue(new Error('Missing host permission for the tab'));

      await settleScan();

      expect(store.get(KEY)).toEqual({ status: 'unavailable', timestamp: expect.any(Number) });
      expect(consoleSpy.log).toHaveBeenCalledWith(
        expect.stringContaining('[JS Recon Buddy]'),
        'Missing host permission for the tab'
      );
      expect(consoleSpy.warn).not.toHaveBeenCalledWith(expect.anything(), 'Missing host permission for the tab');
    });

    test('an empty scrape result leaves an unavailable marker', async () => {
      chrome.scripting.executeScript.mockResolvedValue([]);

      await settleScan();

      expect(store.get(KEY)).toEqual({ status: 'unavailable', timestamp: expect.any(Number) });
    });

    test.each([
      ['No tab with id: 1.'],
      ['Invalid tab ID: 1.'],
    ])('a closed tab (%s) during injection stores nothing and logs nothing as a warning', async (message) => {
      chrome.scripting.executeScript.mockImplementation(async () => {
        tabGone = true;
        throw new Error(message);
      });

      await settleScan();

      expect(store.has(KEY)).toBe(false);
      expect(consoleSpy.warn).not.toHaveBeenCalledWith(expect.anything(), message);
    });

    test('an unavailable page gets the yellow icon with no badge and the unavailable title', async () => {
      chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));

      await settleScan();

      const lastIcon = chrome.action.setIcon.mock.calls.filter(([arg]) => arg.tabId === 1).at(-1)[0];
      const lastBadge = chrome.action.setBadgeText.mock.calls.filter(([arg]) => arg.tabId === 1).at(-1)[0];
      const lastTitle = chrome.action.setTitle.mock.calls.filter(([arg]) => arg.tabId === 1).at(-1)[0];
      expect(lastIcon.path).toContain('icon-scanning-128.png');
      expect(lastBadge.text).toBe('');
      expect(lastTitle.title).toBe("This page can't be scanned");
    });

    test('an engine failure on a first scan stores unavailable instead of removing the entry', async () => {
      engineWith(async () => ({ status: 'error', message: 'boom' }));

      await settleScan();

      expect(store.get(KEY)).toEqual({ status: 'unavailable', timestamp: expect.any(Number) });
    });

    test('a page change during a scan is scanned after the current scan finishes', async () => {
      const first = deferred();
      chrome.scripting.executeScript.mockImplementationOnce(() => first.promise);
      await loadBackgroundScript();
      await webNavigationCompleteListener({ tabId: 1, frameId: 0, url: PAGE });
      await poll(() => expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(1));

      pageUrl = PAGE2;
      await webNavigationCompleteListener({ tabId: 1, frameId: 0, url: PAGE2 });
      await new Promise(resolve => setTimeout(resolve, 300));
      expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(1);

      first.resolve([{ result: { html: '<html></html>', inlineScripts: [], externalScripts: [] } }]);
      await poll(() => expect(store.get(KEY2)?.status).toBe('complete'));
      expect(store.get(KEY2)?.status).not.toBe('scanning');
    });

    test('a page change during a scan re-runs once, for the latest URL only', async () => {
      const first = deferred();
      chrome.scripting.executeScript.mockImplementationOnce(() => first.promise);
      await loadBackgroundScript();
      await webNavigationCompleteListener({ tabId: 1, frameId: 0, url: PAGE });
      await poll(() => expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(1));

      pageUrl = PAGE2;
      await webNavigationCompleteListener({ tabId: 1, frameId: 0, url: PAGE2 });
      pageUrl = PAGE3;
      await webNavigationCompleteListener({ tabId: 1, frameId: 0, url: PAGE3 });
      await new Promise(resolve => setTimeout(resolve, 300));

      first.resolve([{ result: { html: '<html></html>', inlineScripts: [], externalScripts: [] } }]);
      await poll(() => expect(store.get(KEY3)?.status).toBe('complete'));
      expect(store.has(KEY2)).toBe(false);
    });

    test('a tab removed during a scan is not re-run for the page change', async () => {
      const first = deferred();
      chrome.scripting.executeScript.mockImplementationOnce(() => first.promise);
      await loadBackgroundScript();
      await webNavigationCompleteListener({ tabId: 1, frameId: 0, url: PAGE });
      await poll(() => expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(1));

      pageUrl = PAGE2;
      await webNavigationCompleteListener({ tabId: 1, frameId: 0, url: PAGE2 });
      await new Promise(resolve => setTimeout(resolve, 300));
      tabRemovedListener(1);
      tabGone = true;

      first.resolve([{ result: { html: '<html></html>', inlineScripts: [], externalScripts: [] } }]);
      await new Promise(resolve => setTimeout(resolve, 300));
      expect(store.has(KEY2)).toBe(false);
    });

    test('a complete result stored while the scan runs is not overwritten by the failure', async () => {
      const complete = { status: 'complete', results: [], contentMap: {}, timestamp: 1 };
      chrome.scripting.executeScript.mockImplementation(async () => {
        store.set(KEY, complete);
        throw new Error('Cannot access contents of the page');
      });

      await settleScan();

      expect(store.get(KEY)).toBe(complete);
    });

    test('a stored unavailable marker does not stop a later scan', async () => {
      store.set(KEY, { status: 'unavailable', timestamp: Date.now() });

      await settleScan();

      expect(chrome.scripting.executeScript).toHaveBeenCalled();
    });

    test.each([
      ['a throwing executeScript', () => {
        chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));
      }],
      ['an empty scrape result', () => {
        chrome.scripting.executeScript.mockResolvedValue([]);
      }],
      ['a rejecting scan engine', () => {
        engineWith(async () => { throw new Error('Could not establish connection'); });
      }],
      ['an engine error response', () => {
        engineWith(async () => ({ status: 'error', message: 'boom' }));
      }],
      ['an engine error after the tab navigated away', () => {
        engineWith(async () => {
          pageUrl = 'https://other.example.com/';
          return { status: 'error', message: 'boom' };
        });
      }],
      ['a result after the tab was removed', () => {
        engineWith(async () => {
          tabRemovedListener(1);
          return { status: 'success', data: [] };
        });
      }],
      ['a tab closed mid-scan', () => {
        engineWith(async () => {
          tabGone = true;
          return { status: 'error', message: 'boom' };
        });
      }],
    ])('a forced rescan keeps the previous complete result after %s', async (_name, arrange) => {
      const previous = { status: 'complete', results: [{ id: 'old' }], contentMap: {}, timestamp: 1 };
      store.set(KEY, previous);
      arrange();

      await loadBackgroundScript();
      await messageListener({ type: 'FORCE_PASSIVE_RESCAN', tabId: 1 }, {}, jest.fn());
      await poll(() => expect(chrome.scripting.executeScript).toHaveBeenCalled());
      await new Promise(resolve => setTimeout(resolve, 300));

      expect(store.get(KEY)).toEqual(previous);
    });

    test('a failed forced rescan shows the restored findings count on the icon', async () => {
      store.set(KEY, { status: 'complete', results: [{ id: 'old' }], contentMap: {}, timestamp: 1 });
      chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));

      await loadBackgroundScript();
      await messageListener({ type: 'FORCE_PASSIVE_RESCAN', tabId: 1 }, {}, jest.fn());
      await poll(() => expect(chrome.scripting.executeScript).toHaveBeenCalled());
      await new Promise(resolve => setTimeout(resolve, 300));

      const badgeCalls = chrome.action.setBadgeText.mock.calls.filter(([arg]) => arg.tabId === 1);
      expect(badgeCalls.at(-1)[0].text).toBe('1');
      const iconCalls = chrome.action.setIcon.mock.calls.filter(([arg]) => arg.tabId === 1);
      expect(iconCalls.at(-1)[0].path).toContain('icon-found-128.png');
    });

    test.each([
      ['a successful scan', () => {}],
      ['a throwing executeScript', () => {
        chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));
      }],
      ['a missing host permission', () => {
        chrome.scripting.executeScript.mockRejectedValue(new Error('Missing host permission for the tab'));
      }],
      ['an empty scrape result', () => {
        chrome.scripting.executeScript.mockResolvedValue([]);
      }],
      ['a rejecting scan engine', () => {
        engineWith(async () => { throw new Error('Could not establish connection'); });
      }],
      ['an engine error response', () => {
        engineWith(async () => ({ status: 'error', message: 'boom' }));
      }],
      ['an engine error after the tab navigated away', () => {
        engineWith(async () => {
          pageUrl = 'https://other.example.com/';
          return { status: 'error', message: 'boom' };
        });
      }],
      ['a result after the tab was removed', () => {
        engineWith(async () => {
          tabRemovedListener(1);
          return { status: 'success', data: [] };
        });
      }],
      ['a tab closed mid-scan', () => {
        engineWith(async () => {
          tabGone = true;
          return { status: 'error', message: 'boom' };
        });
      }],
    ])('no scanning marker is left after %s', async (_name, arrange) => {
      arrange();

      await settleScan();

      expect(store.get(KEY)?.status).not.toBe('scanning');
    });
  });

  describe('Badge restore on navigation', () => {
    const PAGE = 'https://example.com/';
    const KEY = `${PASSIVE_SCAN_RESULT_PREFIX}|${PAGE}`;
    const flush = async () => {
      for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0));
    };
    const storeComplete = (findings) => chrome.storage.local.get.mockImplementation(async (key) => (
      key === KEY ? { [KEY]: { status: 'complete', results: findings } } : {}
    ));

    beforeEach(() => {
      chrome.tabs.get.mockResolvedValue({ id: 1, url: PAGE });
    });

    afterEach(() => {
      chrome.storage.local.get.mockReset().mockResolvedValue({});
    });

    test('restores a cached count on loading without waiting 400 ms', async () => {
      await loadBackgroundScript();
      storeComplete([{}, {}]);

      tabUpdateListener(1, { status: 'loading' }, { id: 1, url: PAGE });
      await flush();

      expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ tabId: 1, text: '2' });
    });

    test('restores a cached count when the main frame commits', async () => {
      await loadBackgroundScript();
      storeComplete([{}, {}, {}]);

      await webNavigationCommittedListener({ tabId: 1, frameId: 0, url: PAGE });
      await flush();

      expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ tabId: 1, text: '3' });
    });

    test('ignores commits of subframes', async () => {
      await loadBackgroundScript();
      storeComplete([{}]);

      await webNavigationCommittedListener({ tabId: 1, frameId: 5, url: PAGE });
      await flush();

      expect(chrome.action.setBadgeText).not.toHaveBeenCalled();
    });

    test('shows the disabled badge on commit when passive scanning is off', async () => {
      await loadBackgroundScript({ coreUtils: { isPassiveScanningEnabled: jest.fn().mockResolvedValue(false) } });

      await webNavigationCommittedListener({ tabId: 1, frameId: 0, url: PAGE });
      await flush();

      expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ tabId: 1, text: 'OFF' });
    });

    test('uses the browser-relative icon path for a page that is not cached', async () => {
      await loadBackgroundScript();
      chrome.storage.local.get.mockResolvedValue({});

      tabUpdateListener(1, { status: 'loading' }, { id: 1, url: PAGE });
      await flush();

      expect(chrome.action.setIcon).toHaveBeenCalledWith({ tabId: 1, path: 'icons/icon-scanning-128.png' });
    });
  });

  describe('In-page navigation (history state and fragment changes)', () => {
    const PAGE = 'https://example.com/docs#intro';
    const scrapes = () => chrome.scripting.executeScript.mock.calls
      .filter(([options]) => options.func?.name === 'scrapePageContent' && options.target.tabId === 1);
    const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    beforeEach(() => {
      jest.useRealTimers();
      chrome.tabs.get.mockResolvedValue({ id: 1, url: PAGE });
      chrome.scripting.executeScript.mockResolvedValue([{
        result: { href: PAGE, html: '', inlineScripts: [], externalScripts: [] }
      }]);
      chrome.runtime.sendMessage.mockResolvedValue({ status: 'success', data: [] });
    });

    afterEach(() => {
      chrome.scripting.executeScript.mockReset().mockResolvedValue();
      chrome.runtime.sendMessage.mockReset();
      chrome.tabs.get.mockResolvedValue({ id: 1, url: 'https://example.com' });
    });

    test('a fragment change in the main frame starts a passive scan', async () => {
      await loadBackgroundScript();

      await webNavigationFragmentListener({ tabId: 1, frameId: 0, url: PAGE });
      await poll(() => expect(scrapes()).toHaveLength(1));
    });

    test('a history state change in the main frame still starts a passive scan', async () => {
      await loadBackgroundScript();

      await webNavigationHistoryStateListener({ tabId: 1, frameId: 0, url: PAGE });
      await poll(() => expect(scrapes()).toHaveLength(1));
    });

    test('a fragment change in a subframe does not start a passive scan', async () => {
      await loadBackgroundScript();

      await webNavigationFragmentListener({ tabId: 1, frameId: 3, url: PAGE });
      await wait(300);
      expect(scrapes()).toHaveLength(0);
    });

    test('a fragment change on a non-scannable URL does not start a passive scan', async () => {
      await loadBackgroundScript({ coreUtils: { isScannable: jest.fn().mockResolvedValue(false) } });

      await webNavigationFragmentListener({ tabId: 1, frameId: 0, url: 'chrome://settings/#x' });
      await wait(300);
      expect(scrapes()).toHaveLength(0);
    });

    test('a fragment change does not start a passive scan when scanning is disabled', async () => {
      await loadBackgroundScript({ coreUtils: { isScanningGloballyEnabled: jest.fn().mockResolvedValue(false) } });

      await webNavigationFragmentListener({ tabId: 1, frameId: 0, url: PAGE });
      await wait(300);
      expect(scrapes()).toHaveLength(0);
    });
  });

  describe('Load fallback for a page that never finishes loading', () => {
    const PAGE = 'https://example.com/';
    const scrapes = (tabId = 1) => chrome.scripting.executeScript.mock.calls
      .filter(([options]) => options.func.name === 'scrapePageContent' && options.target.tabId === tabId);
    const domContentLoaded = (details = {}) => webNavigationDOMContentLoadedListener({ tabId: 1, frameId: 0, url: PAGE, ...details });

    beforeEach(() => {
      jest.useFakeTimers();
      chrome.tabs.get.mockResolvedValue({ id: 1, url: PAGE });
      chrome.scripting.executeScript.mockResolvedValue([{
        result: { href: PAGE, html: '', inlineScripts: [], externalScripts: [] }
      }]);
      chrome.runtime.sendMessage.mockResolvedValue({ status: 'success', data: [] });
    });

    afterEach(() => {
      jest.useRealTimers();
      delete chrome.webNavigation.getAllFrames;
      chrome.scripting.executeScript.mockReset();
      chrome.runtime.sendMessage.mockReset();
    });

    test('a load that never completes starts exactly one scan after the grace period', async () => {
      await loadBackgroundScript();

      await domContentLoaded();
      await jest.advanceTimersByTimeAsync(PASSIVE_LOAD_GRACE_MS - 1);
      expect(scrapes()).toHaveLength(0);

      await jest.advanceTimersByTimeAsync(1);
      expect(scrapes()).toHaveLength(1);

      await jest.advanceTimersByTimeAsync(60 * 1000);
      expect(scrapes()).toHaveLength(1);
    });

    test('a page that completes within the grace period is scanned once', async () => {
      await loadBackgroundScript();

      await domContentLoaded();
      await webNavigationCompleteListener({ tabId: 1, frameId: 0, url: PAGE });
      await jest.advanceTimersByTimeAsync(PASSIVE_LOAD_GRACE_MS * 2);

      expect(scrapes()).toHaveLength(1);
    });

    test('a scan still running when the grace period ends is not repeated', async () => {
      await loadBackgroundScript();
      chrome.runtime.sendMessage.mockImplementation(() => new Promise(resolve => {
        setTimeout(() => resolve({ status: 'success', data: [] }), PASSIVE_LOAD_GRACE_MS * 2);
      }));

      await domContentLoaded();
      await jest.advanceTimersByTimeAsync(PASSIVE_LOAD_GRACE_MS * 10);

      expect(scrapes()).toHaveLength(1);
    });

    test('a failed page read is not retried by the fallback', async () => {
      await loadBackgroundScript();
      chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));

      await domContentLoaded();
      await jest.advanceTimersByTimeAsync(PASSIVE_LOAD_GRACE_MS * 10);

      expect(scrapes()).toHaveLength(1);
    });

    test('each DOMContentLoaded restarts the grace timer for the tab', async () => {
      await loadBackgroundScript();

      await domContentLoaded();
      await jest.advanceTimersByTimeAsync(PASSIVE_LOAD_GRACE_MS - 1000);
      await domContentLoaded();
      await jest.advanceTimersByTimeAsync(PASSIVE_LOAD_GRACE_MS - 1);
      expect(scrapes()).toHaveLength(0);

      await jest.advanceTimersByTimeAsync(1);
      expect(scrapes()).toHaveLength(1);
    });

    test('a sub-frame DOMContentLoaded does not start a fallback scan', async () => {
      await loadBackgroundScript();

      await domContentLoaded({ frameId: 2 });
      await jest.advanceTimersByTimeAsync(PASSIVE_LOAD_GRACE_MS * 2);

      expect(scrapes()).toHaveLength(0);
    });

    test('a DOMContentLoaded is ignored when passive scanning is disabled', async () => {
      await loadBackgroundScript({
        coreUtils: { isPassiveScanningEnabled: jest.fn().mockResolvedValue(false) },
      });

      await domContentLoaded();
      await jest.advanceTimersByTimeAsync(PASSIVE_LOAD_GRACE_MS * 2);

      expect(scrapes()).toHaveLength(0);
    });

    test('a tab that navigated away before the grace period is not scanned under the new url', async () => {
      await loadBackgroundScript();
      chrome.tabs.get.mockResolvedValue({ id: 1, url: 'https://example.com/next' });

      await domContentLoaded();
      await jest.advanceTimersByTimeAsync(PASSIVE_LOAD_GRACE_MS);

      expect(scrapes()).toHaveLength(0);
    });

    test('a tab closed before the grace period is ignored without an error', async () => {
      await loadBackgroundScript();
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
      chrome.tabs.get.mockRejectedValue(new Error('No tab with id: 1.'));

      await domContentLoaded();
      await jest.advanceTimersByTimeAsync(PASSIVE_LOAD_GRACE_MS);

      expect(scrapes()).toHaveLength(0);
      expect(consoleError).not.toHaveBeenCalled();
      consoleError.mockRestore();
    });

    test('the passive scan reads only the top page in one immediate injection', async () => {
      await loadBackgroundScript();
      chrome.webNavigation.getAllFrames = jest.fn().mockResolvedValue([
        { frameId: 0, parentFrameId: -1, url: PAGE },
        { frameId: 3, parentFrameId: 0, url: PAGE },
      ]);

      await domContentLoaded();
      await jest.advanceTimersByTimeAsync(PASSIVE_LOAD_GRACE_MS);

      expect(chrome.webNavigation.getAllFrames).not.toHaveBeenCalled();
      expect(scrapes()).toHaveLength(1);
      expect(scrapes()[0][0]).toEqual(expect.objectContaining({ target: { tabId: 1 }, args: [true, false], injectImmediately: true }));
    });

    test('passive page and frame injections run immediately', async () => {
      await loadBackgroundScript();
      chrome.webNavigation.getAllFrames = jest.fn().mockResolvedValue([
        { frameId: 0, parentFrameId: -1, url: PAGE },
        { frameId: 3, parentFrameId: 0, url: PAGE },
      ]);
      const sendResponse = jest.fn();
      jest.useRealTimers();

      messageListener({ type: 'GET_PAGE_SOURCES' }, { tab: { id: 7, url: PAGE } }, sendResponse);
      await poll(() => expect(sendResponse).toHaveBeenCalled());

      expect(chrome.scripting.executeScript).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: 7 }, injectImmediately: true }));
      expect(chrome.scripting.executeScript).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: 7, frameIds: [3] }, injectImmediately: true }));
      delete chrome.webNavigation.getAllFrames;
    });
  });
});
