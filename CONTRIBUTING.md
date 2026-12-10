# Introduction

First off, thank you for considering contributing to this repository.

Following these guidelines helps to communicate that you respect the time of the developers managing and developing this open source project. In return, they should reciprocate that respect in addressing your issue, assessing changes, and helping you finalize your pull requests.

There are many ways to contribute, from writing tutorials or blog posts, improving the documentation, submitting bug reports and feature requests or writing code which can be incorporated into JS Recon Buddy itself.

## Table of Contents
- [Ground Rules](#ground-rules)
- [Commit Message Guidelines](#commit-message-guidelines)
- [Writing and running tests](#writing-and-running-tests)
- [Standard Contributions](#standard-contributions)
- [Core concepts](#core-concepts)
- [Adding a new finding category](#adding-a-new-finding-category)
- [Adding or modifying secret rules](#adding-or-modifying-secret-rules)


# Ground Rules

* Create issues for any major changes and enhancements that you wish to make. Discuss things transparently and get community feedback.
* Keep feature versions as small as possible, preferably one new feature per version.
* Be welcoming to newcomers and encourage diverse new contributors from all backgrounds.

## Commit Message Guidelines

This project uses [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/#summary) to automate the release process and generate the [CHANGELOG.md](CHANGELOG.md) file. Following this format for your commit messages is essential, as it tells our automated system how to bump the version number and categorize your changes.

### The format

Each commit message must follow this simple structure:

```
<type>: <description>
```

For example: `feat: add a new scanner for session storage`

### Commit types

You must use one of the following types in your commit message prefix. Here are the most common ones we use:

* **`feat`**: Use this for a **new feature**.
    * *Example*: `feat: add passive rescan button to popup`
    * *Effect*: Triggers a **minor** version release (e.g., 1.2.0 → 1.3.0).

* **`fix`**: Use this for a **bug fix**.
    * *Example*: `fix: prevent crash on pages with no scripts`
    * *Effect*: Triggers a **patch** version release (e.g., 1.2.0 → 1.2.1).

* **`test`**: For adding missing tests or refactoring existing ones.

    * *Example*: `test: add unit tests for the caching utility`
    * *Effect*: Does not trigger a release.

* **`docs`**: For changes to documentation only (like updating this file or the README).
* **`style`**: For code style changes that don't affect logic (formatting, whitespace, etc.).
* **`refactor`**: For code changes that don't add a feature or fix a bug (like improving the structure of a function).
* **`chore`**: For changes to the build process or other maintenance tasks (like updating the GitHub Actions workflow).

### Breaking changes

A "breaking change" is a change that is not backward-compatible. To mark a commit as a breaking change, add a `!` after the type. This will trigger a **major** version release (e.g., 1.2.0 → 2.0.0).

* *Example*: `refactor!: remove support for legacy cache format`

### Multiline commits

For changes that are more complex than a single line can describe, you can add an optional **body**. A blank line between the subject and the body is required.

The body can provide more context about the problem and the solution. You can also add a **footer** to reference issue numbers.

**Example:**

```
fix: properly update icon from in-memory cache

The previous logic failed to use the Map correctly, causing a TypeError.
This change uses map.get() to retrieve the cached finding count
and updates the UI instantly upon tab activation.

Closes #27
```

---

At this point, you're ready to make your changes! Feel free to ask for help - everyone is a beginner at first.

## Writing and running tests

This project uses Jest for unit and integration testing. We believe that a strong test suite is crucial for maintaining the quality and stability of the extension.

- *Location*: Test files are located in the `tests` directory and mirror the `src` directory structure. For example, tests for `src/utils/coreUtils.js` are in `tests/utils/coreUtils.test.js`.

- *Requirement*: All new features (`feat`) and bug fixes (`fix`) must be accompanied by corresponding tests to verify their correctness.

- *Running tests*: You can run the entire test suite from the root of the project with the following command:

```bash
npm test
```

## Standard Contributions

1. Fork the repository.
2. Create a new branch for your feature or bug fix (`git checkout -b feature/your-feature-name`).
3. Make your code changes
4. Write or update tests for your changes and ensure the entire test suite passes by running `npm test`.
5. Commit your changes using a [Conventional Commit](#commit-message-guidelines) message (`git commit -am 'feat: add some amazing feature'`).
6. Push to the branch (`git push origin feature/your-feature-name`).
7. Open a Pull Request.

## Core concepts

### Passive scan vs on-demand scan

The extension operates in two distinct scanning modes:

- Passive Scan (`background.js`): This is a lightweight scan that runs automatically on every page load. It only looks for high-confidence secrets and its main job is to update the browser action icon with a status (e.g. green for clear, red for secrets found). It is designed to be fast and have minimal performance impact.

- On-Demand Scan (`overlay.js`): This is a comprehensive, manual scan triggered when a user clicks "Analyze Full Page". It is much more intensive, searching for all categories of findings (secrets, endpoints, NPM packages, etc.). The results are displayed in a detailed, interactive overlay on the page.

### Offloading heavy tasks (Workers)

Running hundreds of regular expressions can be CPU-intensive. To avoid crashing the main service worker (`background.js`), this heavy lifting is offloaded to a separate process.

- For Chromium, this is done using the `chrome.offscreen` API to create an offscreen document.
- For Firefox, it uses a standard `Worker`.

Any new, CPU-intensive logic should follow this pattern to ensure the extension remains stable.

### Storage: settings vs cache

The extension uses `chrome.storage` for two different purposes:

- User Settings (`chrome.storage.sync`): This is used for small, user-configurable options like toggles and exclusion lists. Data here is synced across a user's devices.
- Scan Results (`chrome.storage.local` and `chrome.storage.session`): Passive and on-demand scan results and caches. This data stays in the browser.

### Communication via message passing

The different parts of the extension (popup, background script, overlay content script) are isolated from each other for security. They communicate using `chrome.runtime.sendMessage`. This is how a content script can ask the background script to perform a privileged action.

For example, the overlay script (`overlay.js`) cannot open a new tab itself. Instead, it sends a message to `background.js` requesting that a tab be opened, and the background script performs the action on its behalf.

### Network requests - throttling & rate limiting

To prevent overwhelming servers or the browser itself, the background script uses a throttled fetch system. This system controls both concurrency and the rate of requests.

- Concurrency (`MAX_CONCURRENT_FETCHES`): Limits how many network requests can be active at the same time.

- Rate Limiting (`REQUEST_DELAY_MS`): After each request completes, waits this long before taking the next one from the queue.

Use `throttledFetch(url, options)` in `background.js`:

- `throttledFetch(url)` resolves to the response text, or `null` if the request fails, the status is not OK, or the body exceeds `MAX_CONTENT_SIZE_BYTES`.
- `throttledFetch(url, { responseType: 'response' })` resolves to the `Response` object (or `null` on a network error). Use it to check status codes, for example the `404` in NPM package verification. Limit the body size yourself before reading it.

## Adding a new finding category

Change two files.

1. In `src/utils/patterns.js`, add an entry to the `patterns` object in `getPatterns`. A category can have one rule or an array of rules. `group` is the capture group to report.

```javascript
'My New Scanner': { regex: /pattern/g, group: 1 },
```

2. In `src/overlay/overlay.js`, add an entry to `sectionConfig` in `renderResults`. `key` must match the name in `patterns`.

```javascript
{
  key: 'My New Scanner',
  title: '[!] My New Scanner',
  formatter: (item) => createElement('code', '', item),
  copySelector: '.finding-details > summary',
},
```

The finding comes from the scanned page, so `formatter` returns a DOM node built with the helpers in `src/utils/domUtils.js`. An HTML string would be shown as literal text. Each finding is listed with its occurrences automatically.

## Adding or modifying secret rules

The secret detection logic is powered by a list of rules in the [rules.js](src/utils/rules.js) file. To add a new secret to detect, simply add a new object to the `secretRules` array in this file.

For example:

```js
{
  id: "example-api-key",
  description: "Example API Key",
  regex: /\b(EXAMPLE-[a-f0-9]{32})\b/g,
  group: 1,
  entropy: 3,
},
```

Each rule requires:
- `id` - a unique, descriptive ID for the rule.
- `description` - a short description of what the key is.
- `regex` - a `RegExp` literal with the `g` flag.
- `group` - the capture group to report. Use `0` for the whole match.
- `entropy` - *(optional)* a minimum Shannon entropy value. The finding will only be reported if its calculated entropy is higher than this value, which helps reduce false positives. Defaults to `0`.
