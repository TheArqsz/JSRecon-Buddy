# AGENTS.md

JS Recon Buddy is a Manifest V3 browser extension (Chromium and Firefox) for bug bounty reconnaissance. It is plain ES modules: no build step, bundler, linter or runtime dependency. `src/` is what ships.

## Commands

```bash
npm ci                                      # install (CI uses Node 24)
npm test                                    # all Jest suites
npm test -- tests/utils/rules.test.js       # one file
npm test -- tests/utils/coreUtils.test.js -t shannonEntropy   # matching tests only
```

`ExperimentalWarning: VM Modules` in test output is expected.

`.npmrc` sets `ignore-scripts=true` and `min-release-age=3`: install scripts do not run, and a version published in the last 3 days will not resolve. Pin dev dependencies to exact versions.

## Try it in a browser

Load the repository root as an unpacked extension (`chrome://extensions`, or `about:debugging` in Firefox). Branded Google Chrome ignores `--load-extension`, so scripted launches need Chrome for Testing or Chromium. The pages in `assets/manual-tests/` are fixtures; serve them over HTTP, because `file://` needs an extra extension permission.

## Coupled code

Change these together. Tests do not catch a missed half.

- **Passive scan engine is shared; the on-demand scan is not.** Both browsers run `src/offscreen/scan-core.js` through `src/offscreen/scan-worker.js`: Chromium reaches it from `offscreen.js`, Firefox starts it as a Worker in `background.js`. The on-demand scan is a separate copy, `processScriptsAsync` in `src/utils/overlayUtils.js`, and must change together with scan-core.
- **Scans read a decoded copy.** Each scan path matches against `decodeWithOriginalMap(content).text` (`src/utils/coreUtils.js`) and maps positions back with `toOriginalSpan`, so line numbers and highlights point into the original file.
- **Overlay imports.** `src/overlay/overlay.js` is injected with `chrome.scripting.executeScript` and loads modules with `await import(chrome.runtime.getURL(...))`, so it cannot use static `import`. Every module it loads, directly or transitively, must be listed in `web_accessible_resources` in `manifest.json`.
- **Section titles are logic.** `renderSection` in `overlay.js` branches on title strings such as `[!] Potential Secrets`.
- **One manifest, two browsers.** `background` declares both `service_worker` and `scripts` on purpose (`tests/manifest.test.js`). The packaging step in `.github/workflows/ci.yml` strips what each browser rejects. Only `manifest.json` and `src/` are packaged.

## Conventions

**Page content is hostile.** Scripts, URLs and findings come from the scanned site.

- Build DOM from them with `createElement`, `createText` and `createSecureLink` (`src/utils/domUtils.js`). Section formatters return Nodes, never HTML strings.
- The overlay lives in a shadow root: query it with `shadowRoot.getElementById`, because the page can plant its own element with the same id. Keep overlay CSS inside the shadow root.
- Run regexes over page content with `matchAllWithTimeout`.
- Fetch through `throttledFetch` in `src/background.js` (pass `responseType: 'response'` for the `Response`), and cap bodies at `MAX_CONTENT_SIZE_BYTES`.

**Messaging.** The `onMessage` router in `background.js` switches on `request.type`. A handler that calls `sendResponse` asynchronously returns `true`.

**Storage.** Settings go in `chrome.storage.sync`, with the default passed to `get()`. Scan results and caches go in `storage.local` or `storage.session`.

**Logs** start with `[JS Recon Buddy]`.

**Secret rules** (`src/utils/rules.js`): `regex` is a `RegExp` literal with the `g` flag, and `group` is required. `entropy` is optional.

**Finding categories:** add the pattern in `getPatterns` (`src/utils/patterns.js`) and an entry in `sectionConfig` (`overlay.js`), copying a current entry.

## Tests

- Tests live in `tests/`, mirroring `src/`. Every `feat` and `fix` comes with one.
- Tests run as ES modules: register `jest.unstable_mockModule` first, then `await import()` the module under test.
- `tests/helpers/overlayHarness.js` loads the real overlay into jsdom.

## Commits and pull requests

- Before committing, show the developer the changes and the proposed commit message, and commit only once they approve.
- [Conventional Commits](https://www.conventionalcommits.org/), for example `fix(overlay): ...`. The type drives the release: `feat` is a minor version, `fix` a patch, `!` a major.
- Pre-commit runs gitleaks, whitespace fixers and the commit message check (`pre-commit install`).
- Use synthetic secrets in tests. `.gitleaksignore` entries include line numbers, so inserting lines above an ignored match in `rules.js` re-triggers it.
- PRs target `main`, with `npm test` passing.
- The release job owns `CHANGELOG.md` and the `version` in `manifest.json`; leave both to it.

## Ask before

- Adding a permission, a `web_accessible_resources` entry or a dependency.
- Adding an outbound request. `PRIVACY_POLICY.md` has to describe it, and new permissions too.
- Editing the release or publish jobs. GitHub Actions are pinned to a full commit SHA with a version comment.

Report vulnerabilities privately as described in `SECURITY.md`, not in issues or commit messages.
