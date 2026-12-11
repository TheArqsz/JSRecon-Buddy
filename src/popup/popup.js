import { isScannable as isScannableFunc } from '../utils/coreUtils.js';
import { PASSIVE_SCAN_RESULT_PREFIX, SCANNING_MARKER_STALE_MS } from '../utils/constants.js';
import {
  createElement,
  createText,
  createSpan,
  createSecureLink,
  clearElement,
  sanitizeFinding,
  isValidElement,
  generateStorageKey
} from '../utils/domUtils.js';

/**
 * @description The full active tab object, stored globally for access by various functions and listeners.
 * @type {chrome.tabs.Tab}
 */
let activeTab;

/**
 * @description The active tab id object, stored globally for access by various functions and listeners.
 * @type {number}
 */
let activeTabId;

/**
 * @description The active tab url object, stored globally for access by various functions and listeners.
 * @type {string}
 */
let activeTabUrl;

/**
 * Updates the entire popup UI based on whether scanning is enabled or disabled.
 * @param {boolean} isEnabled - The current state of the scanning toggle.
 * @param {boolean} isScannable - Whether the current page can be scanned.
 * @param {object} storedData - Pre-fetched scan data from storage.
 * @param {boolean} isPassiveScanningEnabled - Whether passive scanning is enabled.
 */
export async function updateUIVisibility(isEnabled, isScannable, storedData, isPassiveScanningEnabled) {
  const mainContent = document.getElementById('main-content');
  const disabledContent = document.getElementById('disabled-content');
  const scanButton = document.getElementById('scan-button');
  const findingsList = document.getElementById('findings-list');

  if (isEnabled) {
    mainContent.style.display = 'block';
    disabledContent.style.display = 'none';

    if (scanButton) {
      scanButton.disabled = !isScannable;
      scanButton.title = isScannable ? "" : "This page cannot be scanned.";
    }

    if (findingsList) {
      renderContent(storedData, findingsList, isScannable, isPassiveScanningEnabled);
    }
  } else {
    mainContent.style.display = 'none';
    disabledContent.style.display = 'block';
    if (scanButton) {
      scanButton.disabled = true;
      scanButton.title = "Scanning is turned off.";
    }
  }
}

/**
 * @description Displays a message indicating the extension is installing/updating.
 */
function showInstallationMessage() {
  const mainContent = document.getElementById('main-content');
  const disabledContent = document.getElementById('disabled-content');
  const scanButton = document.getElementById('scan-button');
  const rescanPassiveButton = document.getElementById('rescan-passive-btn');
  const settingsButton = document.getElementById('settings-btn');
  const scanToggle = document.getElementById('scan-toggle');


  if (mainContent) mainContent.style.display = 'none';
  if (disabledContent) {
    disabledContent.style.display = 'block';
    disabledContent.innerHTML = '<p>Scanning is temporarily turned off. Wait for installation/update to finish.</p>';
  }
  if (scanButton) scanButton.disabled = true;
  if (rescanPassiveButton) rescanPassiveButton.disabled = true;
  if (settingsButton) settingsButton.disabled = true;
  if (scanToggle) scanToggle.disabled = true;
}

/**
 * Main logic that runs when the popup's DOM is fully loaded.
 */
export async function initializePopup() {
  try {
    try {
      const { extensionState } = await chrome.storage.local.get('extensionState');
      if (extensionState === 'installing') {
        showInstallationMessage();
        return;
      }
    } catch (e) {
      console.warn("[JS Recon Buddy] Could not get extension state:", e);
    }

    const scanButton = document.getElementById('scan-button');
    const rescanPassiveButton = document.getElementById('rescan-passive-btn');
    const scanToggle = document.getElementById('scan-toggle');
    const findingsList = document.getElementById('findings-list');

    [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!activeTab || !activeTab.id) {
      console.error("[JS Recon Buddy] Could not get active tab.");
      return;
    }

    activeTabId = activeTab.id;
    activeTabUrl = activeTab.url;

    const pageKey = `${PASSIVE_SCAN_RESULT_PREFIX}|${activeTabUrl}`;

    const [syncData, localData] = await Promise.all([
      chrome.storage.sync.get(['isScanningEnabled', 'isPassiveScanningEnabled']),
      chrome.storage.local.get(pageKey)
    ]);

    const {
      isScanningEnabled = true,
      isPassiveScanningEnabled = true
    } = syncData;

    scanToggle.checked = isScanningEnabled;

    const isScannable = await isScannableFunc(activeTabUrl);

    await updateUIVisibility(
      isScanningEnabled,
      isScannable,
      localData[pageKey],
      isPassiveScanningEnabled
    );

    scanToggle.addEventListener('change', async (event) => {
      const isEnabled = event.target.checked;
      await chrome.storage.sync.set({ isScanningEnabled: isEnabled });

      chrome.runtime.sendMessage({
        type: 'SCANNING_STATE_CHANGED',
        isEnabled: isEnabled
      });

      if (isEnabled) {
        const pageKey = `${PASSIVE_SCAN_RESULT_PREFIX}|${activeTabUrl}`;
        const [localData, syncSettings] = await Promise.all([
          chrome.storage.local.get(pageKey),
          chrome.storage.sync.get({ isPassiveScanningEnabled: true })
        ]);
        const isScannable = await isScannableFunc(activeTabUrl);
        await updateUIVisibility(
          isEnabled,
          isScannable,
          localData[pageKey],
          syncSettings.isPassiveScanningEnabled
        );
      } else {
        await updateUIVisibility(false, false, null, false);
      }
    });

    const manifest = chrome.runtime.getManifest();
    const versionDisplay = document.getElementById('version-display');
    if (versionDisplay) {
      versionDisplay.textContent = `v${manifest.version}`;
    }

    scanButton.addEventListener('click', async () => {
      await chrome.runtime.sendMessage({
        type: 'SCAN_PAGE',
        tabId: activeTabId
      });
      window.close();
    });

    rescanPassiveButton.addEventListener('click', async () => {
      try {
        await chrome.runtime.sendMessage({
          type: 'FORCE_PASSIVE_RESCAN',
          tabId: activeTabId
        });

        if (findingsList) {
          findingsList.innerHTML = '<div class="no-findings"><span>Rescanning...</span></div>';
        }
      } catch (error) {
        console.error('[JS Recon Buddy] Failed to trigger rescan:', error);
      }
    });

    const settingsButton = document.getElementById('settings-btn');

    if (settingsButton) {
      settingsButton.addEventListener('click', () => {
        chrome.runtime.openOptionsPage();
      });
    }
  } catch (e) {
    console.warn("[JS Recon Buddy] Error initializing popup:", e);
  }
}

let storageUpdateTimeout = null;

/**
 * @description Listens for changes in local storage. If the data for the
 * active tab is updated (e.g., a scan finishes), it re-renders the popup
 * content dynamically without needing to reopen it.
 */
export async function storageChangeListener(changes, areaName) {
  if (areaName === 'local' && changes.extensionState) {
    if (changes.extensionState.newValue === 'ready') {
      initializePopup();
      return;
    }
  }
  const findingsList = document.getElementById('findings-list');
  if (!activeTab) return;
  const pageKey = `${PASSIVE_SCAN_RESULT_PREFIX}|${activeTabUrl}`;

  if (areaName === 'local' && changes[pageKey] && findingsList) {
    if (storageUpdateTimeout) {
      clearTimeout(storageUpdateTimeout);
    }

    storageUpdateTimeout = setTimeout(async () => {
      const isScannable = await isScannableFunc(activeTabUrl);

      requestAnimationFrame(() => {
        loadAndRenderSecrets(activeTab, isScannable);
        storageUpdateTimeout = null;
      });
    }, 10);
  }
}

/**
 * Asynchronously fetches passive scan data from `chrome.storage.local` and the passive scanning setting
 * from `chrome.storage.sync`, then triggers the rendering of the popup content.
 * @async
 * @param {chrome.tabs.Tab} tab - The active tab object to load data for.
 * @param {boolean} [isScannable=true] - A flag indicating if the page can be scanned.
 * @returns {Promise<void>}
 */
export async function loadAndRenderSecrets(tab, isScannable = true) {
  const findingsList = document.getElementById('findings-list');
  if (!findingsList) return;

  const pageKey = `${PASSIVE_SCAN_RESULT_PREFIX}|${tab.url}`;

  findingsList.innerHTML = '<div class="no-findings"><span>Loading findings...</span></div>';

  try {
    const [localData, syncSettings] = await Promise.all([
      chrome.storage.local.get(pageKey),
      chrome.storage.sync.get({ isPassiveScanningEnabled: true })
    ]);

    renderContent(localData[pageKey], findingsList, isScannable, syncSettings.isPassiveScanningEnabled);

  } catch (error) {
    console.warn("[JS Recon Buddy] Error fetching data:", error);
    findingsList.innerHTML = '<div class="no-findings"><span>Error loading findings.</span></div>';
  }
}

/**
 * Renders the content of the passive secrets list based on the current state.
 * It handles various states including "not scannable", "needs reload", "scanning",
 * "no findings", or the list of discovered secrets.
 * @param {object | undefined} storedData - The data object from local storage, which
 * may contain `{status: string, results: Array<object>}`.
 * @param {HTMLElement} findingsList - The DOM element to render the content into.
 * @param {boolean} [isScannable=true] - A flag indicating if the page can be scanned.
 * @param {boolean} [isPassiveScanningEnabled=true] - A flag indicating if passive scanning is currently enabled.
 */
export function renderContent(storedData, findingsList, isScannable = true, isPassiveScanningEnabled = true) {
  if (!isValidElement(findingsList)) {
    console.error('[JS Recon Buddy] Invalid findingsList element');
    return;
  }

  clearElement(findingsList);

  const rescanButton = document.getElementById('rescan-passive-btn');
  const findingsCountSpan = document.getElementById('findings-count');
  const isInterruptedScan = storedData?.status === 'scanning' &&
    (typeof storedData.timestamp !== 'number' || Date.now() - storedData.timestamp > SCANNING_MARKER_STALE_MS);

  if (!isScannable) {
    findingsList.innerHTML = '<div class="no-findings"><span>This page type (e.g., chrome://, edge:// or excluded URL) cannot be scanned for secrets.</span></div>';
    return;
  }

  if (!storedData || !storedData.status || isInterruptedScan) {
    if (!isPassiveScanningEnabled) {
      findingsList.innerHTML = `
                <div class="no-findings">
                    <span>Passive secret scanning is disabled in settings.</span>
                </div>`;
    } else {
      findingsList.innerHTML = `
		<div class="no-findings">
			This page needs to be reloaded.
			<button id="reload-btn" class="btn-icon">
			<svg xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 -960 960 960" width="24px" fill="#e3e3e3">
				<path d="M480-160q-134 0-227-93t-93-227q0-134 93-227t227-93q69 0 132 28.5T720-690v-110h80v280H520v-80h168q-32-56-87.5-88T480-720q-100 0-170 70t-70 170q0 100 70 170t170 70q77 0 139-44t87-116h84q-28 106-114 173t-196 67Z"/>
			</svg>
			</button>
		</div>`;
      const reloadBtn = document.getElementById('reload-btn');
      if (reloadBtn) {
        reloadBtn.addEventListener('click', () => {
          chrome.tabs.reload(activeTabId);
        });
      }
    }
    return;
  }

  if (storedData.status === 'scanning') {
    findingsCountSpan.innerText = '';
    findingsList.innerHTML = '<div class="no-findings"><span>Secret scanning in progress...</span></div>';
    return;
  }

  if (storedData.status === 'unavailable') {
    if (findingsCountSpan) findingsCountSpan.innerText = '';
    findingsList.innerHTML = '<div class="no-findings"><span>This page can\'t be scanned.</span></div>';
    return;
  }

  const findingsToRender = storedData.results;

  const contentMap = storedData.contentMap || {};

  if (rescanButton) {
    rescanButton.style.display = 'inline-flex';
  }

  if (!findingsToRender || findingsToRender.length === 0) {
    findingsList.innerHTML = '<div class="no-findings"><span>No secrets found.</span></div>';
    return;
  }

  if (findingsCountSpan) {
    findingsCountSpan.innerText = `(${findingsToRender.length})`;
  }

  for (const rawFinding of findingsToRender) {
    const finding = sanitizeFinding(rawFinding);

    const card = createElement('div', 'finding-card');

    const title = createElement('h2', '', finding.id);
    card.appendChild(title);

    const truncatedSecret = finding.secret.length > 100 ? `${finding.secret.substring(0, 97)}...` : finding.secret;

    if (finding.description) {
      const desc = createElement('p', 'description');
      desc.appendChild(createText('About: '));
      desc.appendChild(createSpan(finding.description));
      card.appendChild(desc);
    }

    const sourcePara = createElement('p', 'source');
    sourcePara.appendChild(createText('Source: '));
    const sourceSpan = createElement('span');

    if (finding.source.startsWith('http')) {
      const link = createSecureLink(finding.source, finding.source);
      if (link) {
        sourceSpan.appendChild(link);
      } else {
        sourceSpan.textContent = finding.source;
      }
    } else {
      sourceSpan.textContent = finding.source;
    }
    sourcePara.appendChild(sourceSpan);

    if (finding.line && finding.column) {
      const location = createSpan(`:${finding.line}:${finding.column}`, 'finding-location');
      sourceSpan.appendChild(location);
    }
    card.appendChild(sourcePara);

    const secretPara = createElement('p', 'secret-found');
    const code = createElement('code', '', truncatedSecret);
    secretPara.appendChild(code);
    card.appendChild(secretPara);

    const button = document.createElement('button');
    button.className = 'btn btn-primary';
    button.textContent = 'View Source';
    if (finding.isSourceTooLarge || !contentMap[finding.source]) {
      button.disabled = true;
      button.title = 'Source file is too large to be displayed.';
    } else {
      button.onclick = async () => {
        const viewerUrl = chrome.runtime.getURL('src/source-viewer/source-viewer.html');
        const fullContent = contentMap[finding.source];
        const hasSpan = Number.isInteger(rawFinding.start) && Number.isInteger(rawFinding.length);
        const secretText = hasSpan
          ? fullContent.slice(rawFinding.start, rawFinding.start + rawFinding.length)
          : finding.secret;

        const storageKey = generateStorageKey('source-viewer');
        const dataToStore = {
          content: fullContent,
          secret: secretText,
          source: finding.source
        };
        await chrome.storage.local.set({ [storageKey]: dataToStore });

        chrome.tabs.create({ url: `${viewerUrl}#${encodeURIComponent(storageKey)}` });

        window.close();
      };
    }

    card.appendChild(button);
    findingsList.appendChild(card);
  }
}

document.addEventListener('DOMContentLoaded', initializePopup);

chrome.storage.onChanged.addListener(storageChangeListener);

chrome.tabs.onActivated.addListener(async (activeInfo) => {
  try {
    const newTab = await chrome.tabs.get(activeInfo.tabId);
    activeTab = newTab;
    activeTabId = newTab.id;
    activeTabUrl = newTab.url;

    const pageKey = `${PASSIVE_SCAN_RESULT_PREFIX}|${activeTabUrl}`;

    const [syncData, localData] = await Promise.all([
      chrome.storage.sync.get(['isScanningEnabled', 'isPassiveScanningEnabled']),
      chrome.storage.local.get(pageKey)
    ]);

    const {
      isScanningEnabled = true,
      isPassiveScanningEnabled = true
    } = syncData;

    const isScannable = await isScannableFunc(activeTabUrl);

    await updateUIVisibility(
      isScanningEnabled,
      isScannable,
      localData[pageKey],
      isPassiveScanningEnabled
    );
  } catch (error) {
    console.warn('[JS Recon Buddy] Error updating popup for new tab:', error);
  }
});
