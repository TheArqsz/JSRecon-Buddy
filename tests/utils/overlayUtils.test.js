import { beforeEach, jest } from '@jest/globals';
import * as utils from '../../src/utils/overlayUtils.js';
import { getPatterns } from '../../src/utils/patterns.js';
import { shannonEntropy as realShannonEntropy, getLineAndColumn as realGetLineAndColumn } from '../../src/utils/coreUtils.js';

global.chrome = browser;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'warn').mockImplementation(() => { });
  jest.spyOn(console, 'log').mockImplementation(() => { });
  document.body.innerHTML = '';
});

describe('copyTextToClipboard', () => {
  test('should use navigator.clipboard in a secure context', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: jest.fn().mockResolvedValue(undefined) },
      configurable: true,
    });

    await utils.copyTextToClipboard('test text');
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('test text');
  });

  test('should use execCommand as a fallback in an insecure context', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    });

    document.execCommand = jest.fn();

    await utils.copyTextToClipboard('fallback text');
    expect(document.execCommand).toHaveBeenCalledWith('copy');

    delete document.execCommand;
  });

  test('should answer the copy event with the text and leave no DOM behind', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    const copied = [];
    document.execCommand = jest.fn(() => {
      const event = new Event('copy', { bubbles: true, cancelable: true });
      event.clipboardData = { setData: (type, text) => copied.push([type, text]) };
      document.body.dispatchEvent(event);
      copied.push(['defaultPrevented', event.defaultPrevented]);
    });
    const bodyAppend = jest.spyOn(document.body, 'appendChild');

    await utils.copyTextToClipboard('shadow text');

    expect(copied).toEqual([['text/plain', 'shadow text'], ['defaultPrevented', true]]);
    expect(bodyAppend).not.toHaveBeenCalled();
    expect(document.querySelector('textarea')).toBeNull();
    bodyAppend.mockRestore();
    delete document.execCommand;
  });

  test('should remove its copy listener when execCommand fails without a copy event', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    const setData = jest.fn();
    document.execCommand = jest.fn(() => {
      throw new Error('no user activation');
    });

    await utils.copyTextToClipboard('first');
    document.body.dispatchEvent(Object.assign(new Event('copy', { bubbles: true }), { clipboardData: { setData } }));

    expect(setData).not.toHaveBeenCalled();
    delete document.execCommand;
  });

  test('should log an error if the fallback execCommand fails', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    });

    document.execCommand = jest.fn(() => {
      throw new Error('Copy command failed');
    });

    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => { });

    await utils.copyTextToClipboard('text');

    expect(document.execCommand).toHaveBeenCalledWith('copy');
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "[JS Recon Buddy] Fallback copy failed",
      expect.any(Error)
    );

    consoleErrorSpy.mockRestore();
    delete document.execCommand;
  });
});


describe('decodeText', () => {
  test('should decode URI-encoded strings', () => {
    const encoded = 'Hello%20World';
    expect(utils.decodeText(encoded)).toBe('Hello World');
  });

  test('should decode unicode escape sequences', () => {
    const encoded = 'This is a test\\u003cscript\\u003e';
    expect(utils.decodeText(encoded)).toBe('This is a test<script>');
  });

  test('should decode HTML entities', () => {
    const encoded = '&lt;div&gt;Hello&lt;/div&gt;';
    expect(utils.decodeText(encoded)).toBe('<div>Hello</div>');
  });

  test('should handle an empty string', () => {
    expect(utils.decodeText('')).toBe('');
  });

  test('should return a string with no encoding unchanged', () => {
    expect(utils.decodeText('plain string')).toBe('plain string');
  });

  test('should return the original match if decodeURIComponent fails', () => {
    const invalidSequence = 'This has a bad URI sequence: %E0%A4%A';

    const result = utils.decodeText(invalidSequence);

    expect(result).toBe(invalidSequence);
  });
});

describe('getCacheKey', () => {
  test('should correctly concatenate the prefix and the URL', () => {
    const prefix = 'scan_cache_';
    const url = 'https://example.com/page';

    const result = utils.getCacheKey(prefix, url);

    expect(result).toBe('scan_cache_https://example.com/page');
  });
});

describe('getDomainInfo', () => {
  test('should handle a standard domain', () => {
    expect(utils.getDomainInfo('www.example.com')).toEqual({
      currentHostname: 'www.example.com',
      baseDomain: 'example.com',
    });
  });

  test('should handle a second-level domain (SLD) like .com.pl', () => {
    expect(utils.getDomainInfo('sub.domain.com.pl')).toEqual({
      currentHostname: 'sub.domain.com.pl',
      baseDomain: 'domain.com.pl',
    });
  });

  test('should handle a simple two-part domain', () => {
    expect(utils.getDomainInfo('example.com')).toEqual({
      currentHostname: 'example.com',
      baseDomain: 'example.com',
    });
  });

  test('should handle localhost', () => {
    expect(utils.getDomainInfo('localhost')).toEqual({
      currentHostname: 'localhost',
      baseDomain: 'localhost',
    });
  });

  test('should handle localhost with port', () => {
    expect(utils.getDomainInfo('localhost:4000')).toEqual({
      currentHostname: 'localhost:4000',
      baseDomain: 'localhost:4000',
    });
  });

  test('should handle an IP', () => {
    expect(utils.getDomainInfo('127.0.0.1')).toEqual({
      currentHostname: null,
      baseDomain: null,
    });
  });
});

describe('Caching Functions (get/set)', () => {
  const key = 'test-key';
  const results = new Map([['finding1', []]]);
  const contentMap = { 'source1': 'content' };
  const maxCacheSizeBytes = 5000;
  const cacheKeyPrefix = 'scan_';
  const maxCacheAgeMs = 3600000;

  test('setCachedResults should save data to local storage', async () => {
    await utils.setCachedResults(key, { cat: results }, contentMap, maxCacheSizeBytes, cacheKeyPrefix, maxCacheAgeMs);
    expect(browser.storage.local.set).toHaveBeenCalled();
    const callArg = browser.storage.local.set.mock.calls[0][0];
    expect(callArg[key].results.cat).toEqual({ finding1: [] });
  });

  test('getCachedResults should retrieve and deserialize data', async () => {
    browser.storage.local.get.mockResolvedValue({
      [key]: {
        results: { cat: { finding1: [] } },
        contentMap: {},
        timestamp: new Date().getTime(),
      }
    });

    const cached = await utils.getCachedResults(key, maxCacheAgeMs);
    expect(cached.results.cat).toBeInstanceOf(Map);
    expect(cached.results.cat.has('finding1')).toBe(true);
  });

  test('getCachedResults should return null for expired cache', async () => {
    browser.storage.local.get.mockResolvedValue({
      [key]: {
        timestamp: new Date().getTime() - (maxCacheAgeMs * 2),
      }
    });
    const cached = await utils.getCachedResults(key, maxCacheAgeMs);
    expect(cached).toBeNull();
    expect(browser.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'CLEAR_STALE_CACHE' }));
  });

  test('getCachedResults should return null for missing or invalid cache data', async () => {
    const key = 'test-key';
    const maxAgeMs = 3600000;

    browser.storage.local.get.mockResolvedValue({});
    let result = await utils.getCachedResults(key, maxAgeMs);
    expect(result).toBeNull();

    browser.storage.local.get.mockResolvedValue({
      [key]: {
        results: { some: 'data' }
      }
    });
    result = await utils.getCachedResults(key, maxAgeMs);
    expect(result).toBeNull();
  });

  test('setCachedResults should remove contentMap if size exceeds limit', async () => {
    const largeContentMap = { 'large_source': 'a'.repeat(maxCacheSizeBytes) };
    await utils.setCachedResults(key, { cat: results }, largeContentMap, maxCacheSizeBytes, cacheKeyPrefix, maxCacheAgeMs);
    const callArg = browser.storage.local.set.mock.calls[0][0];
    expect(callArg[key].contentMap).toEqual({});
  });

  test('getCachedResults should create an empty contentMap if it is missing', async () => {
    browser.storage.local.get.mockResolvedValue({
      'test-key': {
        results: {},
        timestamp: new Date().getTime(),
      }
    });

    const cached = await utils.getCachedResults('test-key', 3600000);

    expect(cached).not.toBeNull();
    expect(cached.contentMap).toEqual({});
  });

  test('setCachedResults should log a warning if setting cache fails', async () => {
    const key = 'test-key';
    const error = new Error('Quota exceeded');

    browser.storage.local.set.mockRejectedValueOnce(error);

    const consoleSpy = jest.spyOn(console, 'warn').mockImplementation(() => { });

    await utils.setCachedResults(key, {}, {}, 5000, 'scan_', 3600000);

    expect(browser.storage.local.set).toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalledWith(
      `[JS Recon Buddy] Failed to set cache for ${key}, even after size reduction:`,
      error
    );

    consoleSpy.mockRestore();
  });

  test('setCachedResults should correctly serialize Map objects into plain objects', async () => {
    const resultsWithMap = {
      'Potential Secrets': new Map([
        ['API_KEY_123', [{ source: 'file1.js' }]]
      ]),
      'SomeOtherCategory': ['value1', 'value2']
    };
    const key = 'serialization-test-key';

    await utils.setCachedResults(key, resultsWithMap, {}, 5000, 'scan_', 3600000);

    expect(browser.storage.local.set).toHaveBeenCalled();

    const callArg = browser.storage.local.set.mock.calls[0][0];
    const savedData = callArg[key];
    const savedResults = savedData.results;

    expect(savedResults['Potential Secrets']).not.toBeInstanceOf(Map);
    expect(savedResults['Potential Secrets']).toEqual({
      'API_KEY_123': [{ source: 'file1.js' }]
    });

    expect(savedResults).not.toHaveProperty('SomeOtherCategory');
  });
});

describe('updateOverlayHeader', () => {
  test('should update the text and add the correct class', () => {
    const statusElement = document.createElement('span');
    utils.updateOverlayHeader(statusElement, 'Scanning...', 'live');
    expect(statusElement.textContent).toBe('Scanning...');
    expect(statusElement.classList.contains('live-scan')).toBe(true);
  });

  test('should remove the class for non-live scans', () => {
    const statusElement = document.createElement('span');
    statusElement.classList.add('live-scan');
    utils.updateOverlayHeader(statusElement, 'Scan Complete');
    expect(statusElement.textContent).toBe('Scan Complete');
    expect(statusElement.classList.contains('live-scan')).toBe(false);
  });

  test('should log a warning if the status element is not provided', () => {
    const consoleSpy = jest.spyOn(console, 'warn').mockImplementation(() => { });

    utils.updateOverlayHeader(null, 'Some Text');

    expect(consoleSpy).toHaveBeenCalledWith(
      "[JS Recon Buddy] Cannot update overlay header: status element not provided."
    );

    consoleSpy.mockRestore();
  });
});

describe('gatherScripts', () => {
  test('should take the page sources from the background and fetch the external scripts', async () => {
    browser.runtime.sendMessage.mockReset();
    browser.runtime.sendMessage
      .mockResolvedValueOnce({
        status: 'success',
        scripts: [
          { source: 'Inline Script #1', code: 'inline' },
          { source: 'Main HTML Document (frame https://frame.example.com/f.html)', code: '<frame>' },
        ],
        externalScriptUrls: ['https://example.com/script.js'],
        privateFrameUrls: ['http://127.0.0.1/'],
        otherFrameUrls: ['https://ads.example.net/'],
      })
      .mockResolvedValueOnce([{ source: 'https://example.com/script.js', code: 'external code' }]);

    const result = await utils.gatherScripts('<html>...</html>');

    expect(browser.runtime.sendMessage).toHaveBeenNthCalledWith(1, { type: 'GET_PAGE_SOURCES' });
    expect(browser.runtime.sendMessage).toHaveBeenNthCalledWith(2, {
      type: 'FETCH_SCRIPTS',
      urls: ['https://example.com/script.js'],
    });
    expect(result.scripts.map(s => s.source)).toEqual([
      'Inline Script #1',
      'Main HTML Document (frame https://frame.example.com/f.html)',
      'https://example.com/script.js',
      'Main HTML Document',
    ]);
    expect(result.externalScriptUrls).toEqual(['https://example.com/script.js']);
    expect(result.privateFrameUrls).toEqual(['http://127.0.0.1/']);
    expect(result.otherFrameUrls).toEqual(['https://ads.example.net/']);
  });

  test('should log a warning and keep only the main HTML if chrome.runtime.sendMessage is not available', async () => {
    const originalSendMessage = chrome.runtime.sendMessage;
    chrome.runtime.sendMessage = undefined;

    const consoleSpy = jest.spyOn(console, 'warn').mockImplementation(() => { });

    const result = await utils.gatherScripts('<html></html>');

    expect(consoleSpy).toHaveBeenCalledWith(
      "[JS Recon Buddy] Cannot fetch external scripts: chrome.runtime.sendMessage is not available."
    );
    expect(result.scripts.map(s => s.source)).toEqual(['Main HTML Document']);

    consoleSpy.mockRestore();
    chrome.runtime.sendMessage = originalSendMessage;
  });
});

describe('isLocalSource', () => {
  test.each([
    ['HTML Document', true],
    ['Inline Script #2', true],
    ['Inline Script #1 (frame https://f.example.com/)', true],
    ['Main HTML Document', true],
    ['Main HTML Document (frame https://f.example.com/)', true],
    ['https://cdn.example.com/app.js', false],
  ])('%s is local: %s', (source, expected) => {
    expect(utils.isLocalSource(source)).toBe(expected);
  });
});

describe('generateFileTreeHTML', () => {
  test('should create a sorted, nested list of files and folders', () => {
    const paths = ['src/utils/api.js', 'assets/image.png', 'src/components/button.js'];
    const result = utils.generateFileTreeHTML(paths);

    expect(result).toContain('<details open><summary><span class="folder-icon">');
    expect(result).toContain('assets');
    expect(result).toContain('src');
    expect(result).toContain('api.js');
    expect(result.indexOf('assets')).toBeLessThan(result.indexOf('src'));
  });

  test('should return an empty string for no file paths', () => {
    expect(utils.generateFileTreeHTML([])).toBe('');
  });

  test('should sort folders before files at the same level, regardless of alphabetical order', () => {
    const paths = [
      'a-file.js',
      'z-folder/component.js'
    ];

    const result = utils.generateFileTreeHTML(paths);

    const folderIndex = result.indexOf('z-folder');
    const fileIndex = result.indexOf('a-file.js');

    expect(folderIndex).toBeGreaterThan(-1);
    expect(fileIndex).toBeGreaterThan(-1);
    expect(folderIndex).toBeLessThan(fileIndex);
  });

  test('should also sort folders before files when the folder is first alphabetically', () => {
    const paths = [
      'z-file.js',
      'a-folder/component.js'
    ];

    const result = utils.generateFileTreeHTML(paths);

    const folderIndex = result.indexOf('a-folder');
    const fileIndex = result.indexOf('z-file.js');

    expect(folderIndex).toBeGreaterThan(-1);
    expect(fileIndex).toBeGreaterThan(-1);
    expect(folderIndex).toBeLessThan(fileIndex);
  });

  test('should correctly sort a mixed list of files and folders', () => {
    const paths = [
      'z-file.js',
      'a-folder/a.js',
      'c-file.js',
      'b-folder/b.js'
    ];

    const result = utils.generateFileTreeHTML(paths);

    const folderA_Index = result.indexOf('a-folder');
    const folderB_Index = result.indexOf('b-folder');
    const fileC_Index = result.indexOf('c-file.js');
    const fileZ_Index = result.indexOf('z-file.js');

    expect(folderA_Index).toBeGreaterThan(-1);
    expect(folderB_Index).toBeGreaterThan(-1);
    expect(fileC_Index).toBeGreaterThan(-1);
    expect(fileZ_Index).toBeGreaterThan(-1);

    expect(folderA_Index).toBeLessThan(folderB_Index);
    expect(folderB_Index).toBeLessThan(fileC_Index);
    expect(fileC_Index).toBeLessThan(fileZ_Index);
  });
});

describe('generateFileTreeHTML icons and escaping', () => {
  test('folder and file icons are inline SVG, not emoji', () => {
    const result = utils.generateFileTreeHTML(['src/app.js']);
    expect(result).not.toContain('🗀');
    expect(result).not.toContain('🖹');
    expect(result).toMatch(/<span class="folder-icon"><svg[^>]*aria-hidden="true"[^>]*>/);
    expect(result).toMatch(/<span class="file-icon"><svg[^>]*aria-hidden="true"[^>]*>/);
    expect(result).toMatch(/<svg[^>]*fill="currentColor"|<svg[^>]*class="[^"]*"[^>]*>/);
  });

  test('names are still escaped inside the markup', () => {
    const result = utils.generateFileTreeHTML(['<img src=x onerror=alert(1)>/a&b.js']);
    expect(result).not.toContain('<img');
    expect(result).toContain('&lt;img');
    expect(result).toContain('a&amp;b.js');
  });
});

describe('generateReconFilename', () => {
  test('should generate a filename with both hostname and a sanitized path', () => {
    const url = 'https://www.example.com/user/profile/settings';
    const expected = 'recon_www.example.com_user_profile_settings.json';
    expect(utils.generateReconFilename(url)).toBe(expected);
  });

  test('should handle a URL with no path component', () => {
    const url = 'https://example.com';
    const expected = 'recon_example.com.json';
    expect(utils.generateReconFilename(url)).toBe(expected);
  });

  test('should return a fallback for an invalid URL', () => {
    const invalidUrl = 'not-a-valid-url';
    const expected = 'recon_scan_results.json';
    const consoleSpy = jest.spyOn(console, 'warn').mockImplementation(() => { });
    expect(utils.generateReconFilename(invalidUrl)).toBe(expected);
    expect(consoleSpy).toHaveBeenCalled();
    consoleSpy.mockRestore();
  });
});

describe('processScriptsAsync', () => {
  let mockDependencies;
  let mockPatterns;

  beforeEach(() => {
    mockDependencies = {
      shannonEntropy: jest.fn(str => (str.includes('low_entropy') ? 1 : 5)),
      getLineAndColumn: jest.fn().mockReturnValue({ line: 1, column: 1 }),
      getDomainInfo: jest.fn().mockReturnValue({
        currentHostname: 'app.example.com',
        baseDomain: 'example.com',
      }),
    };

    mockPatterns = {
      Subdomains: { regex: /([a-z0-9-]*\.example\.com)/g, group: 1 },
      Endpoints: { regex: /(["'`])(\/(?!\/)[a-z0-9_?&=\/\-#.]*)\1/g, group: 2 },
      'Potential Secrets': [{ regex: /key="([^"]+)"/g, group: 1, ruleEntropy: 4.0 }],
    };
  });

  test('should correctly process scripts and find valid items', async () => {
    const scripts = [
      { source: 'script1.js', code: 'fetch("https://api.example.com/data")' },
      { source: 'script2.js', code: 'const apiKey = "key=\"high_entropy_secret\""' },
    ];

    const { results } = await utils.processScriptsAsync(scripts, mockPatterns, mockDependencies);
    expect(results.Subdomains.has('api.example.com')).toBe(true);
    expect(results['Potential Secrets'].has('high_entropy_secret')).toBe(true);
  });

  test('should report both DOM XSS property assignments and method calls', async () => {
    const scripts = [
      {
        source: 'status_check.jsp',
        code: "eval('response'); element.innerHTML = value; document.write(value);",
      },
    ];

    const { results } = await utils.processScriptsAsync(scripts, getPatterns([]), mockDependencies);
    const findings = results['Potential DOM XSS Sinks'];

    expect(findings.has('eval')).toBe(true);
    expect(findings.has('innerHTML')).toBe(true);
    expect(findings.has('write')).toBe(true);
  });

  test('should filter out invalid findings based on validation rules', async () => {
    const scripts = [
      { source: 'script1.js', code: 'url = "other.domain.com"' },
      { source: 'script2.js', code: 'const pw = "key=\"low_entropy\""' },
    ];

    const { results } = await utils.processScriptsAsync(scripts, mockPatterns, mockDependencies);

    expect(results.Subdomains.size).toBe(0);
    expect(results['Potential Secrets'].size).toBe(0);
  });

  test('should find valid endpoints and filter out invalid ones', async () => {
    const scripts = [
      { source: 'api.js', code: 'const userPath = "/api/v1/users";' },
      { source: 'root.js', code: 'const rootPath = "/";' }
    ];

    const { results } = await utils.processScriptsAsync(scripts, mockPatterns, mockDependencies);

    expect(results.Endpoints.size).toBe(1);
    expect(results.Endpoints.has('/api/v1/users')).toBe(true);
    expect(results.Endpoints.has('/')).toBe(false);
  });

  test('should call the onProgress callback for each script processed', async () => {
    const scripts = [
      { source: 's1.js', code: 'code1' },
      { source: 's2.js', code: 'code2' },
      { source: 's3.js', code: null },
      { source: 's4.js', code: 'code4' },
    ];
    const onProgress = jest.fn();

    await utils.processScriptsAsync(scripts, mockPatterns, mockDependencies, onProgress);

    expect(onProgress).toHaveBeenCalledTimes(3);

    expect(onProgress).toHaveBeenLastCalledWith(3, 4);
  });

  test('should not find any subdomains when the hostname is invalid', async () => {
    mockDependencies.getDomainInfo.mockReturnValue({
      currentHostname: null,
      baseDomain: null,
    });

    const scripts = [
      { source: 'script1.js', code: 'fetch("https://api.example.com/data")' }
    ];

    const { results } = await utils.processScriptsAsync(scripts, mockPatterns, mockDependencies);

    expect(results.Subdomains.size).toBe(0);
  });

  test('should not add a finding if the specified regex group is empty or undefined', async () => {
    mockPatterns['Optional Group'] = {
      regex: /(domain.com)(\/path)?/g,
      group: 2,
    };

    const scripts = [
      { source: 'test.js', code: 'const url = "domain.com";' }
    ];

    const { results } = await utils.processScriptsAsync(scripts, mockPatterns, mockDependencies);

    expect(results['Optional Group']).toBeDefined();
    expect(results['Optional Group'].size).toBe(0);
  });

  test('should correctly trim whitespace from a finding', async () => {
    const scripts = [
      { source: 'whitespace.js', code: 'const secret = "key=\"   padded-secret   \""' }
    ];

    const { results } = await utils.processScriptsAsync(scripts, mockPatterns, mockDependencies);

    expect(results['Potential Secrets'].has('padded-secret')).toBe(true);

    expect(results['Potential Secrets'].has('   padded-secret   ')).toBe(false);
  });

  test('should correctly trim whitespace when falling back to group 0', async () => {
    const mockPatternsWithGroupFallback = {
      'Potential Secrets': [{
        regex: / secret-with-whitespace /g,
        ruleId: 'whitespace-fallback-test',
        ruleEntropy: 0,
      }],
    };

    const scripts = [
      { source: 'test.js', code: 'const value = " secret-with-whitespace ";' }
    ];

    const { results } = await utils.processScriptsAsync(scripts, mockPatternsWithGroupFallback, mockDependencies);

    expect(results['Potential Secrets'].has('secret-with-whitespace')).toBe(true);

    expect(results['Potential Secrets'].has(' secret-with-whitespace ')).toBe(false);
  });

  test('should group multiple occurrences of the same finding under a single entry', async () => {
    const scripts = [
      { source: 'file1.js', code: 'const secret = \'key="unique-secret"\' ' },
      { source: 'file2.js', code: 'let anotherSecret = \'key="unique-secret"\' ' }
    ];

    const { results } = await utils.processScriptsAsync(scripts, mockPatterns, mockDependencies);

    const secretsMap = results['Potential Secrets'];

    expect(secretsMap.size).toBe(1);

    const occurrences = secretsMap.get('unique-secret');
    expect(occurrences).toBeDefined();
    expect(occurrences.length).toBe(2);

    expect(occurrences[0].source).toBe('file1.js');
    expect(occurrences[1].source).toBe('file2.js');
  });

  test('should gracefully skip any rules where the regex is null or undefined', async () => {
    const mockPatternsWithInvalidRule = {
      'MixedRules': [
        {
          regex: /find-this/g,
          group: 0,
        },
        {
          regex: null,
          group: 0,
        },
        {
          regex: /find-this-too/g,
          group: 0
        }
      ]
    };

    const scripts = [
      { source: 'test.js', code: 'This code contains find-this and also find-this-too' }
    ];

    const { results } = await utils.processScriptsAsync(scripts, mockPatternsWithInvalidRule, mockDependencies);

    expect(results['MixedRules']).toBeDefined();

    expect(results['MixedRules'].size).toBe(2);
    expect(results['MixedRules'].has('find-this')).toBe(true);
    expect(results['MixedRules'].has('find-this-too')).toBe(true);
  });
});

describe('showContextModal', () => {
  test('manages the modal inside the shadow root and leaves a page-owned #context-modal alone', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadowRoot = host.attachShadow({ mode: 'open' });

    const pageModal = document.createElement('div');
    pageModal.id = 'context-modal';
    pageModal.textContent = 'page-owned';
    document.body.appendChild(pageModal);

    utils.showContextModal(shadowRoot, 'first snippet');

    expect(document.getElementById('context-modal')).toBe(pageModal);
    expect(pageModal.isConnected).toBe(true);
    const firstShadowModal = shadowRoot.getElementById('context-modal');
    expect(firstShadowModal).not.toBeNull();
    expect(firstShadowModal.textContent).toContain('first snippet');

    utils.showContextModal(shadowRoot, 'second snippet');

    expect(document.getElementById('context-modal')).toBe(pageModal);
    expect(shadowRoot.querySelectorAll('#context-modal')).toHaveLength(1);
    expect(shadowRoot.getElementById('context-modal').textContent).toContain('second snippet');
  });
});

describe('decodeText escape rules', () => {
  test('leaves bare u00XX sequences alone (menu0041 is not an escape)', () => {
    expect(utils.decodeText('menu0041')).toBe('menu0041');
  });

  test('leaves an escaped backslash alone (\\\\x41 stays)', () => {
    expect(utils.decodeText('\\\\x41')).toBe('\\\\x41');
  });

  test('decodes escaped quotes and leaves escapes for backslash or control char alone', () => {
    expect(utils.decodeText('\\x22')).toBe('"');
    expect(utils.decodeText('\\x27')).toBe("'");
    expect(utils.decodeText('\\x5c')).toBe('\\x5c');
    expect(utils.decodeText('\\x0a')).toBe('\\x0a');
  });

  test('decodes \\x2f, \\u{2f} and \\/', () => {
    expect(utils.decodeText('\\x2fadmin')).toBe('/admin');
    expect(utils.decodeText('\\u{2f}admin')).toBe('/admin');
    expect(utils.decodeText('https:\\/\\/api.example.com')).toBe('https://api.example.com');
  });
});

describe('processScriptsAsync on escaped source', () => {
  const realDeps = () => ({
    shannonEntropy: realShannonEntropy,
    getLineAndColumn: realGetLineAndColumn,
    getDomainInfo: () => ({ currentHostname: 'app.example.com', baseDomain: 'example.com' }),
  });

  test('reports an endpoint at its original line and column after an earlier escape adds a line', async () => {
    const code = 'const x = "%0A";\nconst y = fetch("\\x2fadmin");';
    const patterns = { Endpoints: { regex: /(["'`])(\/(?!\/)[a-z0-9_?&=\/\-#.]*)\1/g, group: 2 } };
    const scripts = [{ source: 's.js', code }];

    const { results, contentMap } = await utils.processScriptsAsync(scripts, patterns, realDeps());

    const occurrence = results.Endpoints.get('/admin')[0];
    expect(occurrence).toMatchObject({
      index: code.indexOf('"\\x2f'),
      line: 2,
      column: 17,
      secretLength: 9,
    });
    expect(contentMap['s.js']).toBe(code);
  });

  test('reports the original length of a finding whose last character is an escape', async () => {
    const code = 'key="ab\\x41";';
    const patterns = { 'Potential Secrets': [{ regex: /key="([^"]+)"/g, group: 1, ruleEntropy: 0 }] };

    const { results } = await utils.processScriptsAsync([{ source: 's.js', code }], patterns, realDeps());

    const occurrence = results['Potential Secrets'].get('abA')[0];
    expect(occurrence.index).toBe(0);
    expect(occurrence.secretLength).toBe(6);
    expect(code.slice(occurrence.index + 5, occurrence.index + 5 + occurrence.secretLength)).toBe('ab\\x41');
  });

  test('finds a subdomain inside an escaped URL', async () => {
    const code = 'fetch("https:\\/\\/api.example.com\\/v1")';
    const patterns = { Subdomains: { regex: /([a-z0-9-]*\.example\.com)/g, group: 1 } };

    const { results } = await utils.processScriptsAsync([{ source: 's.js', code }], patterns, realDeps());

    expect(results.Subdomains.get('api.example.com')[0]).toMatchObject({
      index: code.indexOf('api.example.com'),
      secretLength: 15,
    });
  });

  test('finds the escaped URL host and endpoint with the real pattern set', async () => {
    const realPatterns = getPatterns([]);
    const deps = { ...realDeps(), getDomainInfo: () => ({ currentHostname: 'example.com', baseDomain: 'example.com' }) };

    const urlCode = 'fetch("https:\\/\\/api.example.com\\/v1")';
    const urlResults = (await utils.processScriptsAsync([{ source: 's.js', code: urlCode }], realPatterns, deps)).results;
    const subdomain = urlResults.Subdomains.get('api.example.com')[0];
    const hostStart = urlCode.indexOf('api.example.com');
    expect(subdomain.secretLength).toBe(15);
    expect(urlCode.slice(hostStart, hostStart + subdomain.secretLength)).toBe('api.example.com');

    const pathCode = 'fetch("\\x2fadmin")';
    const pathResults = (await utils.processScriptsAsync([{ source: 's.js', code: pathCode }], realPatterns, deps)).results;
    const endpoint = pathResults.Endpoints.get('/admin')[0];
    expect(pathCode.slice(endpoint.index + 1, endpoint.index + 1 + endpoint.secretLength)).toBe('\\x2fadmin');
  });

  test('finds a subdomain whose dot is an escape, with the original length', async () => {
    const code = 'fetch("https:\\/\\/api\\x2eexample.com\\/v1")';
    const patterns = { Subdomains: { regex: /([a-z0-9-]*\.example\.com)/g, group: 1 } };

    const { results } = await utils.processScriptsAsync([{ source: 's.js', code }], patterns, realDeps());

    expect(results.Subdomains.get('api.example.com')[0]).toMatchObject({
      index: code.indexOf('api'),
      secretLength: 18,
    });
  });
});

describe('processScriptsAsync on .NET-style escaped JSON', () => {
  test('finds the endpoint and the secret inside escaped quotes at original positions', async () => {
    // Assembled from parts so the repository contains no literal key.
    const KEY = 'AKIA' + 'IOSFODNN7EXAMPLE';
    const code = `var cfg = "{\\x22url\\x22:\\x22/api/users\\x22,\\x22key\\x22:\\x22${KEY}\\x22}";`;
    const deps = {
      shannonEntropy: realShannonEntropy,
      getLineAndColumn: realGetLineAndColumn,
      getDomainInfo: () => ({ currentHostname: 'example.com', baseDomain: 'example.com' }),
    };
    const patterns = {
      Endpoints: { regex: /(["'`])(\/(?!\/)[a-z0-9_?&=\/\-#.]*)\1/g, group: 2 },
      'Potential Secrets': [{ regex: /\b((?:AKIA)[A-Z2-7]{16})\b/g, group: 1, ruleEntropy: 0 }],
    };

    const { results } = await utils.processScriptsAsync([{ source: 's.js', code }], patterns, deps);

    const endpoint = results.Endpoints.get('/api/users')[0];
    expect(endpoint.index).toBe(code.indexOf('\\x22/api'));
    expect(endpoint.secretLength).toBe('/api/users'.length);
    expect(code.slice(endpoint.index, endpoint.index + 4 + 1)).toBe('\\x22/');

    const secret = results['Potential Secrets'].get(KEY)[0];
    expect(secret.index).toBe(code.indexOf(KEY));
    expect(secret.secretLength).toBe(KEY.length);
    expect(code.slice(code.indexOf(KEY), code.indexOf(KEY) + KEY.length)).toBe(KEY);
    expect(secret.line).toBe(1);
    expect(secret.column).toBe(code.indexOf(KEY) + 1);
  });
});
