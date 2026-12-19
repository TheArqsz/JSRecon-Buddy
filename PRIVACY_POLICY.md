# Privacy Policy for JS Recon Buddy

> Last Updated: December 11, 2026

Thank you for using JS Recon Buddy. This Privacy Policy is intended to be as simple and transparent as possible. Your privacy is a top priority, and this policy explains what data the extension interacts with and why certain permissions are necessary for it to function.

## 1. Data Collection and Usage

JS Recon Buddy does not collect, store, or share your personal data, browsing history, or other user-specific information. Scan results are stored locally on your machine using the browser's storage APIs.

The analysis itself runs locally in your browser. To analyze a page, the extension may request the page's referenced resources — external scripts, source maps, and Next.js manifests — directly from the origins in those URLs. Those requests are described in section 3. The extension does not send your stored scan results, settings, or browsing history to the developer.

## 2. Permissions and Justifications

JS Recon Buddy requires certain permissions to provide its security analysis features. We are committed to using these permissions only for the purposes described below.

- Host Permissions (<all_urls>): As a security analysis tool, the extension's core function is to scan the websites you visit for potential secrets and endpoints. This permission is fundamental, allowing the extension to access the content (HTML and JavaScript) of any page you navigate to in order to perform its analysis locally.

- `activeTab`: This permission is used to get the URL of the tab you are currently viewing. This allows the popup to display the correct scan results for that specific page and enables user-initiated actions like the "Analyze Full Page" feature.

- `scripting`: This is the primary mechanism for analysis. The extension uses this permission to inject a local script into the webpage to read its source code. This script gathers the data needed for the scan; the extension may then fetch page-referenced resources as described in section 3. It is also used to update the tab's title with a count of findings for immediate visual feedback.

- `storage` and `unlimitedStorage`: The extension uses the browser's local storage to improve your experience. `storage.session` is used to cache scan results for a tab, preventing redundant scans. `storage.local` is used for settings, such as an ignore list, and to cache version information. Since web applications can have very large source files, `unlimitedStorage` is required to ensure the extension can function correctly without failing due to storage limits.

- `tabs`: This permission allows the extension to know which tab is currently active so it can update its icon and badge with the correct scan status. It also uses tab events to trigger scans when you switch to or update a tab.

- `webNavigation`: To work effectively on modern websites, the extension uses this permission to detect when a page has completely finished loading (onCompleted) or when a navigation event occurs within a Single Page Application (onHistoryStateUpdated), ensuring that scans are always timely and accurate. It also lists the page's frames (getAllFrames), so that same-site frames can be scanned.

- `offscreen` (Chrome/Chromium-based only): The scanning process can be CPU-intensive. This permission is used to run the heavy scanning logic in a separate, hidden document. This prevents the extension's main processes from slowing down and ensures the user interface remains fast and responsive at all times.

## 3. Third-Party Services and Network Requests

- **Version check:** the extension requests the [manifest.json](https://github.com/TheArqsz/JSRecon-Buddy) from the official GitHub repository to check for a new version. This is a read-only operation and sends no user data.
- **Page analysis:** to scan a page, the extension fetches the external script URLs, source maps, and Next.js manifest URLs referenced by that page directly from the origins in those URLs. For Next.js pages, the extension also fetches the script chunks listed in the page's Next.js build manifest, from the same origin as that manifest and under the same address restrictions. These requests are part of the scan and are visible to those servers (including your IP address); they do not include your stored scan results, settings, or browsing history. On public pages, the extension does not request addresses written as loopback, private network or local hostnames, and it never requests known cloud metadata addresses. The check is based on the address as written, so a public hostname that resolves to a private address is still requested, and a redirect is followed once before its response is discarded.
- **Same-site frames:** the extension reads the HTML and inline scripts of iframes on the scanned page that appear to belong to the same site (matched by domain name), and fetches the external scripts those frames reference, using the same requests and destinations described above. Iframes on other sites are not read; only their addresses are listed locally.
- **Optional source map guessing (disabled by default):** when enabled, the extension sends `HEAD` requests for `.map` files next to the page's scripts to check whether they exist, even if the page does not reference them. The same address restrictions apply.
- **Optional NPM dependency-confusion check (disabled by default):** when enabled, the extension sends package names extracted from the scanned page to `https://registry.npmjs.org/` to check whether they exist publicly. Only the extracted package names are sent; no other page content, scan findings, secrets, or personal data are included.

## 4. Changes to This Privacy Policy

We may update this Privacy Policy from time to time. We will notify you of any changes by posting the new Privacy Policy in this document and updating the "Last Updated" date.

## 5. Contact Us

If you have any questions about this Privacy Policy, please feel free to open an issue on [the GitHub repository](https://github.com/TheArqsz/JSRecon-Buddy).
