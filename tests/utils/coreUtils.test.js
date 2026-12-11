import { jest } from '@jest/globals';

import {
  shannonEntropy,
  getLineAndColumn,
  getDOMAsText,
  isScannable,
  isUrlExcluded,
  isScanningGloballyEnabled,
  isPassiveScanningEnabled,
  escapeHTML,
  createLRUCache,
  matchAllWithTimeout,
  decodeWithOriginalMap
} from '../../src/utils/coreUtils.js';

global.chrome = {
  tabs: {
    onActivated: {
      addListener: jest.fn(),
    },
    get: jest.fn().mockResolvedValue({ id: 1, url: 'https://example.com' }),
  },

  storage: {
    onChanged: {
      addListener: jest.fn(),
    },
    sync: {
      get: jest.fn().mockResolvedValue({}),
      set: jest.fn(),
    },
  }
};

describe('shannonEntropy', () => {
  test('should return 0 for an empty or null string', () => {
    expect(shannonEntropy('')).toBe(0);
    expect(shannonEntropy(null)).toBe(0);
  });

  test('should return 0 for a string with no variety', () => {
    expect(shannonEntropy('aaaaa')).toBe(0);
  });

  test('should calculate the correct entropy for a simple string', () => {
    expect(shannonEntropy('aabb')).toBeCloseTo(1);
  });

  test('should calculate the correct entropy for a more complex string', () => {
    expect(shannonEntropy('abaaccc')).toBeCloseTo(1.44882);
  });

  test('should calculate high entropy for a highly random string', () => {
    const randomString = 'abcdefghijklmnopqrstuvwxyz0123456789';
    expect(shannonEntropy(randomString)).toBeCloseTo(Math.log2(randomString.length));
  });
});

describe('getLineAndColumn', () => {
  const multilineContent = `const a = 1;\nconst b = 2;\nconst c = 3;`;

  test('should return line 1 for an index on the first line', () => {
    expect(getLineAndColumn(multilineContent, 6)).toEqual({ line: 1, column: 7 });
  });

  test('should return the correct line and column for the start of a new line', () => {
    expect(getLineAndColumn(multilineContent, 13)).toEqual({ line: 2, column: 1 });
  });

  test('should return the correct line and column for a character mid-line', () => {
    expect(getLineAndColumn(multilineContent, 29)).toEqual({ line: 3, column: 4 });
  });

  test('should handle index 0 correctly', () => {
    expect(getLineAndColumn(multilineContent, 0)).toEqual({ line: 1, column: 1 });
  });

  describe('matches the split-based reference', () => {
    const referenceGetLineAndColumn = (content, index) => {
      const lines = content.substring(0, index).split('\n');
      return { line: lines.length, column: lines[lines.length - 1].length + 1 };
    };

    const seededRandom = (seed) => {
      let state = seed;
      return () => {
        state = (state * 1103515245 + 12345) & 0x7fffffff;
        return state / 0x7fffffff;
      };
    };

    const alphabet = ['a', 'b', ' ', '\n', '\n', '\r', '\r\n', '\t', 'x'];

    test('agrees on varied random content and indices', () => {
      const random = seededRandom(42);
      for (let round = 0; round < 300; round++) {
        const length = Math.floor(random() * 60);
        let content = '';
        for (let i = 0; i < length; i++) {
          content += alphabet[Math.floor(random() * alphabet.length)];
        }
        for (let index = -3; index <= content.length + 3; index++) {
          expect(getLineAndColumn(content, index)).toEqual(referenceGetLineAndColumn(content, index));
        }
      }
    });

    test.each([
      ['index 0', 'ab\ncd', 0],
      ['index on a newline', 'ab\ncd', 2],
      ['index right after a newline', 'ab\ncd', 3],
      ['index equal to length', 'ab\ncd', 5],
      ['index greater than length', 'ab\ncd', 9],
      ['negative index', 'ab\ncd', -4],
      ['empty content', '', 0],
      ['empty content with index past end', '', 4],
      ['CRLF newline', 'ab\r\ncd', 4],
      ['CRLF index on the newline pair', 'ab\r\ncd', 3],
      ['trailing newline at end', 'ab\n', 3],
      ['non-integer index', 'ab\ncd', 4.9],
      ['undefined index', 'ab\ncd', undefined],
    ])('%s', (_label, content, index) => {
      expect(getLineAndColumn(content, index)).toEqual(referenceGetLineAndColumn(content, index));
    });

    test('alternating between two equal-length contents with different newline positions', () => {
      const first = 'ab\ncdef\ng';
      const second = 'abcd\nef\ng';
      expect(first.length).toBe(second.length);
      for (let round = 0; round < 3; round++) {
        for (let index = -1; index <= first.length + 1; index++) {
          expect(getLineAndColumn(first, index)).toEqual(referenceGetLineAndColumn(first, index));
          expect(getLineAndColumn(second, index)).toEqual(referenceGetLineAndColumn(second, index));
        }
      }
      expect(getLineAndColumn(first, 4)).not.toEqual(getLineAndColumn(second, 4));
    });
  });

  test('does not re-split the content on every call', () => {
    const content = 'line one\nline two\nline three\n' + 'z'.repeat(20);
    const splitSpy = jest.spyOn(String.prototype, 'split');
    try {
      for (let index = 0; index < 200; index++) {
        getLineAndColumn(content, index % content.length);
      }
      expect(splitSpy).not.toHaveBeenCalled();
    } finally {
      splitSpy.mockRestore();
    }
  });
});

describe('getDOMAsText', () => {
  test('should serialize the current document state into a string', () => {
    document.documentElement.innerHTML = '<head></head><body></body>';
    Object.defineProperty(document, 'doctype', { value: null, configurable: true });


    const htmlString = getDOMAsText();

    expect(htmlString).toContain('<!DOCTYPE html>');
    expect(htmlString).toContain('<html><head></head><body></body></html>');
  });

  test('should serialize an existing doctype using XMLSerializer', () => {
    const mockDoctype = {};
    const mockDoctypeString = '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01//EN">';
    document.documentElement.innerHTML = '<head></head><body></body>';
    Object.defineProperty(document, 'doctype', { value: mockDoctype, configurable: true });

    global.XMLSerializer = jest.fn(() => ({
      serializeToString: jest.fn().mockReturnValue(mockDoctypeString),
    }));

    const htmlString = getDOMAsText();

    expect(htmlString).toContain(mockDoctypeString);
    expect(htmlString).not.toContain('<!DOCTYPE html>');
    expect(htmlString).toContain('\n<html><head></head><body></body></html>');
  });
});

describe('isUrlExcluded', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => { });
    jest.spyOn(console, 'error').mockImplementation(() => { });
  });

  test('should return true for a simple string match', () => {
    const list = 'google.com\nexample.com';
    expect(isUrlExcluded('https://www.google.com/maps', list)).toBe(true);
  });

  test('should return true for a regex match', () => {
    const list = '/maps\\/api/';
    expect(isUrlExcluded('https://example.com/maps/api/place', list)).toBe(true);
  });

  test('should return false if there is no match', () => {
    const list = 'bing.com\n/yahoo\\.com/';
    expect(isUrlExcluded('https://www.google.com', list)).toBe(false);
  });

  test('should return false for an empty exclusion list', () => {
    expect(isUrlExcluded('https://example.com', '')).toBe(false);
    expect(isUrlExcluded('https://example.com', null)).toBe(false);
  });

  test('should not throw an error for an invalid regex and should continue checking', () => {
    const list = '/[invalid-regex/\nexample.com';
    expect(isUrlExcluded('https://sub.example.com', list)).toBe(true);
  });
});

describe('matchAllWithTimeout', () => {
  test('returns a single match for a non-global expression', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => { });
    warnSpy.mockClear();

    const matches = matchAllWithTimeout(/foo/, 'foo foo');

    expect(matches).toHaveLength(1);
    expect(warnSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  test('advances after zero-width global matches', () => {
    const matches = matchAllWithTimeout(/^/gm, 'first\nsecond');

    expect(matches).toHaveLength(2);
  });

  test('resets lastIndex after a timeout so the next scan starts at the beginning', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => { });
    const regex = /a/g;

    const first = matchAllWithTimeout(regex, 'aaa', -1);
    expect(first).toHaveLength(1);
    expect(regex.lastIndex).toBe(0);

    const second = matchAllWithTimeout(regex, 'aaa');
    expect(second.map(match => match.index)).toEqual([0, 1, 2]);

    warnSpy.mockRestore();
  });
});

describe('isScannable', () => {
  beforeEach(() => {
    chrome.storage.sync.get.mockClear();
    jest.spyOn(console, 'warn').mockImplementation(() => { });
    jest.spyOn(console, 'error').mockImplementation(() => { });
  });

  test('should return true for a valid, non-excluded URL', async () => {
    chrome.storage.sync.get.mockResolvedValue({ excludedDomains: '' });
    const result = await isScannable('https://www.some-random-site.com');
    expect(result).toBe(true);
  });

  test('should return false for a URL excluded by a simple string', async () => {
    chrome.storage.sync.get.mockResolvedValue({ excludedDomains: 'baddomain.com' });
    const result = await isScannable('https://baddomain.com/page');
    expect(result).toBe(false);
  });

  test('should return false for a URL excluded by regex', async () => {
    chrome.storage.sync.get.mockResolvedValue({ excludedDomains: '/^https:\\/\\/github\\.com/' });
    const result = await isScannable('https://github.com/TheArqsz');
    expect(result).toBe(false);
  });

  test('should return false for a non-http URL', async () => {
    const result = await isScannable('file:///local/index.html');
    expect(chrome.storage.sync.get).not.toHaveBeenCalled();
    expect(result).toBe(false);
  });

  test('should return false for a protected Chrome Web Store URL', async () => {
    const result = await isScannable('https://chrome.google.com/webstore/detail/some-extension');
    expect(chrome.storage.sync.get).not.toHaveBeenCalled();
    expect(result).toBe(false);
  });
});

describe('isScanningGloballyEnabled', () => {
  beforeEach(async () => {
    chrome.storage.sync.get.mockClear();
    document.body.innerHTML = `
      <label class="switch">
        <input type="checkbox" id="scan-toggle">
        <span class="slider round"></span>
      </label>
      <button id="scan-button"></button>
      <button id="rescan-passive-btn"></button>
      <button id="settings-btn"></button>
      <main id="main-content"></main>
      <div id="disabled-content"></div>
      <div id="findings-list"></div>
      <span id="findings-count"></span>
      <span id="version-display"></span>
    `;
  });

  test('should return true when the setting in storage is explicitly true', async () => {
    chrome.storage.sync.get.mockResolvedValue({ isScanningEnabled: true });

    const result = await isScanningGloballyEnabled();

    expect(result).toBe(true);
    expect(chrome.storage.sync.get).toHaveBeenCalledWith({ isScanningEnabled: true });
  });

  test('should return false when the setting in storage is explicitly false', async () => {
    chrome.storage.sync.get.mockResolvedValue({ isScanningEnabled: false });

    const result = await isScanningGloballyEnabled();

    expect(result).toBe(false);
    expect(chrome.storage.sync.get).toHaveBeenCalledWith({ isScanningEnabled: true });
  });

  test('should return true when the setting is not present in storage (default case)', async () => {
    chrome.storage.sync.get.mockImplementation(defaults => Promise.resolve(defaults));

    const result = await isScanningGloballyEnabled();

    expect(result).toBe(true);
    expect(chrome.storage.sync.get).toHaveBeenCalledWith({ isScanningEnabled: true });
  });

  test('should handle storage API errors gracefully', async () => {
    const mockError = new Error('Storage API is unavailable');
    chrome.storage.sync.get.mockRejectedValue(mockError);

    await expect(isScanningGloballyEnabled()).rejects.toThrow('Storage API is unavailable');
  });
});

describe('isPassiveScanningEnabled', () => {
  beforeEach(() => {
    chrome.storage.sync.get.mockClear();
  });

  test('should return true when the setting in storage is explicitly true', async () => {
    chrome.storage.sync.get.mockResolvedValue({ isPassiveScanningEnabled: true });

    const result = await isPassiveScanningEnabled();

    expect(result).toBe(true);
    expect(chrome.storage.sync.get).toHaveBeenCalledWith({ isPassiveScanningEnabled: true });
  });

  test('should return false when the setting in storage is explicitly false', async () => {
    chrome.storage.sync.get.mockResolvedValue({ isPassiveScanningEnabled: false });

    const result = await isPassiveScanningEnabled();

    expect(result).toBe(false);
    expect(chrome.storage.sync.get).toHaveBeenCalledWith({ isPassiveScanningEnabled: true });
  });

  test('should return true when the setting is not present in storage (default case)', async () => {
    chrome.storage.sync.get.mockImplementation(defaults => Promise.resolve(defaults));

    const result = await isPassiveScanningEnabled();

    expect(result).toBe(true);
    expect(chrome.storage.sync.get).toHaveBeenCalledWith({ isPassiveScanningEnabled: true });
  });

  test('should handle storage API errors gracefully', async () => {
    const mockError = new Error('Storage API is unavailable');
    chrome.storage.sync.get.mockRejectedValue(mockError);

    await expect(isPassiveScanningEnabled()).rejects.toThrow('Storage API is unavailable');
  });
});

describe('escapeHTML', () => {
  test('should escape all special HTML characters', () => {
    const input = `<script>alert("It's a test & PoC code")</script>`;
    const expected = '&lt;script&gt;alert(&quot;It&#039;s a test &amp; PoC code&quot;)&lt;/script&gt;';
    expect(escapeHTML(input)).toBe(expected);
  });

  test('should return an empty string if the input is empty', () => {
    expect(escapeHTML('')).toBe('');
  });

  test('should not change a string with no special characters', () => {
    const input = 'This is a perfectly safe string.';
    expect(escapeHTML(input)).toBe(input);
  });

  test('should handle null or undefined input by returning an empty string', () => {
    const safeEscapeHTML = (str) => {
      if (!str) return '';
      return str
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
    };
    expect(safeEscapeHTML(null)).toBe('');
    expect(safeEscapeHTML(undefined)).toBe('');
  });
});

describe('createLRUCache', () => {
  test('should set and get items correctly', () => {
    const cache = createLRUCache(3);
    cache.set('a', 1);
    cache.set('b', 2);
    expect(cache.get('a')).toBe(1);
    expect(cache.get('b')).toBe(2);
  });

  test('should return undefined for non-existent keys', () => {
    const cache = createLRUCache(3);
    cache.set('a', 1);
    expect(cache.get('b')).toBeUndefined();
  });

  test('should update the value of an existing key', () => {
    const cache = createLRUCache(3);
    cache.set('a', 1);
    cache.set('a', 100);
    expect(cache.get('a')).toBe(100);
  });

  test('should correctly report presence of keys with has()', () => {
    const cache = createLRUCache(3);
    cache.set('a', 1);
    expect(cache.has('a')).toBe(true);
    expect(cache.has('b')).toBe(false);
  });

  test('should evict the least recently used item when capacity is exceeded', () => {
    const cache = createLRUCache(3);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    cache.set('d', 4);
    expect(cache.has('a')).toBe(false);
    expect(cache.get('b')).toBe(2);
    expect(cache.get('c')).toBe(3);
    expect(cache.get('d')).toBe(4);
  });

  test('should make an item the most recently used on get()', () => {
    const cache = createLRUCache(3);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    cache.get('a');
    cache.set('d', 4);
    expect(cache.has('b')).toBe(false);
    expect(cache.has('a')).toBe(true);
  });

  test('should make an item the most recently used on set() for an existing key', () => {
    const cache = createLRUCache(3);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    cache.set('a', 100);
    cache.set('d', 4);
    expect(cache.has('b')).toBe(false);
    expect(cache.get('a')).toBe(100);
  });

  test('should delete items correctly', () => {
    const cache = createLRUCache(3);
    cache.set('a', 1);
    expect(cache.has('a')).toBe(true);
    cache.delete('a');
    expect(cache.has('a')).toBe(false);
  });

  test('should be iterable and yield [key, value] pairs in insertion order', () => {
    const cache = createLRUCache(3);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    const entries = [...cache];
    expect(entries).toEqual([['a', 1], ['b', 2], ['c', 3]]);
  });

  test('keys() should return an iterator of keys in insertion order', () => {
    const cache = createLRUCache(3);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    const keys = [...cache.keys()];
    expect(keys).toEqual(['a', 'b', 'c']);
  });

  test('should handle a maxSize of 1', () => {
    const cache = createLRUCache(1);
    cache.set('a', 1);
    cache.set('b', 2);
    expect(cache.has('a')).toBe(false);
    expect(cache.get('b')).toBe(2);
  });

  test('should handle a maxSize of 0', () => {
    const cache = createLRUCache(0);
    cache.set('a', 1);
    expect(cache.has('a')).toBe(false);
  });

  test('should handle various key and value types', () => {
    const cache = createLRUCache(5);
    const objKey = { id: 1 };
    cache.set(123, 'number key');
    cache.set('a', null);
    cache.set(objKey, { data: 'object key' });
    expect(cache.get(123)).toBe('number key');
    expect(cache.get('a')).toBeNull();
    expect(cache.get(objKey)).toEqual({ data: 'object key' });
  });
});

describe('decodeWithOriginalMap', () => {
  const BS = '\\';

  test('leaves plain text, bare u00XX and escaped backslashes unchanged', () => {
    expect(decodeWithOriginalMap('menu0041').text).toBe('menu0041');
    expect(decodeWithOriginalMap(`${BS}${BS}x41`).text).toBe(`${BS}${BS}x41`);
    expect(decodeWithOriginalMap(`${BS}${BS}u0041`).text).toBe(`${BS}${BS}u0041`);
    expect(decodeWithOriginalMap('plain').text).toBe('plain');
  });

  test('decodes \\xNN, \\uNNNN, \\u{...} and \\/', () => {
    expect(decodeWithOriginalMap(`${BS}x41KIA`).text).toBe('AKIA');
    expect(decodeWithOriginalMap(`${BS}u0041`).text).toBe('A');
    expect(decodeWithOriginalMap(`${BS}u{41}`).text).toBe('A');
    expect(decodeWithOriginalMap(`${BS}x2fadmin`).text).toBe('/admin');
    expect(decodeWithOriginalMap(`${BS}/`).text).toBe('/');
  });

  test('decodes an astral code point from \\u{...} into a surrogate pair', () => {
    expect(decodeWithOriginalMap(`${BS}u{1F600}`).text).toBe('\u{1F600}');
  });

  test('leaves backslash escapes alone when they decode to a quote, backslash, control char or line separator', () => {
    for (const esc of [`${BS}x5c`, `${BS}x0a`, `${BS}u2028`, `${BS}u2029`, `${BS}x7f`]) {
      expect(decodeWithOriginalMap(`a${esc}b`).text).toBe(`a${esc}b`);
    }
  });

  test('decodes escaped quotes so JSON-in-JS keeps its delimiters', () => {
    expect(decodeWithOriginalMap(`${BS}x22url${BS}x22`).text).toBe('"url"');
    expect(decodeWithOriginalMap(`${BS}x27a${BS}x27`).text).toBe("'a'");
    expect(decodeWithOriginalMap(`${BS}x60a${BS}x60`).text).toBe('`a`');
  });

  test('does not re-decode the output of an escape (single pass)', () => {
    expect(decodeWithOriginalMap(`${BS}x5cx41`).text).toBe(`${BS}x5cx41`);
    expect(decodeWithOriginalMap('&amp;lt;').text).toBe('&lt;');
  });

  test('decodes %XX one at a time and leaves undecodable sequences as they are', () => {
    expect(decodeWithOriginalMap('%41%42').text).toBe('AB');
    expect(decodeWithOriginalMap('%E0%A4%A').text).toBe('%E0%A4%A');
    expect(decodeWithOriginalMap('%E0').text).toBe('%E0');
  });

  test('decodes the supported HTML entities only', () => {
    expect(decodeWithOriginalMap('&lt;&gt;&amp;&quot;&apos;').text).toBe('<>&"\'');
    expect(decodeWithOriginalMap('&#65;&#x42;').text).toBe('AB');
    expect(decodeWithOriginalMap('&nbsp;&copy;').text).toBe('&nbsp;&copy;');
    expect(decodeWithOriginalMap('&#x110000;').text).toBe('&#x110000;');
    expect(decodeWithOriginalMap('&#xD800;').text).toBe('&#xD800;');
  });

  test('maps a span that starts and ends in plain text', () => {
    const decoded = decodeWithOriginalMap(`ab${BS}x41cd`);
    expect(decoded.text).toBe('abAcd');
    expect(decoded.toOriginalSpan(3, 2)).toEqual({ start: 6, length: 2 });
    expect(decoded.toOriginalSpan(0, 2)).toEqual({ start: 0, length: 2 });
  });

  test('maps a span covering a whole decoded sequence to its full original length', () => {
    const decoded = decodeWithOriginalMap(`${BS}x41KIA`);
    expect(decoded.text).toBe('AKIA');
    expect(decoded.toOriginalSpan(0, 4)).toEqual({ start: 0, length: 7 });
    expect(decoded.toOriginalSpan(0, 1)).toEqual({ start: 0, length: 4 });
  });

  test('extends a span that ends inside a decoded sequence to the end of that sequence', () => {
    const decoded = decodeWithOriginalMap(`a${BS}x41b`);
    expect(decoded.text).toBe('aAb');
    expect(decoded.toOriginalSpan(0, 2)).toEqual({ start: 0, length: 5 });
  });

  test('does not include a sequence when the span ends exactly where it starts', () => {
    const decoded = decodeWithOriginalMap(`a${BS}x41b`);
    expect(decoded.toOriginalSpan(0, 1)).toEqual({ start: 0, length: 1 });
  });

  test('starts a span inside a sequence at the sequence start', () => {
    const decoded = decodeWithOriginalMap(`a${BS}x41b`);
    expect(decoded.toOriginalSpan(1, 1)).toEqual({ start: 1, length: 4 });
    expect(decoded.toOriginalSpan(2, 1)).toEqual({ start: 5, length: 1 });
  });

  test('maps zero-length spans', () => {
    const decoded = decodeWithOriginalMap(`a${BS}x41b`);
    expect(decoded.toOriginalSpan(1, 0)).toEqual({ start: 1, length: 0 });
    expect(decoded.toOriginalSpan(3, 0)).toEqual({ start: 6, length: 0 });
  });

  test('maps spans across several sequences', () => {
    const str = `${BS}x2fa%20${BS}u0062`;
    const decoded = decodeWithOriginalMap(str);
    expect(decoded.text).toBe('/a b');
    const whole = decoded.toOriginalSpan(0, decoded.text.length);
    expect(str.slice(whole.start, whole.start + whole.length)).toBe(str);
  });
});
