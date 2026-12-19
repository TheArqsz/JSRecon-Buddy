import { jest, describe, beforeEach, test, expect } from '@jest/globals';
import { extractNextJsData, parseManifestWithString, parseManifestChunks, parseManifestRewrites } from '../../src/utils/nextjsUtils.js';

global.console = {
  ...console,
  warn: jest.fn(),
};

describe('nextjsUtils.js', () => {

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('extractNextJsData', () => {
    const pageUrl = 'https://example.com/path/page';

    test('should extract buildId and construct manifest URL correctly', () => {
      const htmlContent = `
        <html>
          <head></head>
          <body>
            <script id="__NEXT_DATA__" type="application/json">
              { "buildId": "test-build-id-123" }
            </script>
          </body>
        </html>
      `;
      const result = extractNextJsData(htmlContent, pageUrl);
      expect(result).toEqual({
        buildId: 'test-build-id-123',
        manifestUrl: 'https://example.com/_next/static/test-build-id-123/_buildManifest.js',
      });
    });

    test('should prioritize assetPrefix for the manifest URL', () => {
      const htmlContent = `
        <script id="__NEXT_DATA__" type="application/json">
          { "buildId": "test-build-id-456", "assetPrefix": "https://cdn.example.com" }
        </script>
      `;
      const result = extractNextJsData(htmlContent, pageUrl);
      expect(result).toEqual({
        buildId: 'test-build-id-456',
        manifestUrl: 'https://cdn.example.com/_next/static/test-build-id-456/_buildManifest.js',
      });
    });

    test('should handle assetPrefix with a trailing slash', () => {
      const htmlContent = `
          <script id="__NEXT_DATA__" type="application/json">
            { "buildId": "test-build-id-789", "assetPrefix": "https://cdn.example.com/" }
          </script>
        `;
      const result = extractNextJsData(htmlContent, pageUrl);
      expect(result).toEqual({
        buildId: 'test-build-id-789',
        manifestUrl: 'https://cdn.example.com/_next/static/test-build-id-789/_buildManifest.js',
      });
    });

    test('should return null if __NEXT_DATA__ script is not found', () => {
      const htmlContent = '<html><body><p>No data</p></body></html>';
      const result = extractNextJsData(htmlContent, pageUrl);
      expect(result).toEqual({ manifestUrl: null, buildId: null });
    });

    test('should return null and warn if JSON is invalid', () => {
      const htmlContent = '<script id="__NEXT_DATA__" type="application/json">{ "buildId": "invalid-json", }</script>';
      const result = extractNextJsData(htmlContent, pageUrl);
      expect(result).toEqual({ manifestUrl: null, buildId: null });
      expect(console.warn).toHaveBeenCalledWith('[JS Recon Buddy] Could not parse __NEXT_DATA__ JSON:', expect.any(Error));
    });

    test('should return null and warn if buildId is missing', () => {
      const htmlContent = '<script id="__NEXT_DATA__" type="application/json">{ "props": {} }</script>';
      const result = extractNextJsData(htmlContent, pageUrl);
      expect(result).toEqual({ manifestUrl: null, buildId: null });
      expect(console.warn).toHaveBeenCalledWith('[JS Recon Buddy] Found __NEXT_DATA__ but it is missing a valid buildId.');
    });

    test('should return null and warn if buildId is not a string', () => {
      const htmlContent = '<script id="__NEXT_DATA__" type="application/json">{ "buildId": 12345 }</script>';
      const result = extractNextJsData(htmlContent, pageUrl);
      expect(result).toEqual({ manifestUrl: null, buildId: null });
      expect(console.warn).toHaveBeenCalledWith('[JS Recon Buddy] Found __NEXT_DATA__ but it is missing a valid buildId.');
    });
  });

  describe('parseManifestWithString', () => {
    test('should extract and filter routes from a valid manifest string', () => {
      const manifestCode = `
        self.__BUILD_MANIFEST = {
          "/": ["static/chunks/pages/index.js"],
          "/404": ["static/chunks/pages/404.js"],
          "/about": ["static/chunks/pages/about.js"],
          "/products/[...slug]": ["static/chunks/pages/products/[...slug].js"],
          "/_app": ["static/chunks/pages/_app.js"],
          "/api/hello": ["static/chunks/pages/api/hello.js"],
          "sortedPages": ["/","/about","/api/hello"]
        };
      `;
      const result = parseManifestWithString(manifestCode);
      expect(result).toEqual(['/', '/404', '/about', '/api/hello']);
    });

    test('should return an empty array if no routes are found', () => {
      const manifestCode = 'self.__BUILD_MANIFEST = { "sortedPages": [] };';
      const result = parseManifestWithString(manifestCode);
      expect(result).toEqual([]);
    });

    test('should return an empty array for an empty input string', () => {
      const result = parseManifestWithString('');
      expect(result).toEqual([]);
    });

    test('should return an empty array and warn on regex error', () => {
      const originalMatchAll = String.prototype.matchAll;
      String.prototype.matchAll = jest.fn().mockImplementation(() => {
        throw new Error('Regex engine failed');
      });

      const result = parseManifestWithString('"key": "value"');

      expect(result).toEqual([]);
      expect(console.warn).toHaveBeenCalledWith('[JS Recon Buddy] Could not parse manifest with regex:', expect.any(Error));

      String.prototype.matchAll = originalMatchAll;
    });
  });

  describe('extractNextJsData assetPrefix resolution', () => {
    const pageUrl = 'https://example.com/path/page';
    const run = (assetPrefix) => extractNextJsData(
      `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ buildId: 'b1', assetPrefix })}</script>`,
      pageUrl
    ).manifestUrl;

    test('keeps an absolute assetPrefix', () => {
      expect(run('https://cdn.example.com/prefix/')).toBe('https://cdn.example.com/prefix/_next/static/b1/_buildManifest.js');
    });

    test('resolves a protocol-relative assetPrefix against the page URL', () => {
      expect(run('//cdn.example.com/rc-36fc7167')).toBe('https://cdn.example.com/rc-36fc7167/_next/static/b1/_buildManifest.js');
    });

    test('resolves a path-relative assetPrefix against the page URL', () => {
      expect(run('./assets')).toBe('https://example.com/path/assets/_next/static/b1/_buildManifest.js');
    });

    test('uses the page origin when assetPrefix is empty or missing', () => {
      expect(run('')).toBe('https://example.com/_next/static/b1/_buildManifest.js');
      expect(run(undefined)).toBe('https://example.com/_next/static/b1/_buildManifest.js');
    });
  });

  describe('parseManifestChunks', () => {
    const manifestUrl = 'https://example.com/_next/static/b1/_buildManifest.js';
    const iifeManifest = `self.__BUILD_MANIFEST=function(s,c,e){return{__rewrites:{afterFiles:[],beforeFiles:[],fallback:[]},"/":[s,c,e,"static/chunks/pages/index-69c3.js"],"/about":["static/chunks/pages/about.js","static/css/app.css"],sortedPages:["/"]}}("static/chunks/framework-abc.js",'static/chunks/shared-1.js',"static/chunks/framework-abc.js")`;

    test('collects chunk literals from an IIFE-shaped manifest in order and ignores CSS', () => {
      const { urls, skipped } = parseManifestChunks(iifeManifest, manifestUrl, 50);
      expect(urls).toEqual([
        'https://example.com/_next/static/chunks/pages/index-69c3.js',
        'https://example.com/_next/static/chunks/pages/about.js',
        'https://example.com/_next/static/chunks/framework-abc.js',
        'https://example.com/_next/static/chunks/shared-1.js',
      ]);
      expect(skipped).toBe(0);
    });

    test('parses the pretty-printed JSON shape', () => {
      const manifestCode = 'self.__BUILD_MANIFEST = {\n  "/": [\n    "static/chunks/3tiqbuinc098l.js"\n  ],\n  "sortedPages": ["/"]\n};';
      expect(parseManifestChunks(manifestCode, manifestUrl, 50).urls).toEqual([
        'https://example.com/_next/static/chunks/3tiqbuinc098l.js',
      ]);
    });

    test('derives the chunk base from a CDN prefix in the manifest URL', () => {
      const cdnManifestUrl = 'https://cdn.example.net/prefix/_next/static/b1/_buildManifest.js';
      const { urls } = parseManifestChunks('"static/chunks/a.js"', cdnManifestUrl, 50);
      expect(urls).toEqual(['https://cdn.example.net/prefix/_next/static/chunks/a.js']);
    });

    test('rejects values that are not static relative .js paths', () => {
      const manifestCode = [
        '"/static/chunks/abs.js"',
        '"//evil.example/static/x.js"',
        '"../static/chunks/up.js"',
        '"static/../../secret.js"',
        '"https://evil.example/static/x.js"',
        '"static/chunks/style.css"',
        '"chunks/no-static-prefix.js"',
        '"static/chunks/colon:name.js"',
        '"static/chunks/ok.js"',
      ].join(',');
      expect(parseManifestChunks(manifestCode, manifestUrl, 50).urls).toEqual([
        'https://example.com/_next/static/chunks/ok.js',
      ]);
    });

    test('keeps catch-all route chunk names', () => {
      const manifestCode = '"static/chunks/pages/[...slug]-abc123.js","static/chunks/pages/[[...path]]-def456.js"';
      expect(parseManifestChunks(manifestCode, manifestUrl, 50).urls).toEqual([
        'https://example.com/_next/static/chunks/pages/[...slug]-abc123.js',
        'https://example.com/_next/static/chunks/pages/[[...path]]-def456.js',
      ]);
    });

    test('skips the build and ssg manifests themselves', () => {
      const manifestCode = '"static/chunks/_buildManifest.js","static/chunks/_ssgManifest.js","static/chunks/real.js"';
      expect(parseManifestChunks(manifestCode, manifestUrl, 50).urls).toEqual([
        'https://example.com/_next/static/chunks/real.js',
      ]);
    });

    test('dedupes repeated chunks', () => {
      const manifestCode = '"static/chunks/a.js","static/chunks/a.js","static/chunks/b.js"';
      expect(parseManifestChunks(manifestCode, manifestUrl, 50).urls).toEqual([
        'https://example.com/_next/static/chunks/a.js',
        'https://example.com/_next/static/chunks/b.js',
      ]);
    });

    test('caps the result and reports how many chunks were skipped', () => {
      const manifestCode = ['a', 'b', 'c', 'd', 'e'].map((n) => `"static/chunks/${n}.js"`).join(',');
      const { urls, skipped } = parseManifestChunks(manifestCode, manifestUrl, 3);
      expect(urls).toHaveLength(3);
      expect(urls[2]).toBe('https://example.com/_next/static/chunks/c.js');
      expect(skipped).toBe(2);
    });

    test('returns nothing for a manifest without chunks', () => {
      expect(parseManifestChunks('self.__BUILD_MANIFEST = {};', manifestUrl, 50)).toEqual({ urls: [], skipped: 0 });
    });
  });

  describe('parseManifestRewrites', () => {
    test('collects literal source and destination pairs', () => {
      const manifestCode = 'afterFiles:[{has:f,source:"/healthcheck",destination:"/api/healthcheck"},{source:"/x/_next/:path+",destination:"/_next/:path+"}]';
      expect(parseManifestRewrites(manifestCode)).toEqual([
        '/healthcheck',
        '/api/healthcheck',
        '/x/_next/:path+',
        '/_next/:path+',
      ]);
    });

    test('ignores variables', () => {
      expect(parseManifestRewrites('{has:f,source:z,destination:f}')).toEqual([]);
    });

    test('accepts the quoted-key form', () => {
      expect(parseManifestRewrites('{"source": "/old", "destination": "/new"}')).toEqual(['/old', '/new']);
    });

    test('ignores values that are neither paths nor http(s) URLs', () => {
      const manifestCode = '{source:"signup",destination:"javascript:alert(1)"},{source:"/a",destination:"mailto:x@example.com"}';
      expect(parseManifestRewrites(manifestCode)).toEqual(['/a']);
    });

    test('keeps absolute http(s) destinations and dedupes', () => {
      const manifestCode = '{source:"/a",destination:"https://api.example.com/a"},{source:"/a",destination:"https://api.example.com/a"}';
      expect(parseManifestRewrites(manifestCode)).toEqual(['/a', 'https://api.example.com/a']);
    });

    test('does not match keys that only contain source or destination', () => {
      expect(parseManifestRewrites('{resource:"/nope",redestination:"/nope"}')).toEqual([]);
    });
  });
});
