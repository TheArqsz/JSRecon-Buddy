import { matchAllWithTimeout } from './coreUtils.js';

const CHUNK_LITERAL = /(["'])(static\/[^"'\\\s]+\.js)\1/g;
const REWRITE_LITERAL = /(?<![\w$])["']?(?:source|destination)["']?\s*:\s*(["'])((?:\/|https?:\/\/)[^"'\\\s]*)\1/g;

/**
 * Parses the page's HTML to find the __NEXT_DATA__ script tag and extracts
 * information needed to find the build manifest.
 *
 * @param {string} htmlContent The full HTML of the page.
 * @param {string} pageUrl The URL of the page being scanned.
 * @returns {{manifestUrl: string|null, buildId: string|null}} An object containing the URL
 * to the build manifest and the buildId, or null values if not found.
 */
export function extractNextJsData(htmlContent, pageUrl) {
  const nextDataRegex = /<script id="__NEXT_DATA__" type="application\/json">(.+?)<\/script>/s;
  const match = htmlContent.match(nextDataRegex);

  if (!match || !match[1]) {
    return { manifestUrl: null, buildId: null };
  }

  try {
    const nextData = JSON.parse(match[1]);
    const buildId = nextData.buildId;

    if (!buildId || typeof buildId !== 'string') {
      console.warn('[JS Recon Buddy] Found __NEXT_DATA__ but it is missing a valid buildId.');
      return { manifestUrl: null, buildId: null };
    }

    const baseUrl = new URL(nextData.assetPrefix || '/', pageUrl).href.replace(/\/$/, '');
    const manifestUrl = `${baseUrl}/_next/static/${buildId}/_buildManifest.js`;

    return { manifestUrl, buildId };
  } catch (error) {
    console.warn('[JS Recon Buddy] Could not parse __NEXT_DATA__ JSON:', error);
    return { manifestUrl: null, buildId: null };
  }
}

/**
 * Parses the JavaScript code of a _buildManifest.js file using a regular expression.
 *
 * @param {string} manifestCode The raw JavaScript code from the manifest file.
 * @returns {string[]} An array of discovered endpoint routes.
 */
export function parseManifestWithString(manifestCode) {
  try {
    const routeRegex = /"(\/[^"]*)"\s*:/g;
    const allMatches = [...manifestCode.matchAll(routeRegex)];
    const routes = allMatches.map(match => match[1]);

    if (!routes || routes.length === 0) {
      return [];
    }

    const filteredRoutes = routes.filter(route =>
      !route.startsWith('/_') && !route.includes('[...') && !route.includes('[[...')
    );

    return filteredRoutes;
  } catch (error) {
    console.warn('[JS Recon Buddy] Could not parse manifest with regex:', error);
    return [];
  }
}

/**
 * Lists the script chunks a Next.js build manifest references.
 * Only string literals of the form static/...js are used. Chunks resolve against the
 * _next/ base of the manifest URL and must stay on the manifest's origin.
 *
 * @param {string} manifestCode The raw JavaScript code from the manifest file.
 * @param {string} manifestUrl The URL the manifest was fetched from.
 * @param {number} max The maximum number of chunk URLs to return.
 * @returns {{urls: string[], skipped: number}} Absolute chunk URLs in order of appearance, and how many were left out.
 */
export function parseManifestChunks(manifestCode, manifestUrl, max) {
  const manifestHref = new URL(manifestUrl).href;
  const nextIndex = manifestHref.indexOf('/_next/');
  if (nextIndex < 0) {
    return { urls: [], skipped: 0 };
  }
  const base = manifestHref.slice(0, nextIndex + '/_next/'.length);
  const origin = new URL(manifestHref).origin;

  const chunks = new Set();
  for (const match of matchAllWithTimeout(CHUNK_LITERAL, manifestCode)) {
    const path = match[2];
    if (path.split('/').some((segment) => segment === '..' || segment === '.') || path.includes(':') || /(^|\/)_(build|ssg)Manifest\.js$/.test(path)) {
      continue;
    }
    const url = new URL(path, base).href;
    if (new URL(url).origin === origin) {
      chunks.add(url);
    }
  }

  const all = [...chunks];
  const urls = all.slice(0, max);
  return { urls, skipped: all.length - urls.length };
}

/**
 * Lists the literal rewrite sources and destinations in a Next.js build manifest.
 * Variables are ignored; only values that start with / or http(s):// are kept.
 *
 * @param {string} manifestCode The raw JavaScript code from the manifest file.
 * @returns {string[]} Unique rewrite paths and URLs.
 */
export function parseManifestRewrites(manifestCode) {
  const values = matchAllWithTimeout(REWRITE_LITERAL, manifestCode).map((match) => match[2]);
  return [...new Set(values)];
}
