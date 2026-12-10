import { jest } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export const OVERLAY_HTML = fs.readFileSync(path.join(ROOT, 'src/overlay/overlay.html'), 'utf8');
export const OVERLAY_ID = 'bug-bounty-scanner-overlay';

/** Waits until predicate() returns a truthy value, polling the event loop. */
export async function waitFor(predicate, timeoutMs = 3000) {
  const started = Date.now();
  for (;;) {
    const value = predicate();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/**
 * Loads the real src/overlay/overlay.js into jsdom with a cached scan result.
 * @param {{results: Record<string, Record<string, Array<object>>>, contentMap?: object}} data
 *   results are plain objects (the shape stored in chrome.storage.local).
 * @returns {Promise<{host: HTMLElement, root: ShadowRoot}>}
 */
export async function loadOverlay({ results, contentMap = {} }) {
  document.body.innerHTML = '';
  document.getElementById(OVERLAY_ID)?.remove();

  chrome.runtime.getURL = (p) => path.join(ROOT, p);
  global.fetch = jest.fn(async () => ({ text: async () => OVERLAY_HTML }));
  chrome.storage.local.get = jest.fn(async (key) => ({
    [key]: { timestamp: Date.now(), results, contentMap },
  }));
  chrome.storage.sync.get = jest.fn(async () => ({}));
  chrome.runtime.sendMessage = jest.fn(async () => undefined);

  jest.resetModules();
  await import(path.join(ROOT, 'src/overlay/overlay.js'));

  const host = await waitFor(() => document.getElementById(OVERLAY_ID));
  const root = host.shadowRoot;
  await waitFor(() => root.querySelector('.scanner-overlay__results'));
  await waitFor(() => root.querySelector('.scanner-overlay__results > *'));
  return { host, root };
}

/** Builds one occurrence object in the stored shape. */
export function occ(source, extra = {}) {
  return { source, ruleId: 'generic-secret', index: 0, secretLength: 4, line: 1, column: 1, ...extra };
}
