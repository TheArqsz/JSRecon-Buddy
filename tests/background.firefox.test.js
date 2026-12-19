
import { jest, describe, beforeEach, test, expect } from '@jest/globals';

let webNavigationListener;

describe('Firefox Worker Code Path', () => {

  beforeEach(() => {
    jest.clearAllMocks();
    jest.resetModules();
    webNavigationListener = undefined;

    delete global.browser;

    global.fetch = jest.fn();
  });

  test('Firefox: Worker must be created (not offscreen)', async () => {
    global.browser = {
      runtime: {
        getBrowserInfo: jest.fn().mockResolvedValue({ name: 'Firefox' }),
        getURL: jest.fn(path => `moz-extension://fake-id/${path}`)
      }
    };

    let workerOnMessage;
    const workerMock = {
      postMessage: jest.fn(),
      terminate: jest.fn(),
    };

    Object.defineProperty(workerMock, 'onmessage', {
      set(fn) { workerOnMessage = fn; },
      get() { return workerOnMessage; }
    });

    Object.defineProperty(workerMock, 'onerror', {
      set(fn) { },
      get() { return null; }
    });

    global.Worker = jest.fn(() => workerMock);

    global.chrome = {
      runtime: {
        sendMessage: jest.fn(),
        getContexts: jest.fn().mockResolvedValue([]),
        getURL: jest.fn(path => `chrome-extension://test-id/${path}`),
        onMessage: { addListener: jest.fn(), hasListeners: jest.fn().mockReturnValue(true) },
        onStartup: { addListener: jest.fn() },
        onInstalled: { addListener: jest.fn() }
      },
      tabs: {
        get: jest.fn().mockResolvedValue({ id: 1, url: 'https://example.com' }),
        query: jest.fn().mockResolvedValue([{ id: 1, url: 'https://example.com' }]),
        create: jest.fn(),
        onUpdated: { addListener: jest.fn() },
        onActivated: { addListener: jest.fn() },
        onRemoved: { addListener: jest.fn() }
      },
      storage: {
        local: { get: jest.fn().mockResolvedValue({}), set: jest.fn(), remove: jest.fn() },
        sync: { get: jest.fn().mockResolvedValue({}), set: jest.fn() },
        session: { get: jest.fn().mockResolvedValue({}) }
      },
      action: { setIcon: jest.fn(), setBadgeText: jest.fn(), setBadgeBackgroundColor: jest.fn(), setTitle: jest.fn() },
      scripting: { executeScript: jest.fn(), insertCSS: jest.fn() },
      webNavigation: {
        onCompleted: { addListener: jest.fn(fn => { webNavigationListener = fn; }) },
        onDOMContentLoaded: { addListener: jest.fn() },
        onCommitted: { addListener: jest.fn() },
        onHistoryStateUpdated: { addListener: jest.fn() },
        onReferenceFragmentUpdated: { addListener: jest.fn() }
      },
      offscreen: {
        createDocument: jest.fn().mockResolvedValue(),
        closeDocument: jest.fn().mockResolvedValue(),
        hasDocument: jest.fn().mockResolvedValue(false)
      }
    };

    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve('code') });

    jest.unstable_mockModule('../src/utils/coreUtils.js', () => ({
      escapeHTML: jest.fn(),
      matchAllWithTimeout: jest.fn(),
      decodeWithOriginalMap: jest.fn(),
      isScannable: jest.fn().mockResolvedValue(true),
      isScanningGloballyEnabled: jest.fn().mockResolvedValue(true),
      isPassiveScanningEnabled: jest.fn().mockResolvedValue(true),
      createLRUCache: jest.fn(() => new Map()),
    }));

    jest.unstable_mockModule('../src/utils/rules.js', () => ({ secretRules: [] }));

    await import('../src/background.js');

    chrome.scripting.executeScript.mockResolvedValue([{
      result: {
        html: '<html></html>',
        inlineScripts: ['console.log("test");'],
        externalScripts: ['https://example.com/app.js']
      }
    }]);

    const scanPromise = webNavigationListener({ tabId: 1, frameId: 0, url: 'https://example.com' });

    await new Promise(r => setTimeout(r, 500));

    expect(global.Worker).toHaveBeenCalled();
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'scanContent', target: 'offscreen' })
    );

    await scanPromise;

    delete global.browser;
  }, 10000);
  test('Firefox: contentMap MUST be built when Worker returns findings', async () => {
    global.browser = {
      runtime: {
        getBrowserInfo: jest.fn().mockResolvedValue({ name: 'Firefox' }),
        getURL: jest.fn(path => `moz-extension://fake-id/${path}`)
      }
    };

    let workerOnMessage;
    let workerOnError;
    const workerMock = {
      postMessage: jest.fn(),
      terminate: jest.fn(),
    };

    Object.defineProperty(workerMock, 'onmessage', {
      set(fn) { workerOnMessage = fn; },
      get() { return workerOnMessage; }
    });

    Object.defineProperty(workerMock, 'onerror', {
      set(fn) { workerOnError = fn; },
      get() { return workerOnError; }
    });

    global.Worker = jest.fn(() => workerMock);

    global.chrome = {
      runtime: {
        sendMessage: jest.fn(),
        getContexts: jest.fn().mockResolvedValue([]),
        getURL: jest.fn(path => `chrome-extension://test-id/${path}`),
        onMessage: { addListener: jest.fn(), hasListeners: jest.fn().mockReturnValue(true) },
        onStartup: { addListener: jest.fn() },
        onInstalled: { addListener: jest.fn() }
      },
      tabs: {
        get: jest.fn().mockResolvedValue({ id: 1, url: 'https://example.com' }),
        query: jest.fn().mockResolvedValue([{ id: 1, url: 'https://example.com' }]),
        create: jest.fn(),
        onUpdated: { addListener: jest.fn() },
        onActivated: { addListener: jest.fn() },
        onRemoved: { addListener: jest.fn() }
      },
      storage: {
        local: { get: jest.fn().mockResolvedValue({}), set: jest.fn(), remove: jest.fn() },
        sync: { get: jest.fn().mockResolvedValue({}), set: jest.fn() },
        session: { get: jest.fn().mockResolvedValue({}) }
      },
      action: { setIcon: jest.fn(), setBadgeText: jest.fn(), setBadgeBackgroundColor: jest.fn(), setTitle: jest.fn() },
      scripting: { executeScript: jest.fn(), insertCSS: jest.fn() },
      webNavigation: {
        onCompleted: { addListener: jest.fn(fn => { webNavigationListener = fn; }) },
        onDOMContentLoaded: { addListener: jest.fn() },
        onCommitted: { addListener: jest.fn() },
        onHistoryStateUpdated: { addListener: jest.fn() },
        onReferenceFragmentUpdated: { addListener: jest.fn() }
      },
      offscreen: {
        createDocument: jest.fn().mockResolvedValue(),
        closeDocument: jest.fn().mockResolvedValue(),
        hasDocument: jest.fn().mockResolvedValue(false)
      }
    };

    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: () => Promise.resolve('const key = "SECRET";') });

    jest.unstable_mockModule('../src/utils/coreUtils.js', () => ({
      escapeHTML: jest.fn(),
      matchAllWithTimeout: jest.fn(),
      decodeWithOriginalMap: jest.fn(),
      isScannable: jest.fn().mockResolvedValue(true),
      isScanningGloballyEnabled: jest.fn().mockResolvedValue(true),
      isPassiveScanningEnabled: jest.fn().mockResolvedValue(true),
      createLRUCache: jest.fn(() => new Map()),
    }));

    jest.unstable_mockModule('../src/utils/rules.js', () => ({ secretRules: [] }));
    await import('../src/background.js');

    chrome.scripting.executeScript.mockResolvedValue([{
      result: {
        html: '<html></html>',
        inlineScripts: [],
        externalScripts: ['https://example.com/app.js']
      }
    }]);

    const scanPromise = webNavigationListener({ tabId: 1, frameId: 0, url: 'https://example.com' });

    await new Promise(r => setTimeout(r, 500));

    expect(workerOnMessage).toBeDefined();

    workerOnMessage({
      data: {
        status: 'success',
        data: [
          { id: 'test-rule', secret: 'SECRET', source: 'https://example.com/app.js', line: 1, column: 1 }
        ]
      }
    });

    await scanPromise;
    await new Promise(r => setTimeout(r, 50));

    const storageWrites = chrome.storage.local.set.mock.calls;
    const completedWrite = storageWrites.find(call => {
      const data = Object.values(call[0])[0];
      return data?.status === 'complete';
    });

    expect(completedWrite).toBeDefined();

    const savedData = Object.values(completedWrite[0])[0];

    expect(savedData).toHaveProperty('contentMap');
    expect(savedData.contentMap).not.toBeUndefined();
    expect(typeof savedData.contentMap).toBe('object');
    expect(savedData.contentMap).toHaveProperty(['https://example.com/app.js']);
    expect(savedData.contentMap['https://example.com/app.js']).toContain('SECRET');

    delete global.browser;
  }, 10000);

  test('Firefox: contentMap must be empty object (not undefined) when no findings', async () => {
    global.browser = {
      runtime: {
        getBrowserInfo: jest.fn().mockResolvedValue({ name: 'Firefox' }),
        getURL: jest.fn(path => `moz-extension://fake-id/${path}`)
      }
    };

    let workerOnMessage;
    let workerOnError;
    const workerMock = {
      postMessage: jest.fn(),
      terminate: jest.fn(),
    };

    Object.defineProperty(workerMock, 'onmessage', {
      set(fn) { workerOnMessage = fn; },
      get() { return workerOnMessage; }
    });

    Object.defineProperty(workerMock, 'onerror', {
      set(fn) { workerOnError = fn; },
      get() { return workerOnError; }
    });

    global.Worker = jest.fn(() => workerMock);

    global.chrome = {
      runtime: {
        sendMessage: jest.fn(),
        getContexts: jest.fn().mockResolvedValue([]),
        getURL: jest.fn(path => `chrome-extension://test-id/${path}`),
        onMessage: { addListener: jest.fn(), hasListeners: jest.fn().mockReturnValue(true) },
        onStartup: { addListener: jest.fn() },
        onInstalled: { addListener: jest.fn() }
      },
      tabs: {
        get: jest.fn().mockResolvedValue({ id: 1, url: 'https://example.com' }),
        query: jest.fn().mockResolvedValue([{ id: 1, url: 'https://example.com' }]),
        create: jest.fn(),
        onUpdated: { addListener: jest.fn() },
        onActivated: { addListener: jest.fn() },
        onRemoved: { addListener: jest.fn() }
      },
      storage: {
        local: { get: jest.fn().mockResolvedValue({}), set: jest.fn(), remove: jest.fn() },
        sync: { get: jest.fn().mockResolvedValue({}), set: jest.fn() },
        session: { get: jest.fn().mockResolvedValue({}) }
      },
      action: { setIcon: jest.fn(), setBadgeText: jest.fn(), setBadgeBackgroundColor: jest.fn(), setTitle: jest.fn() },
      scripting: { executeScript: jest.fn(), insertCSS: jest.fn() },
      webNavigation: {
        onCompleted: { addListener: jest.fn(fn => { webNavigationListener = fn; }) },
        onDOMContentLoaded: { addListener: jest.fn() },
        onCommitted: { addListener: jest.fn() },
        onHistoryStateUpdated: { addListener: jest.fn() },
        onReferenceFragmentUpdated: { addListener: jest.fn() }
      },
      offscreen: {
        createDocument: jest.fn().mockResolvedValue(),
        closeDocument: jest.fn().mockResolvedValue(),
        hasDocument: jest.fn().mockResolvedValue(false)
      }
    };

    jest.unstable_mockModule('../src/utils/coreUtils.js', () => ({
      escapeHTML: jest.fn(),
      matchAllWithTimeout: jest.fn(),
      decodeWithOriginalMap: jest.fn(),
      isScannable: jest.fn().mockResolvedValue(true),
      isScanningGloballyEnabled: jest.fn().mockResolvedValue(true),
      isPassiveScanningEnabled: jest.fn().mockResolvedValue(true),
      createLRUCache: jest.fn(() => new Map()),
    }));

    jest.unstable_mockModule('../src/utils/rules.js', () => ({ secretRules: [] }));
    await import('../src/background.js');

    chrome.scripting.executeScript.mockResolvedValue([{
      result: { html: '<html></html>', inlineScripts: [], externalScripts: [] }
    }]);

    const scanPromise = webNavigationListener({ tabId: 1, frameId: 0, url: 'https://example.com' });

    await new Promise(r => setTimeout(r, 500));

    workerOnMessage({
      data: {
        status: 'success',
        data: []
      }
    });

    await scanPromise;
    await new Promise(r => setTimeout(r, 50));

    const storageWrites = chrome.storage.local.set.mock.calls;
    const completedWrite = storageWrites.find(call => {
      const data = Object.values(call[0])[0];
      return data?.status === 'complete';
    });

    expect(completedWrite).toBeDefined();
    const savedData = Object.values(completedWrite[0])[0];

    expect(savedData.results).toEqual([]);
    expect(savedData.contentMap).toEqual({});
    expect(savedData.contentMap).not.toBeUndefined();

    delete global.browser;
  }, 10000);
});

describe('Firefox scan outcome storage', () => {
  const PAGE = 'https://example.com/';
  const KEY = `jsrb_passive_scan|${PAGE}`;
  const PAGE2 = 'https://example.com/next';
  const KEY2 = `jsrb_passive_scan|${PAGE2}`;
  let store;
  let pageUrl;
  let tabGone;
  let removeTab;
  let worker;
  let webNavigationListener;
  let messageListener;
  let consoleSpy;

  const loadBackground = async () => {
    jest.unstable_mockModule('../src/utils/coreUtils.js', () => ({
      escapeHTML: jest.fn(),
      matchAllWithTimeout: jest.fn(),
      decodeWithOriginalMap: jest.fn(),
      isScannable: jest.fn().mockResolvedValue(true),
      isScanningGloballyEnabled: jest.fn().mockResolvedValue(true),
      isPassiveScanningEnabled: jest.fn().mockResolvedValue(true),
      createLRUCache: jest.fn(() => new Map()),
    }));
    jest.unstable_mockModule('../src/utils/rules.js', () => ({ secretRules: [] }));
    await import('../src/background.js');
  };

  const startScan = async () => {
    await loadBackground();
    await webNavigationListener({ tabId: 1, frameId: 0, url: PAGE });
    await new Promise(resolve => setTimeout(resolve, 300));
  };

  const forceScan = async () => {
    await loadBackground();
    await messageListener({ type: 'FORCE_PASSIVE_RESCAN', tabId: 1 }, {}, jest.fn());
    await new Promise(resolve => setTimeout(resolve, 300));
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.resetModules();
    store = new Map();
    pageUrl = PAGE;
    tabGone = false;
    removeTab = undefined;
    webNavigationListener = undefined;
    consoleSpy = {
      log: jest.spyOn(console, 'log').mockImplementation(() => {}),
      warn: jest.spyOn(console, 'warn').mockImplementation(() => {}),
    };

    worker = { postMessage: jest.fn(), terminate: jest.fn() };
    global.Worker = jest.fn(() => worker);
    global.browser = {
      runtime: {
        getBrowserInfo: jest.fn().mockResolvedValue({ name: 'Firefox' }),
        getURL: jest.fn(path => `moz-extension://fake-id/${path}`)
      }
    };
    global.chrome = {
      runtime: {
        sendMessage: jest.fn(),
        getContexts: jest.fn().mockResolvedValue([]),
        getURL: jest.fn(path => `chrome-extension://test-id/${path}`),
        onMessage: { addListener: jest.fn(fn => { messageListener = fn; }), hasListeners: jest.fn().mockReturnValue(true) },
        onStartup: { addListener: jest.fn() },
        onInstalled: { addListener: jest.fn() }
      },
      tabs: {
        get: jest.fn(async id => {
          if (tabGone) throw new Error(`No tab with id: ${id}.`);
          return { id, url: pageUrl };
        }),
        query: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        onUpdated: { addListener: jest.fn() },
        onActivated: { addListener: jest.fn() },
        onRemoved: { addListener: jest.fn(fn => { removeTab = fn; }) }
      },
      storage: {
        local: {
          get: jest.fn(async key => (typeof key === 'string' ? { [key]: store.get(key) } : {})),
          set: jest.fn(async items => { Object.entries(items).forEach(([k, v]) => store.set(k, v)); }),
          remove: jest.fn(async key => { store.delete(key); })
        },
        sync: { get: jest.fn().mockResolvedValue({}), set: jest.fn() },
        session: { get: jest.fn().mockResolvedValue({}) }
      },
      action: { setIcon: jest.fn(), setBadgeText: jest.fn(), setBadgeBackgroundColor: jest.fn(), setTitle: jest.fn() },
      scripting: {
        executeScript: jest.fn().mockResolvedValue([{
          result: { html: '<html></html>', inlineScripts: [], externalScripts: [] }
        }]),
        insertCSS: jest.fn()
      },
      webNavigation: {
        onCompleted: { addListener: jest.fn(fn => { webNavigationListener = fn; }) },
        onDOMContentLoaded: { addListener: jest.fn() },
        onCommitted: { addListener: jest.fn() },
        onHistoryStateUpdated: { addListener: jest.fn() },
        onReferenceFragmentUpdated: { addListener: jest.fn() }
      },
      offscreen: {
        createDocument: jest.fn().mockResolvedValue(),
        closeDocument: jest.fn().mockResolvedValue(),
        hasDocument: jest.fn().mockResolvedValue(false)
      }
    };
  });

  afterEach(() => {
    consoleSpy.log.mockRestore();
    consoleSpy.warn.mockRestore();
    delete global.browser;
  });

  test('a failed executeScript leaves an unavailable marker instead of scanning', async () => {
    global.chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));

    await startScan();

    expect(store.get(KEY)).toEqual({ status: 'unavailable', timestamp: expect.any(Number) });
    expect(consoleSpy.warn).toHaveBeenCalledWith(
      expect.stringContaining('[JS Recon Buddy]'),
      'Cannot access contents of the page'
    );
  });

  test('a missing host permission is logged with console.log and leaves an unavailable marker', async () => {
    global.chrome.scripting.executeScript.mockRejectedValue(new Error('Missing host permission for the tab'));

    await startScan();

    expect(store.get(KEY)).toEqual({ status: 'unavailable', timestamp: expect.any(Number) });
    expect(consoleSpy.log).toHaveBeenCalledWith(
      expect.stringContaining('[JS Recon Buddy]'),
      'Missing host permission for the tab'
    );
  });

  test('a worker crash stores unavailable and shows the yellow icon with no badge', async () => {
    await startScan();
    await worker.onerror(new Error('crash'));
    await new Promise(resolve => setTimeout(resolve, 100));

    expect(store.get(KEY)).toEqual({ status: 'unavailable', timestamp: expect.any(Number) });
    const lastIcon = global.chrome.action.setIcon.mock.calls.at(-1)[0];
    const lastTitle = global.chrome.action.setTitle.mock.calls.at(-1)[0];
    const lastBadge = global.chrome.action.setBadgeText.mock.calls.at(-1)[0];
    expect(lastIcon.path).toContain('icon-scanning-128.png');
    expect(lastTitle.title).toBe("This page can't be scanned");
    expect(lastBadge.text).toBe('');
  });

  test('a closed tab reported as Invalid tab ID stores nothing and logs nothing as a warning', async () => {
    global.chrome.scripting.executeScript.mockImplementation(async () => {
      tabGone = true;
      throw new Error('Invalid tab ID: 1.');
    });

    await startScan();

    expect(store.has(KEY)).toBe(false);
    expect(consoleSpy.warn).not.toHaveBeenCalledWith(expect.anything(), 'Invalid tab ID: 1.');
  });

  test('a page change during a Firefox scan is scanned after the current scan finishes', async () => {
    let releaseFirst;
    global.chrome.scripting.executeScript.mockImplementationOnce(() => new Promise(resolve => {
      releaseFirst = () => resolve([{ result: { html: '<html></html>', inlineScripts: [], externalScripts: [] } }]);
    }));
    await loadBackground();
    await webNavigationListener({ tabId: 1, frameId: 0, url: PAGE });
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(global.chrome.scripting.executeScript).toHaveBeenCalledTimes(1);

    pageUrl = PAGE2;
    await webNavigationListener({ tabId: 1, frameId: 0, url: PAGE2 });
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(global.chrome.scripting.executeScript).toHaveBeenCalledTimes(1);

    releaseFirst();
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(global.chrome.scripting.executeScript).toHaveBeenCalledTimes(2);

    await worker.onmessage({ data: { status: 'success', data: [] } });
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(store.get(KEY2)?.status).toBe('complete');
  });

  test('a forced rescan keeps the previous complete result when executeScript throws', async () => {
    const previous = { status: 'complete', results: [{ id: 'old' }], contentMap: {}, timestamp: 1 };
    store.set(KEY, previous);
    global.chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));

    await forceScan();

    expect(store.get(KEY)).toEqual(previous);
  });

  test('a forced rescan keeps the previous complete result when the worker reports an error', async () => {
    const previous = { status: 'complete', results: [{ id: 'old' }], contentMap: {}, timestamp: 1 };
    store.set(KEY, previous);

    await forceScan();
    await worker.onmessage({ data: { status: 'error', message: 'boom' } });
    await new Promise(resolve => setTimeout(resolve, 100));

    expect(store.get(KEY)).toEqual(previous);
  });

  test.each([
    ['a successful worker result', () => {}, () => worker.onmessage({ data: { status: 'success', data: [] } })],
    ['a worker error response', () => {}, () => worker.onmessage({ data: { status: 'error', message: 'boom' } })],
    ['a worker crash', () => {}, () => worker.onerror(new Error('crash'))],
    ['a worker error after the tab navigated away', () => {}, async () => {
      pageUrl = 'https://other.example.com/';
      await worker.onmessage({ data: { status: 'error', message: 'boom' } });
    }],
    ['a worker crash after the tab navigated away', () => {}, async () => {
      pageUrl = 'https://other.example.com/';
      await worker.onerror(new Error('crash'));
    }],
    ['a worker result after the tab was removed', () => {}, async () => {
      removeTab(1);
      await worker.onmessage({ data: { status: 'success', data: [] } });
    }],
    ['an empty scrape result', () => {
      global.chrome.scripting.executeScript.mockResolvedValue([]);
    }, null],
    ['a throwing executeScript', () => {
      global.chrome.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));
    }, null],
    ['a worker that cannot start', () => {
      global.Worker = jest.fn(() => { throw new Error('Worker failed'); });
    }, null],
  ])('no scanning marker is left after %s', async (_name, arrange, emit) => {
    arrange();

    await startScan();
    if (emit) {
      await emit();
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    expect(store.get(KEY)?.status).not.toBe('scanning');
  });

  describe('closing a tab during a Firefox scan', () => {
    const flush = () => new Promise(resolve => setTimeout(resolve, 100));
    let workers;

    beforeEach(() => {
      workers = [];
      global.Worker = jest.fn(() => {
        const created = { postMessage: jest.fn(), terminate: jest.fn(), onmessage: null, onerror: null };
        workers.push(created);
        return created;
      });
    });

    test('terminates the worker of the closed tab and clears its timeout', async () => {
      const setTimeoutSpy = jest.spyOn(global, 'setTimeout');
      const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
      try {
        await startScan();
        const scanTimer = setTimeoutSpy.mock.calls.findIndex(([, ms]) => ms === 30000);
        const timerId = setTimeoutSpy.mock.results[scanTimer].value;

        removeTab(1);
        await flush();

        expect(workers[0].terminate).toHaveBeenCalledTimes(1);
        expect(clearTimeoutSpy).toHaveBeenCalledWith(timerId);
      } finally {
        setTimeoutSpy.mockRestore();
        clearTimeoutSpy.mockRestore();
      }
    });

    test('ends the scan without a result when its tab closes', async () => {
      await startScan();
      expect(store.get(KEY)?.status).toBe('scanning');

      removeTab(1);
      await flush();

      expect(store.has(KEY)).toBe(false);
      expect(consoleSpy.log).toHaveBeenCalledWith(expect.stringContaining('Scan for closed tab 1 was canceled'));
    });

    test('ignores a late message from the terminated worker', async () => {
      await startScan();
      removeTab(1);
      await flush();

      await workers[0].onmessage({ data: { status: 'success', data: [{ id: 'late' }] } });
      await flush();

      expect(store.has(KEY)).toBe(false);
    });

    test('cancels a scan whose tab closed before its worker was created', async () => {
      let releaseCollect;
      global.chrome.scripting.executeScript.mockImplementationOnce(() => new Promise(resolve => {
        releaseCollect = () => resolve([{ result: { html: '<html></html>', inlineScripts: [], externalScripts: [] } }]);
      }));
      await loadBackground();
      await webNavigationListener({ tabId: 1, frameId: 0, url: PAGE });
      await flush();
      removeTab(1);
      releaseCollect();
      await flush();

      expect(workers).toHaveLength(1);
      expect(workers[0].postMessage).not.toHaveBeenCalled();
      expect(workers[0].terminate).toHaveBeenCalledTimes(1);
      expect(store.has(KEY)).toBe(false);
    });

    test('keeps the worker of another tab running', async () => {
      await startScan();
      pageUrl = PAGE2;
      await webNavigationListener({ tabId: 2, frameId: 0, url: PAGE2 });
      await flush();
      expect(workers).toHaveLength(2);

      removeTab(1);
      await flush();

      expect(workers[0].terminate).toHaveBeenCalledTimes(1);
      expect(workers[1].terminate).not.toHaveBeenCalled();
      expect(store.get(KEY2)?.status).toBe('scanning');
    });

    test('does not discard a later scan of the same tab id', async () => {
      await startScan();
      removeTab(1);
      await flush();

      pageUrl = PAGE;
      await webNavigationListener({ tabId: 1, frameId: 0, url: PAGE });
      await flush();
      await workers[1].onmessage({ data: { status: 'success', data: [] } });
      await flush();

      expect(store.get(KEY)?.status).toBe('complete');
    });
  });

  test('Firefox: action icons are loaded from src/icons', async () => {
    let committedListener;
    global.browser = {
      runtime: {
        getBrowserInfo: jest.fn().mockResolvedValue({ name: 'Firefox' }),
        getURL: jest.fn(path => `moz-extension://fake-id/${path}`)
      }
    };
    global.Worker = jest.fn(() => ({ postMessage: jest.fn(), terminate: jest.fn(), onmessage: null, onerror: null }));
    global.chrome = {
      runtime: {
        sendMessage: jest.fn(),
        getContexts: jest.fn().mockResolvedValue([]),
        getURL: jest.fn(path => `moz-extension://fake-id/${path}`),
        onMessage: { addListener: jest.fn(), hasListeners: jest.fn().mockReturnValue(true) },
        onStartup: { addListener: jest.fn() },
        onInstalled: { addListener: jest.fn() }
      },
      tabs: {
        get: jest.fn().mockResolvedValue({ id: 1, url: 'https://example.com' }),
        query: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        onUpdated: { addListener: jest.fn() },
        onActivated: { addListener: jest.fn() },
        onRemoved: { addListener: jest.fn() }
      },
      storage: {
        local: { get: jest.fn().mockResolvedValue({}), set: jest.fn().mockResolvedValue(), remove: jest.fn() },
        sync: { get: jest.fn().mockResolvedValue({}), set: jest.fn() },
        session: { get: jest.fn().mockResolvedValue({}) }
      },
      action: { setIcon: jest.fn(), setBadgeText: jest.fn(), setBadgeBackgroundColor: jest.fn(), setTitle: jest.fn() },
      scripting: { executeScript: jest.fn(), insertCSS: jest.fn() },
      webNavigation: {
        onCompleted: { addListener: jest.fn() },
        onCommitted: { addListener: jest.fn(fn => { committedListener = fn; }) },
        onDOMContentLoaded: { addListener: jest.fn() },
        onHistoryStateUpdated: { addListener: jest.fn() },
        onReferenceFragmentUpdated: { addListener: jest.fn() }
      },
      offscreen: { createDocument: jest.fn(), closeDocument: jest.fn(), hasDocument: jest.fn().mockResolvedValue(false) }
    };
    jest.unstable_mockModule('../src/utils/coreUtils.js', () => ({
      escapeHTML: jest.fn(),
      matchAllWithTimeout: jest.fn(),
      decodeWithOriginalMap: jest.fn(),
      isScannable: jest.fn().mockResolvedValue(true),
      isScanningGloballyEnabled: jest.fn().mockResolvedValue(true),
      isPassiveScanningEnabled: jest.fn().mockResolvedValue(true),
      createLRUCache: jest.fn(() => new Map()),
    }));
    jest.unstable_mockModule('../src/utils/rules.js', () => ({ secretRules: [] }));

    await import('../src/background.js');
    await committedListener({ tabId: 1, frameId: 0, url: 'https://example.com' });
    await new Promise(r => setTimeout(r, 0));

    expect(chrome.action.setIcon).toHaveBeenCalledWith({ tabId: 1, path: 'src/icons/icon-scanning-128.png' });
    delete global.browser;
  });
});
