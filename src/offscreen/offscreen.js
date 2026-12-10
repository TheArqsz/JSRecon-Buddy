import { MAX_SCAN_TIME_MS } from '../utils/constants.js';
import { performScan } from './scan-core.js';

export { performScan };

/**
 * Runs the scan in a dedicated worker so a runaway regex can be terminated.
 * @param {Array<{source: string, content: string, isTooLarge: boolean}>} allContentSources
 * @param {Array<object>} serializableRules
 * @returns {Promise<{status: string, data?: Array<object>, message?: string}>}
 */
export function runScanInWorker(allContentSources, serializableRules) {
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker(new URL('./regex-worker.js', import.meta.url), { type: 'module' });
    } catch (error) {
      reject(error);
      return;
    }

    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error(`Scan timed out after ${MAX_SCAN_TIME_MS} ms.`));
    }, MAX_SCAN_TIME_MS);
    if (typeof timer === 'object' && typeof timer.unref === 'function') {
      timer.unref();
    }

    const finish = (callback, value) => {
      clearTimeout(timer);
      try { worker.terminate(); } catch {}
      callback(value);
    };

    worker.onmessage = (event) => finish(resolve, event.data);
    worker.onerror = (event) => finish(reject, new Error(event.message || 'Scan worker failed.'));
    worker.postMessage({ allContentSources, serializableRules });
  });
}

async function scanDirect(allContentSources, serializableRules) {
  try {
    const rules = serializableRules.map(rule => ({
      ...rule,
      regex: new RegExp(rule.regex.source, rule.regex.flags),
    }));
    const findings = await performScan(allContentSources, rules);
    return { status: 'success', data: findings };
  } catch (error) {
    return { status: 'error', message: error.message };
  }
}

function defaultScanExecutor(allContentSources, serializableRules) {
  if (typeof Worker === 'function') {
    return runScanInWorker(allContentSources, serializableRules);
  }
  return scanDirect(allContentSources, serializableRules);
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  messageHandler(request, sender, sendResponse);
  return true;
});

/**
 * Handles incoming messages from the service worker, routes them, and sends a response.
 * Dedicated for testing purposes to allow direct invocation.
 * @param {object} request - The message request object.
 * @param {chrome.runtime.MessageSender} sender - The sender of the message.
 * @param {function(any): void} sendResponse - The function to call to send a response.
 */
export async function messageHandler(request, sender, sendResponse) {
  if (request.type === 'ping') {
    sendResponse({ status: 'ready' });
    return true;
  }

  if (request.type === 'scanContent') {
    try {
      const response = await defaultScanExecutor(
        request.allContentSources,
        request.serializableRules,
      );
      sendResponse(response);
    } catch (error) {
      console.warn("[JS Recon Buddy] An error has occurred during offscreen scan:", error);
      sendResponse({ status: 'error', message: error.message });
    }
    return true;
  }
  return false;
}
