import { secretRules } from './utils/rules.js';
import { isFetchAllowed, isBlockedHttpUrl } from './utils/urlPolicy.js';
import { classifyFrames, isCollectable } from './utils/frameClassifier.js';
import { isLocalSource } from './utils/overlayUtils.js';
import {
  isScannable,
  isScanningGloballyEnabled,
  isPassiveScanningEnabled,
  createLRUCache
} from './utils/coreUtils.js';
import {
  PASSIVE_SCAN_RESULT_PREFIX,
  MAX_CONTENT_SIZE_BYTES,
  MAX_SCAN_TIME_MS,
  MAX_FRAME_SCRAPE_TIME_MS,
  MAX_PASSIVE_SCAN_RESULTS_CACHE_AGE_MS,
  SCANNED_PAGES_CACHE_LIMIT,
  MAX_CONCURRENT_FETCHES,
  MAX_CONCURRENT_SCANS,
  REQUEST_DELAY_MS,
  OFFSCREEN_IDLE_TIMEOUT_MS,
  DEBOUNCE_DELAY_MS,
  PASSIVE_LOAD_GRACE_MS
} from './utils/constants.js'

/**
 * @description A cache to keep track of which URLs have already been scanned.
 * It uses an LRU policy to avoid growing indefinitely.
 * @type {{has: (key: string) => boolean, get: (key: string) => {findingsCount: number}|undefined, set: (key: string, value: {findingsCount: number}) => void, delete: (key: string) => void, keys: () => IterableIterator<string>}}
 */
const scannedPages = createLRUCache(SCANNED_PAGES_CACHE_LIMIT);

/**
 * @description A map to track scan promises currently in progress for each tab.
 * This prevents starting a new scan on a tab that is already being scanned.
 * @type {Map<number, Promise<void>>}
 */
const scansInProgress = new Map();

/**
 * @description A set of tab IDs that have been closed while a scan was in
 * progress. This acts as a cancellation flag to prevent completed scans
 * from saving data for tabs that no longer exist.
 * @type {Set<number>}
 */
const removedTabs = new Set();
const closedTabScans = new Map();
const pendingRescans = new Set();

/**
 * @description A queue to hold pending network requests. Each item is an object
 * containing the `url` to fetch and the `resolve` function of the promise
 * returned by `throttledFetch`.
 * @type {Array<{url: string, resolve: Function}>}
 */
const fetchQueue = [];

/**
 * @description A queue to hold pending scan requests. Each item is the tabId
 * that needs to be scanned.
 * @type {Array<{tabId: number, force: boolean}>}
 */
const scanQueue = [];

/**
 * @description A counter for the number of currently active fetch requests.
 * This is used to ensure the number of concurrent requests does not exceed
 * `MAX_CONCURRENT_FETCHES`.
 * @type {number}
 */
let activeFetches = 0;

/**
 * @description A counter for currently active full-page scans.
 * @type {number}
 */
let activeScans = 0;

/**
 * @description The ID of the timeout used to close the offscreen document after a period of inactivity.
 * @type {number | null}
 */
let offscreenTimeoutId = null;

/**
 * @description A cached value of the browser name ('chrome' or 'firefox').
 * @type {string | null}
 */
let browserNameCache = null;

/**
 * A global promise that acts as a mutex to prevent race conditions during the
 * creation of the offscreen document. If this variable is not null, it means
 * a creation process is already in progress, and any subsequent calls to
 * `getOrCreateOffscreenDocument` will wait for this promise to resolve instead
 * of initiating a new creation process.
 *
 * @type {Promise<void> | null}
 */
let creating;

/**
 * Checks which browser the extension is running in.
 * @returns {Promise<'firefox'|'chrome'>}
 */
async function checkBrowser() {
  if (browserNameCache) {
    return browserNameCache;
  }
  if (typeof browser !== 'undefined' && typeof browser.runtime?.getBrowserInfo === 'function') {
    const info = await browser.runtime.getBrowserInfo();
    if (info.name === "Firefox") {
      browserNameCache = 'firefox';
      return browserNameCache;
    }
  }

  browserNameCache = 'chrome';
  return browserNameCache;
}

/**
 * Returns the path of an action icon as the current browser resolves it.
 * Chrome resolves action icon paths against the worker file, Firefox against the manifest.
 * @param {string} name The icon file name, e.g. 'icon-found-128.png'.
 * @returns {Promise<string>}
 */
async function iconPath(name) {
  return (await checkBrowser()) === 'firefox' ? `src/icons/${name}` : `icons/${name}`;
}

/**
 * Checks if a tab with the given ID is still open and accessible.
 * @param {number} tabId The ID of the tab to check.
 * @returns {Promise<boolean>} True if the tab exists, false otherwise.
 */
async function isValidTab(tabId) {
  try {
    await chrome.tabs.get(tabId);
    return true;
  } catch (error) {
    return false;
  }
}

/**
 * Creates a debounced function that delays invoking `func` until after `delay`
 * milliseconds have elapsed since the last time the debounced function was
 * invoked. The debounce is tracked on a per-key basis.
 *
 * @param {Function} func The function to debounce.
 * @param {number} delay The number of milliseconds to delay.
 * @returns {function(key: any, ...args: any[]): void} A new debounced function.
 */
function debounceByKey(func, delay) {
  const timers = new Map();

  return function (key, ...args) {
    if (timers.has(key)) {
      clearTimeout(timers.get(key));
    }

    const timerId = setTimeout(async () => {
      try {
        await func(key, ...args);
      } catch (error) {
        console.error('[JS Recon Buddy] Debounced function error:', error);
      } finally {
        timers.delete(key);
      }
    }, delay);

    timers.set(key, timerId);
  };
}

/**
 * Iterates over local storage to find and remove stale cache entries.
 *
 * This function retrieves all items from `chrome.storage.local`, filters for keys
 * that start with provided `cacheKeyPrefix`, and checks if their `timestamp` property is older
 * than the provided maximum age. Stale entries are then removed.
 *
 * @param {string} cacheKeyPrefix The prefix for storage keys to be checked (e.g., 'scan_cache_').
 * @param {number} maxCacheAge The maximum age of a cache entry in milliseconds.
 * @returns {Promise<void>} A promise that resolves when the cleanup is complete.
 */
async function clearStaleLocalCache(cacheKeyPrefix, maxCacheAge) {
  const now = Date.now();

  try {
    const allItems = await chrome.storage.local.get(null);
    const keysToRemove = [];

    for (const key in allItems) {
      if (key.startsWith(cacheKeyPrefix)) {
        const item = allItems[key];
        if (item && typeof item.timestamp === 'number' && (now - item.timestamp > maxCacheAge)) {
          keysToRemove.push(key);
        } else if (item && maxCacheAge === -1) {
          keysToRemove.push(key);
        }
      }
    }

    if (keysToRemove.length > 0) {
      await chrome.storage.local.remove(keysToRemove);
    }
  } catch (error) {
    console.warn('[JS Recon Buddy] Error while clearing stale local cache:', error);
  }
}

/**
 * Migrates old storage entries to the new format with timestamps.
 * Removes entries that don't match the new prefix or lack timestamps.
 */
async function migrateOldStorageFormat() {
  try {
    const allItems = await chrome.storage.local.get(null);
    const keysToRemove = [];
    const itemsToUpdate = {};

    for (const [key, item] of Object.entries(allItems)) {
      // Remove old format entries (tabId|url without prefix)
      if (/^\d+\|/.test(key) && !key.startsWith(PASSIVE_SCAN_RESULT_PREFIX)) {
        keysToRemove.push(key);
      }
      else if (key.startsWith(PASSIVE_SCAN_RESULT_PREFIX) && item && !item.timestamp) {
        item.timestamp = Date.now();
        itemsToUpdate[key] = item;
      }
    }

    const promises = [];

    if (keysToRemove.length > 0) {
      promises.push(
        chrome.storage.local.remove(keysToRemove)
      );
    }

    if (Object.keys(itemsToUpdate).length > 0) {
      promises.push(
        chrome.storage.local.set(itemsToUpdate)
      );
    }

    if (promises.length > 0) {
      console.log('[JS Recon Buddy] Extension installed/updated. Migrating old storage format...');
      await Promise.all(promises);
      console.log('[JS Recon Buddy] Migration complete');
    }
  } catch (error) {
    console.error('[JS Recon Buddy] Error during storage migration:', error);
  }
}

/**
 * A throttled fetch function that uses a single queue to limit
 * concurrent network requests and enforce a rate limit.
 *
 * @param {string} url The URL to fetch.
 * @param {object} [options={}] - Combined options for the request.
 * @param {'text'|'response'} [options.responseType='text'] - Extension-specific: determines resolution type.
 * @param {string} [options.method] - Native fetch option (GET, POST, etc).
 * @param {object} [options.headers] - Native fetch option.
 * @param {string} [options.credentials] - Native fetch option.
 * @param {string} [options.pageUrl] - The scanned page's URL, used by the URL policy.
 * @returns {Promise<string|Response|null>} A promise that resolves with the specified response type, or null on error.
 */
export function throttledFetch(url, options = {}) {
  const { responseType = 'text', pageUrl, ...fetchOptions } = options;

  if (!isFetchAllowed(url, pageUrl)) {
    console.warn(`[JS Recon Buddy] Blocked fetch of ${url}: private or unsafe address`);
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    fetchQueue.push({
      url,
      resolve,
      pageUrl,
      responseType: options.responseType || 'text',
      method: options.method || 'GET',
      fetchOptions: fetchOptions
    });
    processFetchQueue();
  });
}

async function readLimitedText(response, limitBytes) {
  const contentLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(contentLength) && contentLength > limitBytes) {
    try { await response.body?.cancel(); } catch {}
    return null;
  }

  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = await response.text();
    const byteLength = typeof TextEncoder === 'function'
      ? new TextEncoder().encode(text).length
      : text.length;
    return byteLength > limitBytes ? null : text;
  }

  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limitBytes) {
        try { await reader.cancel(); } catch {}
        return null;
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

const redirectBlocks = new Map();

/**
 * Processes the fetch queue, handling different response types.
 * It ensures the number of active fetches does not exceed MAX_CONCURRENT_FETCHES
 * and enforces a delay between requests.
 */
function processFetchQueue() {
  if (activeFetches >= MAX_CONCURRENT_FETCHES || fetchQueue.length === 0) {
    return;
  }

  activeFetches++;
  const { url, resolve, pageUrl, responseType, method, fetchOptions } = fetchQueue.shift();

  fetch(url, { method: method, ...fetchOptions })
    .then(async response => {
      const finalUrl = response.url || url;
      if (!isFetchAllowed(finalUrl, pageUrl)) {
        console.warn(`[JS Recon Buddy] Blocked response from ${finalUrl}: private or unsafe address`);
        if (pageUrl && isBlockedHttpUrl(finalUrl, pageUrl)) {
          if (!redirectBlocks.has(pageUrl)) redirectBlocks.set(pageUrl, new Set());
          redirectBlocks.get(pageUrl).add(finalUrl);
        }
        try { await response.body?.cancel(); } catch {}
        return null;
      }

      if (method === 'HEAD') {
        if (responseType === 'response') {
          return response;
        }
        return response.ok;
      }

      switch (responseType) {
        case 'text': {
          if (!response.ok) {
            console.warn(`[JS Recon Buddy] Skipped ${url}: HTTP ${response.status}`);
            return null;
          }
          const text = await readLimitedText(response, MAX_CONTENT_SIZE_BYTES);
          if (text === null) {
            console.warn(`[JS Recon Buddy] Skipped ${url}: larger than the content size limit`);
          }
          return text;
        }

        case 'response':
          return response;

        default:
          return null;
      }
    })
    .then(result => {
      resolve(result);
    })
    .catch(err => {
      console.warn(`[JS Recon Buddy] Fetch error for ${url}:`, err.message);
      resolve(null);
    })
    .finally(() => {
      activeFetches--;
      setTimeout(() => {
        processFetchQueue();
      }, REQUEST_DELAY_MS);
    });
}

/**
 * @description Closes the offscreen document if it exists, conserving memory.
 * Also clears any pending timeout timers.
 * @returns {Promise<void>}
 */
async function closeOffscreenDocument() {
  if (await chrome.offscreen.hasDocument()) {
    console.warn('[JS Recon Buddy] Closing idle offscreen document.');
    await chrome.offscreen.closeDocument();
  }
  if (offscreenTimeoutId) {
    clearTimeout(offscreenTimeoutId);
    offscreenTimeoutId = null;
  }
}

/**
 * @description Sets or resets a timer that will close the offscreen document after
 * the specified idle duration. This is called after any task involving the
 * offscreen document is completed.
 */
function resetOffscreenTimeout() {
  if (offscreenTimeoutId) {
    clearTimeout(offscreenTimeoutId);
  }
  offscreenTimeoutId = setTimeout(closeOffscreenDocument, OFFSCREEN_IDLE_TIMEOUT_MS);
}

/**
 * Ensures a single offscreen document exists, creating it only if necessary.
 *
 * This function is designed to be idempotent; it can be called multiple times,
 * but it will only initiate the creation of an offscreen document if one does
 * not already exist. It uses a global `creating` promise as a mutex to prevent
 * race conditions where multiple asynchronous operations might try to create the
 * document simultaneously. If creation is already in progress, subsequent calls
 * will wait for the existing creation promise to resolve.
 *
 * @returns {Promise<void>} A promise that resolves once the offscreen
 * document is confirmed to exist or has been successfully created.
 */
async function getOrCreateOffscreenDocument() {
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT']
  });
  if (existingContexts.length > 0) {
    return;
  }

  if (creating) {
    await creating;
  } else {
    try {
      creating = chrome.offscreen.createDocument({
        url: 'src/offscreen/offscreen.html',
        reasons: ['WORKERS'],
        justification: 'Perform CPU-intensive secret scanning via regex.',
      });
      await creating;
    } catch (error) {
      console.warn('[JS Recon Buddy] An error has occurred creating an offscreen document within the extension', error);
    } finally {
      creating = null;
    }
  }
}

/**
 * Sets the extension icon to a neutral/disabled state for a specific tab.
 * @param {number} tabId The ID of the tab to update.
 */
async function setDisabledIconForTab(tabId) {
  if (!(await isValidTab(tabId))) return;

  try {
    chrome.action.setIcon({ tabId, path: await iconPath('icon-scanning-128.png') });
    chrome.action.setBadgeText({ tabId, text: 'OFF' });
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#949494ff' });
    chrome.action.setTitle({ tabId, title: 'Scanning is turned off' });
  } catch (error) {
    if (!isMissingTabMessage(error.message)) {
      console.warn(`[JS Recon Buddy] Could not set disabled icon for tab ${tabId}:`, error.message);
    }
  }
}

/**
 * Centralized function to set the action icon and the storage state.
 * This ensures the icon and popup UI are always synchronized.
 * @param {number} tabId
 * @param {'scanning' | 'idle' | 'unavailable'} state
 */
async function setIconAndState(tabId, state) {
  if (!(await isValidTab(tabId))) {
    return;
  }
  try {
    if (state === 'scanning') {
      chrome.action.setIcon({ tabId, path: await iconPath('icon-scanning-128.png') });
      chrome.action.setTitle({ tabId, title: 'Passive scanning in progress...' });
      chrome.action.setBadgeText({ tabId, text: '...' });
      chrome.action.setBadgeBackgroundColor({ tabId, color: '#FDB813' });

      const tab = await chrome.tabs.get(tabId);
      if (tab && tab.url) {
        const pageKey = `${PASSIVE_SCAN_RESULT_PREFIX}|${tab.url}`;
        await chrome.storage.local.set({ [pageKey]: { status: 'scanning', timestamp: Date.now() } });
      }
    } else if (state === 'unavailable') {
      chrome.action.setIcon({ tabId, path: await iconPath('icon-scanning-128.png') });
      chrome.action.setTitle({ tabId, title: "This page can't be scanned" });
      chrome.action.setBadgeText({ tabId, text: '' });
    } else {
      chrome.action.setIcon({ tabId, path: await iconPath('icon-notfound-128.png') });
      chrome.action.setTitle({ tabId, title: '' });
      chrome.action.setBadgeText({ tabId, text: '' });
    }
  } catch (error) {
    if (isMissingTabMessage(error.message)) return;
    console.warn(`[JS Recon Buddy] Error in setIconAndState for tab ${tabId}:`, error);
  }
}

/**
 * @param {string} message
 * @returns {boolean} True when the error means the tab no longer exists (Chrome or Firefox wording).
 */
function isMissingTabMessage(message) {
  return message.includes('No tab with id') || message.includes('Invalid tab ID');
}

/**
 * Returns the current URL of a tab, or null if the tab no longer exists.
 * @param {number} tabId
 * @returns {Promise<string|null>}
 */
async function currentTabUrl(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    return tab?.url ?? null;
  } catch (error) {
    return null;
  }
}

/**
 * Ends a scan that produced no new result. A previous complete result is written
 * back; otherwise a leftover 'scanning' marker is removed.
 * @param {string} storageKey
 * @param {object|null} previousResult The complete result stored before the scan started.
 */
async function endScanWithoutResult(storageKey, previousResult) {
  try {
    if (previousResult) {
      await chrome.storage.local.set({ [storageKey]: previousResult });
      return;
    }
    const { [storageKey]: stored } = await chrome.storage.local.get(storageKey);
    if (stored?.status === 'scanning') {
      await chrome.storage.local.remove(storageKey);
    }
  } catch (error) {
    console.warn(`[JS Recon Buddy] Could not end scan for ${storageKey}:`, error);
  }
}

/**
 * Stores an 'unavailable' status for a page whose scan could not run.
 * A stored 'complete' result is never replaced.
 * @param {string} storageKey
 */
async function markScanUnavailable(storageKey) {
  try {
    const { [storageKey]: stored } = await chrome.storage.local.get(storageKey);
    if (stored?.status === 'complete') return;
    await chrome.storage.local.set({ [storageKey]: { status: 'unavailable', timestamp: Date.now() } });
  } catch (error) {
    console.warn(`[JS Recon Buddy] Could not store scan status for ${storageKey}:`, error);
  }
}

/**
 * Discards a scan whose engine failed. If the tab still shows the scanned page, the
 * previous result is restored or, without one, the UI is reset and the entry removed.
 * @param {number} tabId
 * @param {string} storageKey
 * @param {string} sessionCacheKey
 * @param {object|null} previousResult The complete result stored before the scan started.
 */
async function discardFailedScan(tabId, storageKey, sessionCacheKey, previousResult) {
  const originalUrl = storageKey.substring(PASSIVE_SCAN_RESULT_PREFIX.length + 1);
  const currentUrl = await currentTabUrl(tabId);
  if (currentUrl === null) {
    await endScanWithoutResult(storageKey, previousResult);
    return;
  }
  const isCurrentPage = currentUrl === originalUrl;
  if (previousResult) {
    const findingsCount = previousResult.results?.length ?? 0;
    if (isCurrentPage) scannedPages.set(sessionCacheKey, { findingsCount });
    await endScanWithoutResult(storageKey, previousResult);
    if (isCurrentPage) await updateActionUI(tabId, findingsCount).catch(() => { });
    return;
  }
  scannedPages.delete(sessionCacheKey);
  await markScanUnavailable(storageKey);
  if (isCurrentPage) await setIconAndState(tabId, 'unavailable');
}


/**
 * Updates the title of a specific tab to reflect the number of findings.
 * It injects a script to safely modify the page's document.title.
 * @param {number} tabId - The ID of the tab to update.
 * @param {number} findingsCount - The number of secrets found.
 * @returns {Promise<void>}
 */
async function updateTabTitle(tabId, findingsCount) {
  if (!(await isValidTab(tabId))) {
    return;
  }
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tabId },
      func: (count) => {
        const oldPrefixRegex = /^\[JSRB \(\d+\)\] /;
        const originalTitle = document.title.replace(oldPrefixRegex, '');

        if (count > 0) {
          document.title = `[JSRB (${count})] ${originalTitle}`;
        } else {
          document.title = originalTitle;
        }
      },
      args: [findingsCount],
    });
  } catch (error) {
    if (error.message.includes("Cannot access a chrome:// URL")) return;
    console.warn(`[JS Recon Buddy] Could not update title for tab ${tabId}:`, error.message);
  }
}

/**
 * Updates the extension's action icon and badge based on the number of findings.
 * @param {number} tabId - The ID of the tab whose action icon should be updated.
 * @param {number} findingsCount - The number of secrets found.
 */
async function updateActionUI(tabId, findingsCount) {
  if (!(await isValidTab(tabId))) {
    return;
  }

  try {
    if (findingsCount > 0) {
      await chrome.action.setIcon({ tabId, path: await iconPath('icon-found-128.png') });
      await chrome.action.setBadgeText({ tabId, text: findingsCount.toString() });
      await chrome.action.setTitle({ tabId, title: `Found ${findingsCount} potential secrets` })
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#D92A2A' });
    } else {
      await chrome.action.setIcon({ tabId, path: await iconPath('icon-notfound-128.png') });
      await chrome.action.setBadgeText({ tabId, text: '' });
      await chrome.action.setTitle({ tabId, title: '' });
    }

    const { showTitleNotification } = await chrome.storage.sync.get({ showTitleNotification: true });
    if (showTitleNotification) {
      await updateTabTitle(tabId, findingsCount);
    } else {
      await updateTabTitle(tabId, 0);
    }
  } catch (error) {
    if (isMissingTabMessage(error.message)) {
      console.warn("[JS Recon Buddy] The tab that we were working on was prematurely closed")
      return;
    } else {
      console.warn("[JS Recon Buddy] There was an uncaught error when updating the tab icon: ", error)
    }
  }
}

/**
 * Manages the initial UI and state of a tab as it begins to load.
 *
 * This function is the first to act when a tab navigation starts. It checks
 * if complete scan results for the given URL are already stored in local
 * storage.
 *
 * - If cached results are found, it immediately restores the UI (icon, badge)
 * to reflect those findings and exits, preventing an unnecessary re-scan.
 *
 * - If no results are found, it sets the UI to a "scanning in progress" state
 * and updates the local storage, so the popup displays the correct status
 * while waiting for the scan to complete.
 *
 * @param {number} tabId The ID of the tab that has started loading.
 * @param {chrome.tabs.Tab|null} [tab=null] The tab object (optional, will be fetched if not provided).
 * @returns {Promise<void>} A promise that resolves once the initial state has been set.
 */
async function setInitialLoadingState(tabId, tab = null) {
  try {
    if (!tab) {
      tab = await chrome.tabs.get(tabId);
    }
    if (!tab || !(await isScannable(tab.url))) {
      return;
    }

    const storageKey = `${PASSIVE_SCAN_RESULT_PREFIX}|${tab.url}`;
    const sessionCacheKey = `${tab.id}|${tab.url}`;

    const dataWrapper = await chrome.storage.local.get(storageKey);
    const storedData = dataWrapper[storageKey];

    if (storedData && storedData.status === 'complete') {
      const findingsCount = storedData.results ? storedData.results.length : 0;
      await updateActionUI(tabId, findingsCount);
      scannedPages.set(sessionCacheKey, { findingsCount });
      if (findingsCount == 0) {

        storedData.contentMap = {};
        try {
          await chrome.storage.local.set({ [storageKey]: storedData });
        } catch (error) { }
      }
      return;
    }

    chrome.action.setIcon({ tabId, path: await iconPath('icon-scanning-128.png') });
    chrome.action.setBadgeText({ tabId, text: '...' });
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#FDB813' });
    chrome.action.setTitle({ tabId, title: 'Page loading, preparing to scan...' });
    await chrome.storage.local.set({ [storageKey]: { status: 'scanning', timestamp: Date.now() } });

  } catch (error) {
    if (isMissingTabMessage(error.message)) return;
    console.warn(`[JS Recon Buddy] Error setting initial loading state for tab ${tabId}:`, error);
  }
}

/**
 * Main function to trigger a passive scan on a tab if necessary.
 * @param {number} tabId - The ID of the tab to potentially scan.
 * @param {boolean} [force=false] - If true, bypasses the duplicate scan check.
 * @param {chrome.tabs.Tab|null} [tab=null] The tab object (optional, will be fetched if not provided).
 */
async function triggerPassiveScan(tabId, force = false, tab = null) {
  try {
    if (!tab) {
      tab = await chrome.tabs.get(tabId);
    }
    if (!tab || !(await isScannable(tab.url))) {
      return;
    }

    const storageKey = `${PASSIVE_SCAN_RESULT_PREFIX}|${tab.url}`;
    const sessionCacheKey = `${tab.id}|${tab.url}`;

    if (scannedPages.has(sessionCacheKey) && !force) {
      const cachedScan = scannedPages.get(sessionCacheKey);
      await updateActionUI(tab.id, cachedScan.findingsCount);
      return;
    }

    if (!force) {
      const dataWrapper = await chrome.storage.local.get(storageKey);
      const storedData = dataWrapper[storageKey];

      if (storedData && storedData.status === 'complete') {
        const findingsCount = storedData.results ? storedData.results.length : 0;
        await updateActionUI(tab.id, findingsCount);
        scannedPages.set(sessionCacheKey, { findingsCount });
        return;
      }
    }

    if (!scanQueue.some(item => item.tabId === tabId)) {
      scanQueue.push({ tabId, force });
    }

    processScanQueue();
  } catch (error) {
    scansInProgress.delete(tabId);
    if (isMissingTabMessage(error.message)) {
      return;
    }
    console.error(`[JS Recon Buddy] Error triggering scan on tab ${tabId}:`, error);
  }
}

/**
 * Processes the scan queue, ensuring the number of active scans
 * does not exceed MAX_CONCURRENT_SCANS.
 */
async function processScanQueue() {
  if (activeScans >= MAX_CONCURRENT_SCANS || scanQueue.length === 0) {
    return;
  }

  activeScans++;
  const { tabId, force } = scanQueue.shift();
  let ownScanPromise = null;
  let storageKey = null;
  let sessionCacheKey = null;
  let previousResult = null;

  try {
    if (scansInProgress.has(tabId) && !force) {
      pendingRescans.add(tabId);
      return;
    }

    const tab = await chrome.tabs.get(tabId);
    if (!tab || !(await isScannable(tab.url))) {
      return;
    }

    storageKey = `${PASSIVE_SCAN_RESULT_PREFIX}|${tab.url}`;
    sessionCacheKey = `${tab.id}|${tab.url}`;

    if (scannedPages.has(sessionCacheKey) && !force) {
      const cachedScan = scannedPages.get(sessionCacheKey);
      await updateActionUI(tab.id, cachedScan.findingsCount);
      return;
    }

    const dataWrapper = await chrome.storage.local.get(storageKey);
    const storedData = dataWrapper[storageKey];

    if (storedData && storedData.status === 'complete' && !force) {
      const findingsCount = storedData.results ? storedData.results.length : 0;
      if (findingsCount == 0) {
        storedData.contentMap = {};
        try {
          await chrome.storage.local.set({ [storageKey]: storedData });
        } catch (error) { }
      }
      await updateActionUI(tab.id, findingsCount);
      scannedPages.set(sessionCacheKey, { findingsCount });
      return;
    }

    previousResult = storedData?.status === 'complete' ? storedData : null;

    const scanPromise = (async () => {
      await setIconAndState(tabId, 'scanning');

      const collected = await collectPageSources(tab.id, tab.url, { deep: false });
      await runPassiveScan(collected, tab.id, storageKey, sessionCacheKey, previousResult, tab.url);
    })();

    ownScanPromise = scanPromise;
    scansInProgress.set(tabId, scanPromise);

    await scanPromise;
  } catch (error) {
    const message = error?.message || String(error);
    if (isMissingTabMessage(message)) {
      if (storageKey) await endScanWithoutResult(storageKey, previousResult);
    } else {
      if (message.includes('Missing host permission for the tab')) {
        console.log('[JS Recon Buddy] Page cannot be scanned:', message);
      } else {
        console.warn(`[JS Recon Buddy] Passive scan could not run on tab ${tabId}:`, message);
      }
      if (storageKey) await discardFailedScan(tabId, storageKey, sessionCacheKey, previousResult).catch(() => { });
    }
  } finally {
    if (ownScanPromise && scansInProgress.get(tabId) === ownScanPromise) {
      scansInProgress.delete(tabId);
      if (pendingRescans.delete(tabId) && !removedTabs.has(tabId)) {
        triggerPassiveScan(tabId);
      }
    }
    activeScans--;
    processScanQueue();
  }
}

/**
 * Coordinates the passive scan for a given page.
 *
 * This function acts as the main orchestrator for a scan. It performs the
 * I/O-bound tasks of gathering all page content (HTML, inline and external
 * scripts). It then delegates the CPU-intensive work of running regular
 * expressions to a separate process using the Offscreen API to avoid blocking
 * the service worker. Finally, it receives the results, saves them to storage,
 * and updates the extension's UI.
 *
 * @param {object} collected The content collected by collectPageSources.
 * @param {number} tabId The ID of the tab being scanned.
 * @param {string} storageKey The key for storing results in chrome.storage.local.
 * @param {string} sessionCacheKey The key for the in-memory session cache.
 * @param {object|null} [previousResult=null] The complete result stored before this scan started.
 * @returns {Promise<void>} A promise that resolves when the scan coordination is complete and the UI is updated.
 */
async function runPassiveScan(collected, tabId, storageKey, sessionCacheKey, previousResult = null, pageUrl) {
  if (!tabId) {
    return;
  }
  const allContentSources = [
    { source: 'HTML Document', content: collected.top.html, isTooLarge: false },
    ...sourceEntries(collected).map(({ source, content }) => ({ source, content, isTooLarge: false })),
  ];

  const externalScriptPromises = externalScriptUrls(collected).map(url =>
    throttledFetch(url, { pageUrl }).then(content => {
      if (content) {
        return { source: url, content, isTooLarge: false };
      }
      return null;
    })
  );

  const fetchedScripts = await Promise.all(externalScriptPromises);

  fetchedScripts.forEach(script => {
    if (script) {
      allContentSources.push(script);
    }
  });

  const sourcesForOffscreen = allContentSources
    .filter(s => s.content)
    .map(s => {
      const contentSize = new Blob([s.content]).size;
      const isTooLarge = contentSize > MAX_CONTENT_SIZE_BYTES;

      return { source: s.source, content: s.content, isTooLarge: isTooLarge };
    });

  const { excludedRuleIds } = await chrome.storage.sync.get({ excludedRuleIds: [] });
  const activeRules = secretRules.filter(rule => !excludedRuleIds.includes(rule.id));

  const serializableRules = activeRules.map(rule => ({
    ...rule,
    regex: {
      source: rule.regex.source,
      flags: rule.regex.flags
    }
  }));

  const browserName = await checkBrowser();

  if (browserName === 'chrome') {
    if (offscreenTimeoutId) {
      clearTimeout(offscreenTimeoutId);
      offscreenTimeoutId = null;
    }

    await getOrCreateOffscreenDocument();

    try {
      await chrome.runtime.sendMessage({ type: 'ping', target: 'offscreen' });
    } catch (e) {
      console.warn(`[JS Recon Buddy] Offscreen document not responsive for tab ${tabId}.`, e);
    }

    const response = await chrome.runtime.sendMessage({
      type: 'scanContent',
      target: 'offscreen',
      allContentSources: sourcesForOffscreen,
      serializableRules: serializableRules
    });

    if (response && response.status === 'success') {
      if (removedTabs.has(tabId)) {
        console.warn(`[JS Recon Buddy] Scan for closed tab ${tabId} was canceled. Discarding results.`);
        removedTabs.delete(tabId);
        clearStaleLocalCache(`source-viewer-${tabId}`, -1);
        await endScanWithoutResult(storageKey, previousResult);
        return;
      }
      const findings = response.data;
      scannedPages.set(sessionCacheKey, { findingsCount: findings.length });

      const contentMap = {};
      if (findings.length > 0) {
        const sourcesWithFindings = new Set(findings.map(f => f.source));

        sourcesForOffscreen.forEach(s => {
          const isLocal = isLocalSource(s.source);
          if (sourcesWithFindings.has(s.source) || isLocal) {
            contentMap[s.source] = s.content;
          }
        });
      }

      try {
        const dataToStore = {
          status: 'complete',
          results: findings,
          contentMap: findings.length > 0 ? contentMap : {},
          timestamp: Date.now()
        };
        await chrome.storage.local.set({ [storageKey]: dataToStore });
      } catch (error) {
        if (error.message.toLowerCase().includes('quota')) {
          console.warn(`[JS Recon Buddy] Storage quota exceeded for ${storageKey}. Saving findings without source code.`);
          const dataToStore = {
            status: 'complete',
            results: findings,
            contentMap: {},
            error: 'QUOTA_EXCEEDED',
            timestamp: Date.now()
          };
          try {
            await chrome.storage.local.set({ [storageKey]: dataToStore });
          } catch (finalError) {
            console.error(`[JS Recon Buddy] Failed to save even minimal data for ${storageKey} after quota error:`, finalError);
          }
        }
      }
      try {
        const originalUrl = storageKey.substring(PASSIVE_SCAN_RESULT_PREFIX.length + 1);
        const currentTab = await chrome.tabs.get(tabId);
        if (currentTab && currentTab.url === originalUrl) {
          await updateActionUI(tabId, findings.length).catch(() => { });
        }
      } catch (e) { }
    } else {
      console.warn(`[JS Recon Buddy] Offscreen scan failed for tab ${tabId}:`, response ? response.message : "No response received");
      await discardFailedScan(tabId, storageKey, sessionCacheKey, previousResult).catch(() => { });
    }
    resetOffscreenTimeout();
  } else {
    const scanWorker = new Worker(
      browser.runtime.getURL("src/offscreen/scan-worker.js"),
      { type: 'module' }
    );

    let scanFinished = false;
    let scanTimeoutId;

    const finishScan = () => {
      scanFinished = true;
      clearTimeout(scanTimeoutId);
      const scans = closedTabScans.get(tabId);
      scans.delete(cancelScan);
      if (scans.size === 0) closedTabScans.delete(tabId);
    };

    const cancelScan = async () => {
      if (scanFinished) return;
      finishScan();
      scanWorker.terminate();
      console.log(`[JS Recon Buddy] Scan for closed tab ${tabId} was canceled. Discarding results.`);
      removedTabs.delete(tabId);
      clearStaleLocalCache(`source-viewer-${tabId}`, -1);
      await endScanWithoutResult(storageKey, previousResult);
    };

    const failScan = async (message) => {
      if (scanFinished) return;
      finishScan();
      console.warn(`[JS Recon Buddy] Worker scan failed for tab ${tabId}:`, message);
      await discardFailedScan(tabId, storageKey, sessionCacheKey, previousResult).catch(() => { });
      scanWorker.terminate();
    };

    scanTimeoutId = setTimeout(() => {
      failScan(`Scan timed out after ${MAX_SCAN_TIME_MS} ms`);
    }, MAX_SCAN_TIME_MS);
    if (typeof scanTimeoutId === 'object' && typeof scanTimeoutId.unref === 'function') {
      scanTimeoutId.unref();
    }

    if (!closedTabScans.has(tabId)) closedTabScans.set(tabId, new Set());
    closedTabScans.get(tabId).add(cancelScan);
    if (removedTabs.has(tabId)) {
      await cancelScan();
      return;
    }

    scanWorker.onmessage = async (event) => {
      if (scanFinished) return;
      const response = event.data;
      if (response && response.status === 'success') {
        finishScan();
        const findings = response.data;
        scannedPages.set(sessionCacheKey, { findingsCount: findings.length });
        try {
          const contentMap = {};
          if (findings.length > 0) {
            const sourcesWithFindings = new Set(findings.map(f => f.source));

            sourcesForOffscreen.forEach(s => {
              const isLocal = isLocalSource(s.source);
              if (sourcesWithFindings.has(s.source) || isLocal) {
                contentMap[s.source] = s.content;
              }
            });
          }
          const dataToStore = {
            status: 'complete',
            results: findings,
            contentMap: findings.length > 0 ? contentMap : {},
            timestamp: Date.now()
          };
          await chrome.storage.local.set({ [storageKey]: dataToStore });
        } catch (error) {
          if (error.message.toLowerCase().includes('quota')) {
            console.warn(`[JS Recon Buddy] Storage quota exceeded for ${storageKey}. Saving findings without source code.`);
            const dataToStore = {
              status: 'complete',
              results: findings,
              contentMap: {},
              error: 'QUOTA_EXCEEDED',
              timestamp: Date.now()
            };
            try {
              await chrome.storage.local.set({ [storageKey]: dataToStore });
            } catch (finalError) {
              console.error(`[JS Recon Buddy] Failed to save even minimal data for ${storageKey} after quota error:`, finalError);
            }
          }
        }
        try {
          const originalUrl = storageKey.substring(PASSIVE_SCAN_RESULT_PREFIX.length + 1);
          const currentTab = await chrome.tabs.get(tabId);
          if (currentTab && currentTab.url === originalUrl) {
            await updateActionUI(tabId, findings.length).catch(() => { });
          }
        } catch (e) { }
      } else {
        await failScan(response ? response.message : "No response received");
      }
      scanWorker.terminate();
    };

    scanWorker.onerror = async (error) => {
      await failScan(error);
    };

    scanWorker.postMessage({ allContentSources: sourcesForOffscreen, serializableRules: serializableRules });
  }
}

/** Rejects if `promise` has not settled within `ms`. */
function withTimeout(promise, ms) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}

/** Scrapes the top page and its collectable frames; only an unreadable top page throws. */
async function collectPageSources(tabId, pageUrl, { includeTopHtml = true, deep = true } = {}) {
  const [topInjection, allFrames] = await Promise.all([
    chrome.scripting.executeScript({ target: { tabId }, func: scrapePageContent, args: [includeTopHtml, deep], injectImmediately: true }),
    deep ? Promise.resolve().then(() => chrome.webNavigation.getAllFrames({ tabId })).catch(() => null) : null,
  ]);
  const top = topInjection?.[0]?.result;
  if (!top) {
    throw new Error('Page content could not be read');
  }

  const listed = allFrames
    ? classifyFrames(allFrames, pageUrl)
    : { collect: [], privateFrameUrls: [], otherFrameUrls: [] };
  const injections = await Promise.allSettled(listed.collect.map(frame => withTimeout(
    chrome.scripting.executeScript({ target: { tabId, frameIds: [frame.frameId] }, func: scrapePageContent, injectImmediately: true }),
    MAX_FRAME_SCRAPE_TIME_MS
  )));

  const frames = [];
  injections.forEach((injection, i) => {
    const page = injection.status === 'fulfilled' ? injection.value?.[0]?.result : null;
    if (page && isCollectable({ ...listed.collect[i], url: page.href }, allFrames, pageUrl)) {
      frames.push(page);
    }
  });

  return { top, frames, privateFrameUrls: listed.privateFrameUrls, otherFrameUrls: listed.otherFrameUrls };
}

/** Source entries for the top page's inline scripts and each frame's HTML and inline scripts. */
function sourceEntries({ top, frames }) {
  const entries = top.inlineScripts.map((content, i) => ({ source: `Inline Script #${i + 1}`, content }));
  const seenLabels = new Map();
  for (const frame of frames) {
    const label = frame.href.slice(0, 100);
    const count = (seenLabels.get(label) ?? 0) + 1;
    seenLabels.set(label, count);
    const suffix = ` (frame ${label}${count > 1 ? ` #${count}` : ''})`;
    entries.push({ source: `Main HTML Document${suffix}`, content: frame.html });
    frame.inlineScripts.forEach((content, i) => entries.push({ source: `Inline Script #${i + 1}${suffix}`, content }));
  }
  return entries;
}

/** Deduplicated external script URLs of the top page and its frames. */
function externalScriptUrls({ top, frames }) {
  return [...new Set([top, ...frames].flatMap(page => page.externalScripts))];
}

/* istanbul ignore next */
/**
 * Scrapes the initial content from the active web page.
 * This function is executed in the context of the web page itself,
 * not in the service worker's context.
 * @returns {{html: string, inlineScripts: string[], externalScripts: string[]}} An object containing the page's content.
 */
export function scrapePageContent(includeHtml = true, deep = true) {
  const lookupClosedRoot = globalThis.chrome?.dom?.openOrClosedShadowRoot
    ? (el) => globalThis.chrome.dom.openOrClosedShadowRoot(el)
    : (el) => {
        const own = el.openOrClosedShadowRoot;
        return typeof own === 'function' ? own.call(el) : own;
      };
  const roots = deep ? [document] : [];
  const shadowScripts = [];
  for (let i = 0; i < roots.length; i++) {
    for (const el of roots[i].querySelectorAll('*')) {
      if (!(el instanceof HTMLElement)) continue;
      const shadowRoot = el.shadowRoot ?? (el.localName.includes('-') ? lookupClosedRoot(el) : null);
      if (shadowRoot) {
        roots.push(shadowRoot);
        shadowScripts.push(...shadowRoot.querySelectorAll('script'));
      }
    }
  }
  const scripts = [...document.scripts, ...shadowScripts];
  const inlineScripts = scripts
    .filter(script => !script.src)
    .map(script => script.textContent);
  const externalScripts = scripts
    .filter(script => script.src)
    .map(script => script.src);
  return {
    href: location.href,
    html: includeHtml ? document.documentElement.outerHTML : '',
    inlineScripts,
    externalScripts,
  };
}

const debouncedTriggerPassiveScan = debounceByKey(triggerPassiveScan, DEBOUNCE_DELAY_MS);

const debouncedLoadFallbackScan = debounceByKey(async (tabId, url) => {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.url === url) {
    await triggerPassiveScan(tabId, false, tab);
  }
}, PASSIVE_LOAD_GRACE_MS);

/**
 * Listens for tab updates to trigger the initial scanning process status.
 * It sets a "scanning" visual state when a page starts loading and
 * initiates the actual scan once the page is fully loaded.
 */
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!(await isScanningGloballyEnabled() && await isPassiveScanningEnabled())) {
    if (tab) {
      return setDisabledIconForTab(tabId);
    }
    return;
  }
  if (!tab || !(await isScannable(tab.url))) {
    return;
  }
  if (changeInfo.status === 'loading') {
    setInitialLoadingState(tabId);
  }
});

/**
 * Listens for the successful completion of a page's main document navigation.
 *
 * This serves as the primary and most reliable trigger to start the actual
 * passive scan by calling `triggerPassiveScan`. It specifically checks that
 * the event is for the main frame (`frameId === 0`) to avoid incorrectly
 * triggering new scans for every iframe that finishes loading on the page.
 */
/**
 * Re-applies the tab's badge state once the main document commits.
 */
chrome.webNavigation.onCommitted.addListener(async (details) => {
  if (details.frameId !== 0) return;
  if (!(await isScanningGloballyEnabled() && await isPassiveScanningEnabled())) {
    return setDisabledIconForTab(details.tabId);
  }
  setInitialLoadingState(details.tabId);
});

chrome.webNavigation.onCompleted.addListener(async (details) => {
  if (!(await isScanningGloballyEnabled() && await isPassiveScanningEnabled())) return;

  if (!details || !(await isScannable(details.url))) {
    return;
  }
  if (details.frameId === 0) {
    debouncedTriggerPassiveScan(details.tabId);
  }
});

/**
 * Fallback for pages whose load event never fires (a hung iframe or request).
 * Starts the passive scan a grace period after the main document is parsed.
 */
chrome.webNavigation.onDOMContentLoaded.addListener(async (details) => {
  if (!(await isScanningGloballyEnabled() && await isPassiveScanningEnabled())) return;

  if (!details || details.frameId !== 0 || !(await isScannable(details.url))) {
    return;
  }
  debouncedLoadFallbackScan(details.tabId, details.url);
});

/**
 * Listens for when the active tab changes.
 * This ensures the icon is updated instantly when switching to a tab that has already been scanned.
 */
chrome.tabs.onActivated.addListener(async (activeInfo) => {
  if (!(await isScanningGloballyEnabled() && await isPassiveScanningEnabled())) return;

  debouncedTriggerPassiveScan(activeInfo.tabId);
});

/**
 * Starts a passive scan when the address changes without a load: client-side
 * history changes in Single Page Applications (e.g., React, Angular), and
 * fragment-only changes (location.hash, clicking <a href="#y">).
 */
const handleInPageNavigation = async (details) => {
  if (!(await isScanningGloballyEnabled() && await isPassiveScanningEnabled())) return;

  if (!details || !(await isScannable(details.url))) {
    return;
  }
  if (details.frameId === 0) {
    debouncedTriggerPassiveScan(details.tabId);
  }
};

chrome.webNavigation.onHistoryStateUpdated.addListener(handleInPageNavigation);
chrome.webNavigation.onReferenceFragmentUpdated.addListener(handleInPageNavigation);

/**
 * Cleans up the scanned pages set when a tab is closed to prevent memory leaks.
 */
chrome.tabs.onRemoved.addListener((tabId) => {
  const prefix = `${tabId}|`;
  const keysToDelete = Array.from(scannedPages.keys()).filter(key => key.startsWith(prefix));
  keysToDelete.forEach(key => scannedPages.delete(key));

  scansInProgress.delete(tabId);
  pendingRescans.delete(tabId);
  removedTabs.add(tabId);
  for (const cancelScan of [...(closedTabScans.get(tabId) ?? [])]) {
    cancelScan();
  }
});

chrome.runtime.onStartup.addListener(() => {
  clearStaleLocalCache(PASSIVE_SCAN_RESULT_PREFIX, MAX_PASSIVE_SCAN_RESULTS_CACHE_AGE_MS);
});

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install' || details.reason === 'update') {
    await chrome.storage.local.set({ extensionState: 'installing' });
    console.log("[JS Recon Buddy] Running installation/update tasks...");
    await migrateOldStorageFormat();
    await chrome.storage.local.set({ extensionState: 'ready' });
    console.log("[JS Recon Buddy] Installation/update tasks completed.");
  }
});
(async () => {
  try {
    const { extensionState } = await chrome.storage.local.get('extensionState');
    if (extensionState !== 'installing') {
      await chrome.storage.local.set({ extensionState: 'ready' });
    }
  } catch (e) {
    console.warn("[JS Recon Buddy] Could not check/set initial extension state:", e);
    await chrome.storage.local.set({ extensionState: 'ready' });
  }
})();

/**
 * Handles incoming messages from other parts of the extension.
 * This acts as a router for different actions, like starting the full
 * on-demand scan or fetching external scripts for a content script.
 */
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === "SCAN_PAGE") {
    (async () => {
      if (!(await isScanningGloballyEnabled())) {
        sendResponse({ status: "disabled" });
        return;
      }
      try {
        const targetTabId = request.tabId;
        await chrome.scripting.executeScript({
          target: { tabId: targetTabId },
          files: ["src/overlay/overlay.js"],
        });
        sendResponse({ status: "ok" });
      } catch (error) {
        console.error(`Failed to inject scripts into tab ${request.tabId}:`, error);
        sendResponse({ status: "error", message: error.message });
      }
    })();
    return true;
  }

  if (request.type === 'FORCE_PASSIVE_RESCAN') {
    (async () => {
      if (!(await isScanningGloballyEnabled())) { return; }
      const { tabId } = request;
      for (const key of scannedPages.keys()) {
        if (key.startsWith(`${tabId}|`)) {
          scannedPages.delete(key);
        }
      }
      triggerPassiveScan(tabId, true);
    })();
    return false;
  }

  if (request.type === 'SCANNING_STATE_CHANGED') {
    (async () => {
      const tabs = await chrome.tabs.query({});
      for (const tab of tabs) {
        if (request.isEnabled) {
          debouncedTriggerPassiveScan(tab.id, false, tab);
        } else {
          await setDisabledIconForTab(tab.id);
        }
      }
    })();
    return false;
  }

  if (request.type === 'GET_PAGE_SOURCES') {
    (async () => {
      try {
        const collected = await collectPageSources(sender.tab.id, sender.tab.url, { includeTopHtml: false });
        sendResponse({
          status: 'success',
          scripts: sourceEntries(collected).map(({ source, content }) => ({ source, code: content })),
          externalScriptUrls: externalScriptUrls(collected),
          privateFrameUrls: collected.privateFrameUrls,
          otherFrameUrls: collected.otherFrameUrls,
        });
      } catch (error) {
        sendResponse({ status: 'error', message: error.message });
      }
    })();
    return true;
  }

  if (request.type === "FETCH_SCRIPTS") {
    const fetchPromises = request.urls.map(url =>
      throttledFetch(url, { pageUrl: sender.tab?.url })
        .then(code => (code ? { source: url, code } : null))
        .catch(() => null)
    );
    Promise.all(fetchPromises).then(results => {
      sendResponse(results.filter(r => r !== null));
    });
    return true;
  }

  if (request.type === 'FETCH_FROM_CONTENT_SCRIPT') {
    (async () => {
      try {
        const response = await throttledFetch(request.url, { responseType: 'response', pageUrl: sender.tab?.url });

        if (!response) {
          throw new Error('Network request failed or was throttled.');
        }
        if (!response.ok) {
          throw new Error(`HTTP status ${response.status}`);
        }

        const text = await readLimitedText(response, MAX_CONTENT_SIZE_BYTES);
        if (text === null) {
          throw new Error('The response exceeds the maximum content size.');
        }

        try {
          const json = JSON.parse(text);
          sendResponse(json);
        } catch (e) {
          throw new Error('The response is not valid JSON. The source map may be malformed.');
        }
      } catch (error) {
        console.warn(`[JS Recon Buddy] Error in FETCH_FROM_CONTENT_SCRIPT for ${request.url}:`, error);
        sendResponse({ status: 'error', message: error.message });
      }
    })();
    return true;
  }

  if (request.type === 'GET_HEADER_DATA') {
    chrome.storage.session.get(`header_analysis_${request.url}`).then(data => {
      sendResponse(data[`header_analysis_${request.url}`]?.results || []);
    });
    return true;
  }

  if (request.type === 'CLEAR_STALE_CACHE') {
    if (typeof request.cacheKeyPrefix === 'string' && typeof request.maxCacheAge === 'number') {
      clearStaleLocalCache(request.cacheKeyPrefix, request.maxCacheAge);
    }
    return false;
  }

  if (request.type === 'OPEN_VIEWER_TAB') {
    const viewerUrl = chrome.runtime.getURL('src/source-viewer/source-viewer.html');
    chrome.tabs.create({
      url: `${viewerUrl}#${request.storageKey}`
    });
  }

  if (request.type === 'CLASSIFY_URLS') {
    const pageUrl = sender.tab?.url;
    const redirected = [...(redirectBlocks.get(pageUrl) ?? [])];
    redirectBlocks.delete(pageUrl);
    sendResponse([...request.urls.filter(url => isBlockedHttpUrl(url, pageUrl)), ...redirected]);
    return false;
  }

  if (request.type === 'VERIFY_NPM_PACKAGES') {
    (async () => {
      const packageNames = request.packages;
      const checkPromises = packageNames.map(async (name) => {
        const response = await throttledFetch(
          `https://registry.npmjs.org/${encodeURIComponent(name)}`,
          {
            responseType: 'response',
            method: 'GET',
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            cache: 'no-store'
          }
        );

        if (response && response.status === 404) {
          return name;
        }
        return null;
      });

      const results = await Promise.all(checkPromises);
      const findings = results.filter(name => name !== null);

      sendResponse(findings);
    })();
    return true;
  }

  if (request.type === 'FETCH_NEXTJS_MANIFEST') {
    (async () => {
      try {
        const manifestContent = await throttledFetch(request.url, { pageUrl: sender.tab?.url });
        if (!manifestContent) {
          throw new Error('Manifest content could not be fetched or was empty.');
        }
        sendResponse({ status: 'success', data: manifestContent });
      } catch (error) {
        sendResponse({ status: 'error', message: error.message });
      }
    })();
    return true;
  }

  if (request.type === 'PROBE_SOURCE_MAPS') {
    (async () => {
      const promises = request.urls.map(async (url) => {
        try {
          const response = await throttledFetch(url, {
            method: 'HEAD',
            responseType: 'response',
            pageUrl: sender.tab?.url
          });

          if (!response) {
            return null;
          }

          if (response.status !== 200) {
            return null;
          }

          const contentType = response.headers.get('content-type')?.toLowerCase() || '';

          if (contentType.includes('text/html')) {
            return null;
          }

          const contentLength = parseInt(response.headers.get('content-length') || '0', 10);

          if (contentLength > 0 && (contentLength < 50 || contentLength > MAX_CONTENT_SIZE_BYTES)) {
            return null;
          }

          return url;

        } catch (error) {
          return null;
        }
      });

      const results = await Promise.all(promises);
      const validMaps = results.filter(url => url !== null);
      sendResponse(validMaps);
    })();
    return true;
  }
});
