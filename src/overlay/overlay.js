(
  /**
   * @fileoverview Main content script for JS Recon Buddy.
   * This script is injected on-demand into the active page to perform a comprehensive
   * analysis. It creates a UI overlay, gathers all page content, applies various
   * regex-based patterns, and renders the findings in the overlay.
   */
  async function () {
    "use strict";
    const { reconstructSource } = await import(
      chrome.runtime.getURL("src/utils/sourceMapParser.js")
    );
    const { getPatterns } = await import(
      chrome.runtime.getURL("src/utils/patterns.js")
    );
    const { shannonEntropy, getLineAndColumn, getDOMAsText } = await import(
      chrome.runtime.getURL("src/utils/coreUtils.js")
    );
    const { extractNextJsData, parseManifestWithString, parseManifestChunks, parseManifestRewrites } = await import(chrome.runtime.getURL("src/utils/nextjsUtils.js"));
    const { NEXTJS_MAX_CHUNKS } = await import(chrome.runtime.getURL("src/utils/constants.js"));
    const {
      copyTextToClipboard,
      getCacheKey,
      getCachedResults,
      setCachedResults,
      updateOverlayHeader,
      gatherScripts,
      isLocalSource,
      processScriptsAsync,
      getDomainInfo,
      generateFileTreeHTML,
      generateReconFilename,
      showContextModal,
      closeModal,
      getHttpMethodBadgeStyle
    } = await import(
      chrome.runtime.getURL("src/utils/overlayUtils.js")
    );
    const {
      createElement,
      createText,
      createSpan,
      createSecureLink,
      sanitizeUrl,
      generateStorageKey
    } = await import(chrome.runtime.getURL("src/utils/domUtils.js"));
    const OVERLAY_ID = "bug-bounty-scanner-overlay";
    const CACHE_KEY_PREFIX = "scan_cache_";
    const CACHE_DURATION_MS = 2 * 60 * 60 * 1000;
    const MAX_CACHE_SIZE_BYTES = 30 * 1024 * 1024;

    let shadowRoot = null;
    let mainAbortController = new AbortController();

    const DEFAULT_PARAMETERS = [
      "redirect",
      "url",
      "ret",
      "next",
      "goto",
      "target",
      "dest",
      "r",
      "debug",
      "test",
      "admin",
      "edit",
      "enable",
      "id",
      "user",
      "account",
      "profile",
      "key",
      "token",
      "api_key",
      "secret",
      "password",
      "email",
      "callback",
      "return",
      "returnTo",
      "return_to",
      "redirect",
      "redirect_to",
      "redirectTo",
      "continue",
    ];

    /**
     * Main entry point to start or toggle the scanner overlay.
     * Manages the overlay's existence and decides whether to perform a fresh scan
     * or display cached results.
     * @param {boolean} [forceRescan=false] - If true, bypasses the cache and runs a new scan.
     * @returns {Promise<void>}
     */
    async function runScanner(forceRescan = false) {
      mainAbortController.abort();
      mainAbortController = new AbortController();

      const existingOverlay = document.getElementById(OVERLAY_ID);

      if (existingOverlay) {
        existingOverlay.remove();
        if (!forceRescan) {
          return;
        }
      }

      createOverlay(forceRescan);
    }

    /**
     * Orchestrates the core scanning process. It first gathers all page
     * content to determine the total number of items to scan, then displays a
     * progress bar and processes the content, updating the UI in real-time.
     * @returns {Promise<void>}
     */
    async function performScan() {
      updateOverlayContent(
        '<h2><span class="spinner"></span> Gathering scripts and website content...</h2>'
      );

      const mainHTML = getDOMAsText();
      const { scripts: allScripts, externalScriptUrls, privateFrameUrls, otherFrameUrls } = await gatherScripts(mainHTML);

      const { manifestUrl: nextManifestUrl } = extractNextJsData(mainHTML, window.location.href);
      let nextManifest = null;
      let nextChunkUrls = [];
      if (nextManifestUrl) {
        updateOverlayContent(
          '<h2><span class="spinner"></span> Fetching Next.js manifest and chunks...</h2>'
        );
        try {
          const manifestResponse = await chrome.runtime.sendMessage({
            type: 'FETCH_NEXTJS_MANIFEST',
            url: nextManifestUrl
          });
          if (manifestResponse && manifestResponse.status === 'success' && manifestResponse.data.length > 0) {
            nextManifest = manifestResponse.data;
            const { urls } = parseManifestChunks(nextManifest, nextManifestUrl, Infinity);
            const knownUrls = new Set([...externalScriptUrls, ...allScripts.map((script) => script.source)].map((url) => {
              try {
                return new URL(url).href;
              } catch {
                return url;
              }
            }));
            const newUrls = urls.filter((url) => !knownUrls.has(url));
            const fetchUrls = newUrls.slice(0, NEXTJS_MAX_CHUNKS);
            if (newUrls.length > fetchUrls.length) {
              console.warn(`[JS Recon Buddy] Next.js manifest lists more than ${NEXTJS_MAX_CHUNKS} new chunks; skipped ${newUrls.length - fetchUrls.length}.`);
            }
            if (fetchUrls.length > 0) {
              const chunks = await chrome.runtime.sendMessage({ type: 'FETCH_SCRIPTS', urls: fetchUrls });
              allScripts.push(...(chunks ?? []).filter(Boolean));
              nextChunkUrls = fetchUrls;
            }
          }
        } catch (e) {
          console.warn('[JS Recon Buddy] Error fetching Next.js chunks:', e);
        }
      }

      const progressBarHTML = `
        <div class="progress-container">
            <h2>Analyzing ${allScripts.length} sources...</h2>
            <div class="progress-bar-outline">
                <div id="progress-bar-inner" class="progress-bar-inner"></div>
            </div>
            <span id="progress-text" class="progress-text">0 / ${allScripts.length}</span>
        </div>
    `;
      updateOverlayContent(progressBarHTML);

      const progressBarInner = shadowRoot.getElementById('progress-bar-inner');
      const progressText = shadowRoot.getElementById('progress-text');

      /**
       * @callback ProgressCallback
       * @description A callback function to report the progress of an operation.
       * @param {number} completed - The number of items that have been processed.
       * @param {number} total - The total number of items to process.
       * @returns {void}
       */
      const onProgressCallback = (completed, total) => {
        const percentage = total > 0 ? (completed / total) * 100 : 0;
        if (progressBarInner) {
          progressBarInner.style.width = `${percentage}%`;
        }
        if (progressText) {
          progressText.textContent = `${completed} / ${total}`;
        }
      };

      setTimeout(async () => {
        const { parameters, isNPMDependencyScanEnabled } = await chrome.storage.sync.get({
          parameters: DEFAULT_PARAMETERS,
          isNPMDependencyScanEnabled: false
        });

        const PATTERNS = getPatterns(parameters);

        const { isSourceMapGuessingEnabled } = await chrome.storage.sync.get({
          isSourceMapGuessingEnabled: false
        });

        const { results, contentMap } = await processScriptsAsync(
          allScripts,
          PATTERNS,
          { shannonEntropy, getLineAndColumn, getDomainInfo },
          onProgressCallback
        );

        if (isSourceMapGuessingEnabled) {
          progressText.textContent = `Guessing source maps...`;

          const seenUrls = new Set();
          const candidates = [];

          Object.keys(contentMap).forEach(key => {
            if (key.startsWith('http') && key.endsWith('.js')) {
              try {
                const url = new URL(key);
                url.hash = '';
                url.protocol = url.protocol.toLowerCase();
                const normalizedJs = url.href;
                const mapUrl = normalizedJs + '.map';

                if (!seenUrls.has(normalizedJs)) {
                  seenUrls.add(normalizedJs);
                  candidates.push(mapUrl);
                }
              } catch (e) {
                if (!seenUrls.has(key)) {
                  seenUrls.add(key);
                  candidates.push(key + '.map');
                }
              }
            }
          });

          const existingMaps = results['Source Maps'] ? Array.from(results['Source Maps'].keys()) : [];
          const existingNormalized = new Set(existingMaps.map(url => {
            try {
              const u = new URL(url);
              u.hash = '';
              return u.href;
            } catch {
              return url;
            }
          }));
          const uniqueCandidates = candidates.filter(url => {
            try {
              const u = new URL(url);
              u.hash = '';
              return !existingNormalized.has(u.href);
            } catch {
              return !existingNormalized.has(url);
            }
          });

          if (uniqueCandidates.length > 0) {
            const foundMaps = await chrome.runtime.sendMessage({
              type: 'PROBE_SOURCE_MAPS',
              urls: uniqueCandidates
            });

            if (foundMaps && foundMaps.length > 0) {
              if (!results['Source Maps']) {
                results['Source Maps'] = new Map();
              }

              foundMaps.forEach(mapUrl => {
                const syntheticOccurrence = {
                  source: 'Heuristic (Guessed)',
                  ruleId: 'guessed-source-map',
                  index: 0,
                  secretLength: 0,
                  line: 0,
                  column: 0
                };

                const normalized = (() => {
                  try {
                    const u = new URL(mapUrl);
                    u.hash = '';
                    return u.href;
                  } catch {
                    return mapUrl;
                  }
                })();

                let alreadyExists = false;
                for (const existing of results['Source Maps'].keys()) {
                  try {
                    const u = new URL(existing);
                    u.hash = '';
                    if (u.href === normalized) {
                      alreadyExists = true;
                      break;
                    }
                  } catch {
                    if (existing === mapUrl) {
                      alreadyExists = true;
                      break;
                    }
                  }
                }

                if (!alreadyExists) {
                  results['Source Maps'].set(mapUrl, [syntheticOccurrence]);
                }
              });
            }
          }
        }

        // Special handling for Next.js applications
        if (nextManifest) {
          try {
            contentMap[nextManifestUrl] = nextManifest;
            const nextJsRoutes = await parseManifestWithString(nextManifest);
            const nextJsRewrites = parseManifestRewrites(nextManifest);
            const endpointPaths = [...nextJsRoutes, ...nextJsRewrites];

            if (endpointPaths.length > 0) {
              if (!results['Endpoints']) {
                results['Endpoints'] = new Map();
              }
              const endpointMap = results['Endpoints'];
              endpointPaths.forEach(route => {
                const syntheticOccurrences = [{ source: nextManifestUrl, index: 0, line: 1, column: 1 }];
                if (!endpointMap.has(route)) {
                  endpointMap.set(route, syntheticOccurrences);
                }
              });
            }
          } catch (e) {
            console.warn('[JS Recon Buddy] Error parsing Next.js manifest:', e);
          }
        }

        // Special handling for Dependency Confusion checks
        const potentialPackagesMap = results['Potential NPM Packages'];
        if (isNPMDependencyScanEnabled && potentialPackagesMap?.size > 0) {
          progressText.textContent = `Verifying ${potentialPackagesMap.size} NPM packages...`;
          const unverifiedPackages = Array.from(potentialPackagesMap.keys());
          const vulnerablePackageNames = await chrome.runtime.sendMessage({
            type: 'VERIFY_NPM_PACKAGES',
            packages: unverifiedPackages
          });
          if (vulnerablePackageNames && vulnerablePackageNames.length > 0) {
            const vulnerableSet = new Set(vulnerablePackageNames);
            const dependencyMap = new Map();
            for (const [pkg, occurrences] of potentialPackagesMap.entries()) {
              if (vulnerableSet.has(pkg)) {
                dependencyMap.set(pkg, occurrences);
              }
            }
            results['Dependency Confusion'] = dependencyMap;
          }
        }
        delete results['Potential NPM Packages'];

        const blockedUrls = new Set([
          ...(await chrome.runtime.sendMessage({
            type: 'CLASSIFY_URLS',
            urls: [...externalScriptUrls, ...nextChunkUrls, ...(results['Source Maps']?.keys() ?? []), ...(nextManifestUrl ? [nextManifestUrl] : [])]
          }) ?? []),
          ...privateFrameUrls,
        ]);
        if (results['Source Maps']) {
          for (const url of results['Source Maps'].keys()) {
            if (blockedUrls.has(url)) results['Source Maps'].delete(url);
          }
        }
        if (blockedUrls.size > 0) {
          results['Local/Private References'] = new Map([...blockedUrls].map((url) => [url, []]));
        }
        if (otherFrameUrls.length > 0) {
          results['Other Frames'] = new Map(otherFrameUrls.map((url) => [url, []]));
        }

        const key = getCacheKey(CACHE_KEY_PREFIX, window.location.href);
        await setCachedResults(
          key,
          results,
          contentMap,
          MAX_CACHE_SIZE_BYTES,
          CACHE_KEY_PREFIX,
          CACHE_DURATION_MS
        );

        renderResults(results, contentMap);
      }, 100);
    }

    /**
     * Creates and injects the main analysis UI overlay into the page.
     * The overlay is contained within a shadow DOM to avoid style conflicts.
     * @param {boolean} [forceRescan=false] - Determines if the overlay should show cached data.
     * @returns {Promise<void>}
     */
    async function createOverlay(forceRescan = false) {
      const shadowHost = document.createElement("div");
      shadowHost.id = OVERLAY_ID;
      // Fix for some websites that use styles that interfere with the overlay
      // Inline fallback until the shadow stylesheet loads; then its !important :host rules win.
      Object.assign(shadowHost.style, {
        position: 'fixed',
        top: '0',
        left: '0',
        width: '100vw',
        height: '100vh',
        zIndex: '2147483647',
        border: 'none',
        margin: '0',
        padding: '20px',
        fontWeight: '400',
        fontFamily: 'monospace',
        lineHeight: '1.5',
        backgroundColor: 'rgba(0, 0, 0, 0.92)'
      });
      document.body.appendChild(shadowHost);
      shadowRoot = shadowHost.attachShadow({ mode: "closed" });

      const overlayURL = chrome.runtime.getURL("src/overlay/overlay.html");
      const cssURL = chrome.runtime.getURL("src/overlay/overlay.css");

      fetch(overlayURL)
        .then((response) => response.text())
        .then(async (html) => {
          // Attach the markup only once the stylesheet is in, so unstyled
          // controls never flash. The timeout covers a blocked stylesheet.
          const style = document.createElement("style");
          style.textContent = `@import "${cssURL}";`;
          const styleReady = new Promise((resolve) => {
            style.addEventListener("load", resolve, { once: true });
            style.addEventListener("error", resolve, { once: true });
            setTimeout(resolve, 1000);
          });
          shadowRoot.appendChild(style);
          await styleReady;
          if (!shadowHost.isConnected) return;

          const template = document.createElement("template");
          template.innerHTML = html;
          shadowRoot.appendChild(template.content);

          const handleEsc = (event) => {
            if (event.key !== "Escape") return;
            const openModal = shadowRoot.getElementById("context-modal");
            if (openModal) {
              openModal.querySelector(".modal-close")?.click();
              return;
            }
            closeOverlay();
          };
          const closeOverlay = () => {
            mainAbortController.abort();
            shadowHost.remove();
            document.removeEventListener("keydown", handleEsc);
          };

          shadowRoot.querySelector("#close-button").onclick = closeOverlay;
          document.addEventListener("keydown", handleEsc, {
            signal: mainAbortController.signal
          });

          const rescanButton = shadowRoot.querySelector("#rescan-button");
          if (rescanButton) {
            rescanButton.onclick = () => runScanner(true);
          }

          const statusSpan = shadowRoot.querySelector("#scan-status");
          if (!forceRescan) {
            const key = getCacheKey(CACHE_KEY_PREFIX, window.location.href);
            const cachedData = await getCachedResults(key, CACHE_DURATION_MS);
            if (cachedData && cachedData.results) {
              const timestamp = new Date(cachedData.timestamp).toLocaleString();
              updateOverlayHeader(statusSpan, `Cached Scan (${timestamp})`);
              renderResults(cachedData.results, cachedData.contentMap);
              return;
            }
          }

          updateOverlayHeader(statusSpan, "Live Scan", "live");
          await performScan();
        });
    }

    /**
     * A utility function to safely update the main content area of the overlay.
     * @param {string | Node} content - The HTML string (for simple text) or DOM Node to inject.
     */
    function updateOverlayContent(content) {
      const resultsContainer = shadowRoot.querySelector(
        `.scanner-overlay__results`,
      );
      if (resultsContainer) {
        if (typeof content === 'string') {
          resultsContainer.innerHTML = content;
        } else if (content instanceof Node) {
          resultsContainer.replaceChildren(content);
        }
      }
    }

    /**
     * Renders the final, formatted results object into the overlay UI.
     * @param {object} results - The results object containing Maps of findings.
     * @param {object} contentMap - The map of source content, needed for context modals.
     */
    function renderResults(results, contentMap) {
      let expButton = shadowRoot.getElementById("export-button");
      if (expButton) {
        expButton.disabled = false;
      }

      const externalScriptKeys = Object.keys(contentMap).filter(key => !isLocalSource(key));
      if (externalScriptKeys.length > 0) {
        const externalScriptsMap = new Map(externalScriptKeys.map(url => [url, []]));
        results['External Scripts'] = externalScriptsMap;
      }

      const inlineScriptKeys = Object.keys(contentMap).filter(key => key.startsWith('Inline Script'));
      if (inlineScriptKeys.length > 0) {
        const inlineScriptsMap = new Map(inlineScriptKeys.map(key => [key, []]));
        results['Inline Scripts'] = inlineScriptsMap;
      }

      const sectionConfig = [
        {
          key: "Subdomains",
          title: "[+] Subdomains",
          formatter: (safe, occ, raw) => createSecureLink(`https://${raw}`, safe),
          copySelector: ".finding-details > summary",
        },
        {
          key: "Endpoints",
          title: "[/] Endpoints & Paths",
          formatter: (safe, occ, raw) => {
            const methodMatch = raw.match(/^\[([A-Z]+)\]\s+(.+)$/);
            let httpMethod = null;
            let actualPath = raw;

            if (methodMatch) {
              httpMethod = methodMatch[1];
              actualPath = methodMatch[2];
            }

            let url;
            if (actualPath.startsWith("//")) {
              url = `https:${actualPath}`;
            } else if (actualPath.startsWith("http")) {
              url = actualPath;
            } else {
              try {
                url = new URL(actualPath, location.origin).href;
              } catch (e) { }
            }

            const fragment = document.createDocumentFragment();
            if (httpMethod) {
              const { background, color } = getHttpMethodBadgeStyle(httpMethod);
              const badge = createElement('span', '', httpMethod);
              Object.assign(badge.style, {
                display: 'inline-block', background, color,
                padding: '2px 6px', borderRadius: '3px', fontSize: '0.75em',
                fontWeight: 'bold', marginRight: '6px'
              });
              fragment.appendChild(badge);
            }

            const link = createSecureLink(url || '#', actualPath);
            if (link) fragment.appendChild(link);
            else fragment.appendChild(createText(actualPath));

            return fragment;
          },
          copySelector: ".finding-details > summary",
        },
        {
          key: "GraphQL",
          title: "[G] GraphQL Findings",
          formatter: (safe, occ, raw) => {
            if (raw.match(/^https?:\/\/|^\/|\/graphql$/)) {
              let url = raw;
              if (raw.startsWith("//")) {
                url = `https:${raw}`;
              } else if (raw.startsWith("/")) {
                try {
                  url = new URL(raw, location.origin).href;
                } catch (e) { }
              }
              return createSecureLink(url, raw) || createText(raw);
            }

            const preview = safe.length > 80 ? safe.substring(0, 80) + '...' : safe;
            const code = createElement('code', '', preview);
            Object.assign(code.style, {
              color: '#f48fb1',
              wordBreak: 'break-all'
            });
            return code;
          },
          copySelector: ".finding-details > summary",
        },
        {
          key: "Potential DOM XSS Sinks",
          title: "[!] Potential DOM XSS Sinks",
          formatter: (safe, occ, raw) => {
            const span = createSpan(raw);
            span.style.color = '#ff8a80';
            return span;
          },
          copySelector: ".finding-details > div div",
          copyModifier: "deduplicate-and-clean",
        },
        {
          key: "Potential Secrets",
          title: "[!] Potential Secrets",
          formatter: (safe, occ, raw) => {
            const code = createElement('code', '', raw);
            Object.assign(code.style, {
              background: '#333',
              color: '#ffeb3b',
              padding: '4px',
              borderRadius: '4px'
            });
            return code;
          },
          copySelector: ".finding-details > summary code",
        },
        {
          key: "Dependency Confusion",
          title: "[!] Potential Dependency Confusion",
          formatter: (safe, occ, raw) => {
            const fragment = document.createDocumentFragment();
            fragment.appendChild(createText("This private package is not on npmjs.com: "));
            fragment.appendChild(createElement('code', '', raw));
            return fragment;
          },
          copySelector: ".finding-details > summary code",
        },
        {
          key: "Interesting Parameters",
          title: "[?] Interesting Parameters",
          formatter: (safe, occ, raw) => {
            const span = createSpan(raw);
            span.style.color = '#ffd180';
            return span;
          },
          copySelector: ".finding-details > summary",
        },
        {
          key: "JS Libraries",
          title: "[L] JS Libraries",
          formatter: (safe, occ, raw) => createSpan(raw),
          copySelector: ".finding-details > summary",
        },
        {
          key: "Source Maps",
          title: "[M] Source Maps",
          formatter: (safe, occurrences, rawFinding) => {
            const sourceUrl = occurrences[0]?.source;
            let fullUrl = rawFinding;
            try {
              if (sourceUrl && sourceUrl.startsWith("http")) {
                fullUrl = new URL(rawFinding, sourceUrl).href;
              }
            } catch (e) {
              console.warn("Could not create a valid URL for source map:", rawFinding, "from source:", sourceUrl);
            }
            const link = createSecureLink(fullUrl, rawFinding);
            if (link) {
              link.classList.add("source-map-link");
              link.dataset.url = link.href;
              return link;
            }
            return createText(rawFinding);
          },
          copySelector: ".finding-details > summary > a",
        },
        {
          key: "External Scripts",
          title: "[S] External Scripts",
          formatter: (safe, occ, raw) => createText(raw),
          copySelector: "details > ul > li > a",
        },
        {
          key: "Local/Private References",
          title: "[!] Local/Private References",
          copySelector: "details > ul > li",
        },
        {
          key: "Other Frames",
          title: "[?] Other Frames",
          copySelector: "details > ul > li > a",
        },
        {
          key: "Inline Scripts",
          title: "[IS] Inline Scripts",
          formatter: (safe, occ, raw) => createText(raw),
        }
      ];
      const fragment = document.createDocumentFragment();
      sectionConfig.forEach(({ key, title, formatter, copySelector, copyModifier }) => {
        const sectionNode = renderSection(
          results[key],
          title,
          formatter,
          copySelector,
          copyModifier,
          contentMap
        );
        if (sectionNode) {
          fragment.appendChild(sectionNode);
        }
      }
      );

      const totalFindings = Object.values(results).reduce(
        (sum, map) => sum + (map?.size || 0),
        0,
      );

      updateOverlayContent(
        totalFindings > 0 ? fragment : "<h2>No findings. All clear!</h2>",
      );

      attachEventListeners(results, contentMap);
    }

    /**
     * Attaches all necessary event listeners to the interactive elements of the results UI.
     * This includes copy buttons, context viewers, and source map links.
     * @param {object} results - The results object, needed for some listener contexts.
     */
    function attachEventListeners(results, contentMap) {
      const resultsContainer = shadowRoot.querySelector(
        `.scanner-overlay__results`,
      );
      resultsContainer.addEventListener("click", async (event) => {
        const target = event.target;

        if (target.classList.contains("script-link")) {
          event.preventDefault();

          const sourceKey = target.dataset.sourceKey;
          const scriptContent = contentMap[sourceKey];
          if (!scriptContent) {
            console.warn('[JS Recon Buddy] Content not found for:', sourceKey);
            return;
          }

          const storageKey = generateStorageKey('source-viewer-inline');
          const dataToStore = { content: scriptContent, source: sourceKey };
          await chrome.storage.local.set({ [storageKey]: dataToStore });

          chrome.runtime.sendMessage({
            type: 'OPEN_VIEWER_TAB',
            storageKey: storageKey
          });
          return;
        } else if (target.classList.contains("clickable-source")) {
          const source = target.dataset.source;
          const index = parseInt(target.dataset.index, 10);
          const length = parseInt(target.dataset.length, 10);
          const fullCode = contentMap[source];
          if (fullCode) {
            const start = Math.max(0, index - 250);
            const end = Math.min(fullCode.length, index + length + 250);
            const context = `... ${fullCode.substring(start, end).replace(/\n/g, " ")} ...`;
            showContextModal(shadowRoot, context, target);
          }
          return;
        }

        if (target.classList.contains("btn--copy-section")) {
          const section = target.closest("details");
          const selector = target.dataset.copySelector;
          const modifier = target.dataset.copyModifier;

          if (!selector) return;

          const records = Array.from(section.querySelectorAll(selector));

          let itemsToCopy = records.map((r) =>
            selector.endsWith("a")
              ? (r.href || "").trim()
              : (r.textContent || "").trim(),
          );

          if (modifier === "deduplicate-and-clean") {
            const cleanedItems = itemsToCopy.map((item) =>
              item.replace("↳ ", ""),
            );
            itemsToCopy = [...new Set(cleanedItems)];
          }

          const textToCopy = itemsToCopy.join("\n").replaceAll('(click to view)', '');

          copyTextToClipboard(textToCopy).then(() => {
            target.textContent = "Copied!";
            setTimeout(() => {
              target.textContent = "Copy";
            }, 2000);
          }).catch(err => {
            console.warn("[JS Recon Buddy] Could not copy text: ", err);
          });
        }

        if (target.classList.contains('source-map-link')) {
          event.preventDefault();
          const url = target.dataset.url;

          target.textContent = "Reconstructing...";

          (async () => {
            const reconstructedSources = await reconstructSource(url);

            showSourceMapModal(reconstructedSources, url, target);

            target.textContent = url.split('/').pop() || url;
          })();
        }
      });

      attachExportListener(results, contentMap);
      attachCollapseListener();
    }

    /**
     * Attaches event listeners to the "Expand/Collapse" buttons in the overlay.
     */
    function attachCollapseListener() {
      const toggleCatButton = shadowRoot.getElementById("toggle-cat-button");
      const toggleAllButton = shadowRoot.getElementById("toggle-all-button");

      // Each button derives its next state from the DOM at click time, so the
      // two buttons stay correct when they are used in any order.
      toggleCatButton.addEventListener("click", () => {
        const categories = Array.from(
          shadowRoot.querySelectorAll(`.scanner-overlay__results > details`),
        );
        const openNext = !(categories.length > 0 && categories.every((d) => d.open));
        categories.forEach((details) => {
          details.open = openNext;
        });
        toggleCatButton.textContent = openNext ? "Collapse Categories" : "Expand Categories";
      });

      toggleAllButton.addEventListener("click", () => {
        const allDetails = Array.from(
          shadowRoot.querySelectorAll(`.scanner-overlay__results details`),
        );
        const openNext = !(allDetails.length > 0 && allDetails.every((d) => d.open));
        allDetails.forEach((details) => {
          details.open = openNext;
        });
        toggleAllButton.textContent = openNext ? "Collapse All" : "Expand All";
      });
    }

    /**
     * Displays a complex modal with a file browser for viewing reconstructed source map content.
     * @param {Object<string, string>} sources - An object where keys are file paths and values are file contents.
     * @param {string} sourceMapUrl - The URL of the source map for context.
     */
    function showSourceMapModal(sources, sourceMapUrl, opener = null) {
      const existingModal = shadowRoot.getElementById('context-modal');
      if (existingModal) existingModal.remove();

      const filePaths = Object.keys(sources);
      const fileTreeHTML = generateFileTreeHTML(filePaths);

      const copyButtonSVG = `<svg width='12' height='12' viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink'><rect width='24' height='24' stroke='none' fill='#000000' opacity='0'/><g transform="matrix(1.43 0 0 1.43 12 12)" ><path style="stroke: none; stroke-width: 1; stroke-dasharray: none; stroke-linecap: butt; stroke-dashoffset: 0; stroke-linejoin: miter; stroke-miterlimit: 4; fill: rgb(255,255,255); fill-rule: nonzero; opacity: 1;" transform=" translate(-8, -7.5)" d="M 2.5 1 C 1.675781 1 1 1.675781 1 2.5 L 1 10.5 C 1 11.324219 1.675781 12 2.5 12 L 4 12 L 4 12.5 C 4 13.324219 4.675781 14 5.5 14 L 13.5 14 C 14.324219 14 15 13.324219 15 12.5 L 15 4.5 C 15 3.675781 14.324219 3 13.5 3 L 12 3 L 12 2.5 C 12 1.675781 11.324219 1 10.5 1 Z M 2.5 2 L 10.5 2 C 10.78125 2 11 2.21875 11 2.5 L 11 10.5 C 11 10.78125 10.78125 11 10.5 11 L 2.5 11 C 2.21875 11 2 10.78125 2 10.5 L 2 2.5 C 2 2.21875 2.21875 2 2.5 2 Z M 12 4 L 13.5 4 C 13.78125 4 14 4.21875 14 4.5 L 14 12.5 C 14 12.78125 13.78125 13 13.5 13 L 5.5 13 C 5.21875 13 5 12.78125 5 12.5 L 5 12 L 10.5 12 C 11.324219 12 12 11.324219 12 10.5 Z" stroke-linecap="round" /></g></svg>`;

      const modal = createElement("div");
      modal.id = "context-modal";

      const modalContent = createElement("div", "modal-content-source-viewer");
      modalContent.setAttribute("role", "dialog");
      modalContent.setAttribute("aria-modal", "true");
      modalContent.setAttribute("aria-label", "Reconstructed source map sources");
      const closeButton = createElement("button", "modal-close");
      closeButton.type = "button";
      closeButton.setAttribute("aria-label", "Close");
      closeButton.innerHTML = "&times;";
      const description = createElement("p");
      description.appendChild(createText(`Reconstructed ${filePaths.length} sources from `));

      const safeUrl = sanitizeUrl(sourceMapUrl);
      if (safeUrl) {
        const link = createSecureLink(safeUrl, sourceMapUrl.split('/').pop() || "source map");
        if (link) {
          description.appendChild(link);
        } else {
          description.appendChild(createText(sourceMapUrl.split('/').pop() || "source map"));
        }
      } else {
        description.appendChild(createText(sourceMapUrl.split('/').pop() || "source map"));
      }
      description.appendChild(createText(":"));

      const sourceViewer = createElement("div", "source-viewer");

      const fileBrowser = createElement("div", "file-browser");
      fileBrowser.innerHTML = fileTreeHTML;

      const codeViewer = createElement("div", "code-viewer");

      const codeHeader = createElement("div", "code-header");

      const codeFilename = createElement("span");
      codeFilename.id = "code-filename";
      codeFilename.textContent = "Select a file";

      const buttonGroup = createElement("div", "button-group");

      const copyButton = createElement("button", "btn btn--copy");
      copyButton.id = "copy-code-button";
      copyButton.title = "Copy code";
      copyButton.setAttribute("aria-label", "Copy code");
      copyButton.disabled = true;
      copyButton.innerHTML = copyButtonSVG;

      const downloadAllButton = createElement("button", "btn btn--primary", "Download All (JSON)");
      downloadAllButton.id = "download-all-button";
      downloadAllButton.disabled = true;

      const downloadFileButton = createElement("button", "btn btn--primary", "Download");
      downloadFileButton.id = "download-file-button";
      downloadFileButton.disabled = true;

      buttonGroup.appendChild(copyButton);
      buttonGroup.appendChild(downloadAllButton);
      buttonGroup.appendChild(downloadFileButton);

      codeHeader.appendChild(codeFilename);
      codeHeader.appendChild(buttonGroup);

      const pre = createElement("pre");
      const code = createElement("code");
      code.id = "code-content";
      pre.appendChild(code);

      codeViewer.appendChild(codeHeader);
      codeViewer.appendChild(pre);

      sourceViewer.appendChild(fileBrowser);
      sourceViewer.appendChild(codeViewer);

      modalContent.appendChild(closeButton);
      modalContent.appendChild(description);
      modalContent.appendChild(sourceViewer);

      modal.appendChild(modalContent);

      shadowRoot.appendChild(modal);

      const codeContentEl = code;
      const codeFilenameEl = codeFilename;

      const hasValidSources = Object.keys(sources).filter(key => key !== "jsrecon.buddy.error.log").length > 0;
      downloadAllButton.disabled = !hasValidSources;

      modalContent.querySelectorAll('.file-link').forEach(link => {
        link.addEventListener('click', (e) => {
          e.preventDefault();
          const fileName = e.target.closest('a').dataset.filename;
          const fileContent = sources[fileName] || '';

          codeFilenameEl.textContent = fileName;

          codeContentEl.textContent = fileContent;

          const hasContent = fileContent.length > 0;
          copyButton.disabled = !hasContent;
          downloadFileButton.disabled = !(hasContent && hasValidSources);
        });
      });

      copyButton.addEventListener('click', () => {
        const contentToCopy = codeContentEl.textContent;
        if (!contentToCopy) return;

        copyTextToClipboard(contentToCopy).then(() => {
          copyButton.innerHTML = "Copied!";
          setTimeout(() => {
            copyButton.innerHTML = copyButtonSVG;
          }, 2000);
        }).catch(err => {
          console.warn("[JS Recon Buddy] Could not copy text: ", err);
        });
      });

      downloadFileButton.addEventListener('click', () => {
        const fileName = codeFilenameEl.textContent;
        const content = codeContentEl.textContent;

        if (!fileName || fileName === 'Select a file' || !content) return;

        const blob = new Blob([content], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName.split('/').pop();
        shadowRoot.appendChild(a);
        a.click();
        shadowRoot.removeChild(a);
        URL.revokeObjectURL(url);
      });

      downloadAllButton.addEventListener('click', () => {
        if (!sources || Object.keys(sources).length === 0) return;

        const filteredSources = {};
        for (const [fileName, content] of Object.entries(sources)) {
          if (fileName !== "jsrecon.buddy.error.log") {
            filteredSources[fileName] = content;
          }
        }

        if (Object.keys(filteredSources).length === 0) {
          downloadAllButton.disabled = true;
          return;
        }

        const exportData = {
          metadata: {
            url: sourceMapUrl,
            extractedAt: new Date().toISOString(),
            fileCount: Object.keys(filteredSources).length
          },
          sources: filteredSources
        };

        const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        const mapName = sourceMapUrl.split('/').pop() || 'source-map';
        a.download = `${mapName}-dump.json`;
        shadowRoot.appendChild(a);
        a.click();
        shadowRoot.removeChild(a);
        URL.revokeObjectURL(url);
      });

      closeButton.onclick = () => closeModal(modal, opener);

      modal.onclick = (e) => {
        if (e.target === modal) closeModal(modal, opener);
      };

      closeButton.focus();
    }

    let exportController = new AbortController();

    /**
     * Attaches an event listener to the "Export" button for downloading scan results and their source content as a single JSON file.
     *
     * @param {object} results - The results object, where categories contain Maps of findings.
     * @param {Record<string, string>} contentMap - The map of source identifiers to their full text content.
     */
    function attachExportListener(results, contentMap) {
      const exportButton = shadowRoot.getElementById("export-button");
      if (!exportButton) {
        console.warn("[JS Recon Buddy] Could not find the export button to attach a listener.");
        return;
      }

      exportButton.addEventListener(
        "click",
        () => {
          if (!results) return;

          const exportableResults = {};
          for (const key in results) {
            if (results[key] instanceof Map) {
              exportableResults[key] = Object.fromEntries(results[key]);
            }
          }

          const exportData = {
            findings: exportableResults,
            sources: contentMap || {}
          };

          const dataStr =
            "data:text/json;charset=utf-8," +
            encodeURIComponent(JSON.stringify(exportData, null, 2));

          const downloadAnchorNode = document.createElement("a");
          downloadAnchorNode.setAttribute("href", dataStr);
          downloadAnchorNode.setAttribute(
            "download",
            generateReconFilename(window.location.href),
          );

          shadowRoot.appendChild(downloadAnchorNode);
          downloadAnchorNode.click();
          downloadAnchorNode.remove();
        },
        { signal: mainAbortController.signal },
      );
    }

    /**
     * Renders a single collapsible section for a category of findings.
     * @param {Map<string, Array<object>>} findingsMap - The map of findings for this section.
     * @param {string} title - The title of the section.
     * @param {function} formatter - A function to format the display of each finding.
     * @param {string} selector - The CSS selector for the "Copy Section" button.
     * @param {string} [copyModifier] - An optional modifier for the copy behavior.
     * @returns {HTMLDetailsElement | null} The HTML details element, or null if no findings.
     */
    function renderSection(
      findingsMap,
      title,
      formatter,
      selector,
      copyModifier,
      contentMap
    ) {
      if (!findingsMap || findingsMap.size === 0) return "";

      const details = createElement("details");
      const summary = createElement("summary");

      summary.appendChild(createSpan(`${title} (${findingsMap.size})`));

      const copySelector = selector || ".finding-details > summary";

      if (!title.includes("Inline Scripts")) {
        const copyButton = createElement(
          "button",
          "btn btn--copy-section",
          "Copy"
        );
        copyButton.dataset.copySelector = copySelector;
        if (copyModifier) {
          copyButton.dataset.copyModifier = copyModifier;
        }
        summary.appendChild(copyButton);
      }

      details.appendChild(summary);

      const ul = createElement("ul");

      if (title.includes("[!] Potential Secrets")) {
        const findingsByRule = {};
        findingsMap.forEach((occurrences, item) => {
          const ruleId = occurrences[0]?.ruleId || "generic-secret";
          if (!findingsByRule[ruleId]) {
            findingsByRule[ruleId] = [];
          }
          findingsByRule[ruleId].push({ item, occurrences });
        });

        for (const ruleId in findingsByRule) {
          const subfindings = findingsByRule[ruleId];
          const subDiv = createElement("div", "sub-section");
          const subDetails = createElement("details");
          const subSummary = createElement(
            "summary",
            "",
            `${ruleId} (${subfindings.length})`
          );
          const subUl = createElement("ul");

          subfindings.forEach(({ item, occurrences }) => {
            subUl.appendChild(renderListItem(item, occurrences, formatter, contentMap));
          });

          subDetails.appendChild(subSummary);
          subDetails.appendChild(subUl);
          subDiv.appendChild(subDetails);
          ul.appendChild(subDiv);
        }
      } else if (title.includes("External Scripts")) {
        findingsMap.forEach((_, item) => {
          const li = createElement("li");
          const safeItem = item;
          let absoluteUrl;
          try {
            absoluteUrl = new URL(item, window.location.origin).href;
          } catch (e) {
          }

          const safeUrl = sanitizeUrl(absoluteUrl);
          if (safeUrl) {
            const link = createElement("a", "script-link", safeItem);
            link.href = safeUrl;
            link.dataset.sourceKey = item;
            li.appendChild(link);
          } else {
            li.textContent = safeItem;
          }
          ul.appendChild(li);
        });
      } else if (title.includes("Other Frames")) {
        findingsMap.forEach((_, item) => {
          const li = createElement("li");
          const link = createSecureLink(item, item);
          if (link) link.classList.add("frame-link");
          li.appendChild(link || createText(item));
          ul.appendChild(li);
        });
      } else if (title.includes("Local/Private References")) {
        findingsMap.forEach((_, item) => {
          ul.appendChild(createElement("li", "", item));
        });
      } else if (title.includes("Inline Scripts")) {
        findingsMap.forEach((_, item) => {
          const li = createElement("li");
          const link = createElement("a", "script-link", item);
          link.href = "#";
          link.dataset.sourceKey = item;
          li.appendChild(link);
          ul.appendChild(li);
        });
      } else {
        findingsMap.forEach((occurrences, item) => {
          ul.appendChild(renderListItem(item, occurrences, formatter, contentMap));
        });
      }

      details.appendChild(ul);
      return details;
    }

    /**
     * Renders a single list item for a specific finding, including its occurrences.
     * @param {string} item - The found item (e.g., the secret, the subdomain).
     * @param {Array<object>} occurrences - An array of objects detailing where the item was found.
     * @param {function} formatter - The formatting function for the item.
     * @param {object} contentMap - The map of source content.
     * @returns {HTMLLIElement} The HTML list item element.
     */
    function renderListItem(item, occurrences, formatter, contentMap) {
      const renderedItem = formatter
        ? formatter(item, occurrences, item)
        : item;

      const li = createElement("li");
      const details = createElement("details", "finding-details");
      const summary = createElement("summary");

      if (renderedItem instanceof Node) {
        summary.appendChild(renderedItem);
      } else {
        summary.textContent = String(renderedItem);
      }

      const occurrencesContainer = createElement("div");
      occurrencesContainer.style.cssText = "font-size:.85em;color:#bdbdbd;padding-left:15px;margin-top:5px";

      const uniqueOccurrences = new Map(
        occurrences.map((occ) => [occ.source + '@' + occ.index, occ]),
      );

      uniqueOccurrences.forEach(({ source, index, secretLength, line, column }) => {
        const occurrenceDiv = createElement("div");
        const isLocal = isLocalSource(source);
        const isURL = source.startsWith("http");

        occurrenceDiv.appendChild(createText("↳ "));

        if (isURL) {
          const link = createSecureLink(source, source);
          if (link) {
            occurrenceDiv.appendChild(link);
          } else {
            occurrenceDiv.appendChild(createText(source));
          }
          occurrenceDiv.appendChild(createSpan(`:${line}:${column}`, "finding-location"));
        } else if (isLocal) {
          const sourceButton = createElement("button", "clickable-source", `${source} (click to view)`);
          sourceButton.type = "button";
          sourceButton.dataset.source = source;
          sourceButton.dataset.index = index;
          sourceButton.dataset.length = secretLength || (item ? item.length : 10);
          occurrenceDiv.appendChild(sourceButton);
          occurrenceDiv.appendChild(
            createSpan(` [Line: ${line} & Col: ${column}]`, "finding-location")
          );
        } else {
          occurrenceDiv.appendChild(createText(source));
        }

        occurrencesContainer.appendChild(occurrenceDiv);

        if (!isLocal) {
          const fullCode = contentMap[source];
          if (fullCode && typeof fullCode === 'string') {
            const start = Math.max(0, index - 40);
            const end = Math.min(fullCode.length, index + (secretLength || item.length) + 40);
            const context = `... ${fullCode.substring(start, end).replace(/\n/g, " ")} ...`;

            const code = createElement("code", "context-snippet", context);
            occurrencesContainer.appendChild(code);
          }
        }
      });

      details.appendChild(summary);
      details.appendChild(occurrencesContainer);
      li.appendChild(details);

      return li;
    }

    runScanner();
  })();
