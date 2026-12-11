/**
 * Calculates the Shannon entropy of a string.
 * @param {string} str The string to analyze.
 * @returns {number} The entropy value.
 */
export function shannonEntropy(str) {
  if (!str) {
    return 0;
  }
  const len = str.length;
  const frequencies = {};

  for (const char of str) {
    frequencies[char] = (frequencies[char] || 0) + 1;
  }

  let entropy = 0;
  for (const freq of Object.values(frequencies)) {
    const p = freq / len;
    entropy -= p * Math.log2(p);
  }

  return entropy;
}


let lineStartsContent = null;
let lineStarts = null;

/**
 * Calculates the line and column number for a given character index in a string.
 * @param {string} content The full text content.
 * @param {number} index The character index of the finding.
 * @returns {{line: number, column: number}}
 */
export function getLineAndColumn(content, index) {
  if (content !== lineStartsContent) {
    lineStarts = [0];
    for (let i = content.indexOf('\n'); i !== -1; i = content.indexOf('\n', i + 1)) lineStarts.push(i + 1);
    lineStartsContent = content;
  }
  const end = index === undefined ? content.length : Math.min(Math.max(Math.trunc(index) || 0, 0), content.length);
  const line = upperBound(lineStarts, end);
  return { line, column: end - lineStarts[line - 1] + 1 };
}

/**
 * Captures the current state of the live DOM and serializes it into a
 * full HTML text string.
 *
 * This is an approximation of the "View Source" content but reflects
 * any modifications made by JavaScript after the page has loaded. It
 * gracefully handles pages without a DOCTYPE by providing a standard
 * HTML5 doctype as a fallback.
 *
 * @returns {string} A string representing the complete, current HTML
 * of the document, including the DOCTYPE declaration.
 * @example
 * const currentPageHTML = getDOMAsText();
 * console.log(currentPageHTML);
 */
export function getDOMAsText() {
  const doctypeString = document.doctype
    ? new XMLSerializer().serializeToString(document.doctype)
    : '<!DOCTYPE html>';

  const html = document.documentElement.outerHTML;
  return doctypeString + '\n' + html;
}

/**
 * Determines if a given URL is scannable by the extension, including user-defined exclusions.
 * This is an async function as it checks browser storage for the exclusion list.
 *
 * By default, URL is considered scannable if it is a standard webpage (starts with 'http')
 * and is not a protected or restricted domain, such as the Chrome Web Store.
 *
 * @param {string | undefined | null} url The URL to validate.
 * @returns {Promise<boolean>} A promise that resolves to true if the URL is scannable.
 */
export async function isScannable(url) {
  if (!url || !url.startsWith('http') ||
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://chromewebstore.google.com/') ||
    url.startsWith('https://addons.mozilla.org')) {
    return false;
  }

  const { excludedDomains } = await chrome.storage.sync.get({ excludedDomains: '' });
  if (isUrlExcluded(url, excludedDomains)) {
    return false;
  }

  return true;
};

/**
 * Checks if a given URL matches any of the patterns in the exclusion list.
 * @param {string} url The URL of the tab to check.
 * @param {string} excludedList A newline-separated string of domains/patterns.
 * @returns {boolean} True if the URL should be excluded, false otherwise.
 */
export function isUrlExcluded(url, excludedList) {
  if (!excludedList) return false;
  const patterns = excludedList.split('\n').filter(p => p.trim() !== '');

  for (const pattern of patterns) {
    try {
      if (pattern.startsWith('/') && pattern.endsWith('/')) {
        const regex = new RegExp(pattern.slice(1, -1));
        try {
          const matches = matchAllWithTimeout(regex, url, 100);
          if (matches && matches.length > 0) {
            return true;
          }
        } catch (timeoutError) {
          console.warn(`[JS Recon Buddy] Regex timeout for pattern: ${pattern}`);
          continue;
        }
      } else {
        if (url.toLowerCase().includes(pattern.toLowerCase())) {
          return true;
        }
      }
    } catch (e) {
      console.warn(`[JS Recon Buddy] Invalid Regex in exclusion list: ${pattern}`);
    }
  }
  return false;
}

/**
 * Checks if scanning is globally enabled by the user.
 * The setting is retrieved from `chrome.storage.sync` and defaults to true.
 * @async
 * @returns {Promise<boolean>} A promise that resolves to `true` if scanning is enabled, otherwise `false`.
 */
export async function isScanningGloballyEnabled() {
  const { isScanningEnabled } = await chrome.storage.sync.get({ isScanningEnabled: true });
  return isScanningEnabled;
}

/**
 * Checks if passive scanning is enabled by the user.
 * The setting is retrieved from `chrome.storage.sync` and defaults to true.
 * @async
 * @returns {Promise<boolean>} A promise that resolves to `true` if passive scanning is enabled, otherwise `false`.
 */
export async function isPassiveScanningEnabled() {
  const { isPassiveScanningEnabled } = await chrome.storage.sync.get({ isPassiveScanningEnabled: true });
  return isPassiveScanningEnabled;
}

/**
 * Escapes HTML special characters in a string to prevent injection when rendering.
 * @param {string} str - The string to escape.
 * @returns {string} The HTML-safe string.
 */
export const escapeHTML = (str) => {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
};

// Escaped backslash pair first, so `\\x41` is consumed as a pair.
const ENCODED_SEQUENCE = /\\\\|\\x[0-9a-fA-F]{2}|\\u\{[0-9a-fA-F]{1,6}\}|\\u[0-9a-fA-F]{4}|\\\/|%[0-9a-fA-F]{2}|&(?:lt|gt|amp|quot|apos|#[0-9]+|#[xX][0-9a-fA-F]+);/g;

// Backslash escapes decoding to these stay as written (quotes decode).
const UNSAFE_ESCAPE_CHAR = /^[\p{Cc}\p{Zl}\p{Zp}\\]$/u;

const NAMED_ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function validCodePoint(codePoint) {
  if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return null;
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) return null;
  return codePoint;
}

function decodeSequence(token) {
  if (token === '\\\\') return null;
  if (token[0] === '%') {
    try {
      return decodeURIComponent(token);
    } catch (err) {
      return null;
    }
  }
  if (token[0] === '&') {
    const name = token.slice(1, -1);
    if (NAMED_ENTITIES[name]) return NAMED_ENTITIES[name];
    const isHex = name[1] === 'x' || name[1] === 'X';
    const codePoint = validCodePoint(isHex ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10));
    return codePoint === null ? null : String.fromCodePoint(codePoint);
  }

  let codePoint;
  if (token[1] === '/') codePoint = 0x2f;
  else if (token[2] === '{') codePoint = parseInt(token.slice(3, -1), 16);
  else codePoint = parseInt(token.slice(2), 16);
  const safeCodePoint = validCodePoint(codePoint);
  if (safeCodePoint === null) return null;
  const char = String.fromCodePoint(safeCodePoint);
  return UNSAFE_ESCAPE_CHAR.test(char) ? null : char;
}

function lowerBound(sorted, value) {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (sorted[mid] < value) low = mid + 1;
    else high = mid;
  }
  return low;
}

function upperBound(sorted, value) {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (sorted[mid] <= value) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * Decodes escapes, percent-encoding and HTML entities in one pass. A span that touches a
 * decoded sequence covers the whole original sequence.
 * @param {string} str - The original text.
 * @returns {{text: string, toOriginalSpan: (start: number, length: number) => {start: number, length: number}}}
 */
export function decodeWithOriginalMap(str) {
  const decodedStarts = [];
  const decodedEnds = [];
  const originalStarts = [];
  const originalEnds = [];
  const cumulativeShift = [];

  const sequences = new RegExp(ENCODED_SEQUENCE.source, 'g');
  let text = '';
  let copiedUpTo = 0;
  let match;
  while ((match = sequences.exec(str)) !== null) {
    const replacement = decodeSequence(match[0]);
    if (replacement === null) continue;

    text += str.slice(copiedUpTo, match.index);
    const decodedStart = text.length;
    text += replacement;
    copiedUpTo = match.index + match[0].length;

    const count = decodedStarts.length;
    const shift = match[0].length - replacement.length;
    decodedStarts.push(decodedStart);
    decodedEnds.push(decodedStart + replacement.length);
    originalStarts.push(match.index);
    originalEnds.push(copiedUpTo);
    cumulativeShift.push((count > 0 ? cumulativeShift[count - 1] : 0) + shift);
  }
  text += str.slice(copiedUpTo);

  const toOriginalSpan = (start, length) => {
    const end = start + length;

    const startEdit = upperBound(decodedEnds, start);
    const originalStart = startEdit < decodedEnds.length && decodedStarts[startEdit] <= start
      ? originalStarts[startEdit]
      : start + (startEdit > 0 ? cumulativeShift[startEdit - 1] : 0);

    const endEdit = lowerBound(decodedStarts, end) - 1;
    const originalEnd = endEdit >= 0 && decodedEnds[endEdit] >= end
      ? originalEnds[endEdit]
      : end + (endEdit >= 0 ? cumulativeShift[endEdit] : 0);

    return { start: originalStart, length: originalEnd - originalStart };
  };

  return { text, toOriginalSpan };
}

/**
 * Creates a simple LRU cache with a fixed size.
 * It mimics the Map API for `get`, `set`, `has`, `delete`, and `keys`.
 * @param {number} maxSize The maximum number of items to store in the cache.
 */
export function createLRUCache(maxSize) {
  const cache = new Map();

  return {
    has: (key) => cache.has(key),

    get: (key) => {
      if (!cache.has(key)) {
        return undefined;
      }
      const value = cache.get(key);
      cache.delete(key);
      cache.set(key, value);
      return value;
    },

    set: (key, value) => {
      if (cache.has(key)) {
        cache.delete(key);
      }
      cache.set(key, value);

      if (cache.size > maxSize) {
        const oldestKey = cache.keys().next().value;
        cache.delete(oldestKey);
      }
    },

    delete: (key) => cache.delete(key),
    keys: () => cache.keys(),
    [Symbol.iterator]: () => cache.entries(),
  };
}

/**
 * Executes a regex match with a cooperative time budget.
 *
 * This is not a hard timeout: a single `RegExp.exec()` call cannot be
 * interrupted. Run untrusted regexes in a worker that can be terminated
 * when a hard limit is required.
 * @param {RegExp} regex - The regex to execute.
 * @param {string} content - The string to scan.
 * @param {number} timeoutMs - Max execution time in milliseconds.
 * @returns {RegExpMatchArray[]}
 */
export function matchAllWithTimeout(regex, content, timeoutMs = 500) {
  const startTime = Date.now();
  const matches = [];
  let match;

  regex.lastIndex = 0;
  try {
    while ((match = regex.exec(content)) !== null) {
      matches.push(match);

      if (Date.now() - startTime > timeoutMs) {
        console.warn(`[JS Recon Buddy] Regex timeout exceeded for pattern: ${regex.source}`);
        break;
      }

      if (!regex.global && !regex.sticky) {
        break;
      }

      if (match[0].length === 0) {
        const nextIndex = match.index + (regex.unicode && content.codePointAt(match.index) > 0xFFFF ? 2 : 1);
        regex.lastIndex = nextIndex;
      }
    }
  } finally {
    regex.lastIndex = 0;
  }
  return matches;
}
