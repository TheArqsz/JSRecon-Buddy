import { describe, test, expect, beforeEach, jest } from '@jest/globals';
import { loadOverlay, occ, waitFor } from '../helpers/overlayHarness.js';

const RAW = `<img src=x onerror="window.__jsrbXss=1">&"' & <b>`;

describe('overlay.js renders raw text without double escaping (D)', () => {
  let clipboardWrite;

  beforeEach(() => {
    delete window.__jsrbXss;
    clipboardWrite = jest.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: clipboardWrite }, configurable: true });
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  });

  test('hostile secret shows literally, creates no element, and runs no handler', async () => {
    const { root } = await loadOverlay({
      results: { 'Potential Secrets': { [RAW]: [occ('Inline Script #1', { ruleId: 'rule<&>"' })] } },
      contentMap: { 'Inline Script #1': 'x' },
    });

    expect(root.querySelector('img')).toBeNull();
    expect(window.__jsrbXss).toBeUndefined();
    const code = root.querySelector('.finding-details summary code');
    expect(code.textContent).toBe(RAW);
    expect(root.textContent).not.toContain('&amp;');
    expect(root.textContent).not.toContain('&lt;');
  });

  test('rule-id summary shows the raw rule id', async () => {
    const { root } = await loadOverlay({
      results: { 'Potential Secrets': { 'AKIA_TEST': [occ('Inline Script #1', { ruleId: 'rule<&>"' })] } },
      contentMap: { 'Inline Script #1': 'x' },
    });
    const sub = root.querySelector('.sub-section > details > summary');
    expect(sub.textContent).toBe('rule<&>" (1)');
  });

  test('GraphQL preview shows raw text', async () => {
    const { root } = await loadOverlay({
      results: { GraphQL: { [`query {${RAW}}`]: [occ('Inline Script #1')] } },
      contentMap: { 'Inline Script #1': 'x' },
    });
    const code = root.querySelector('.finding-details summary code');
    expect(code.textContent).toBe(`query {${RAW}}`);
  });

  test('DOM XSS sink, interesting parameter and JS library labels are raw', async () => {
    const { root } = await loadOverlay({
      results: {
        'Potential DOM XSS Sinks': { [`el.innerHTML = "${RAW}"`]: [occ('Inline Script #1')] },
        'Interesting Parameters': { [`a&b<${RAW}>`]: [occ('Inline Script #1')] },
        'JS Libraries': { [`jquery&<>`]: [occ('Inline Script #1')] },
      },
      contentMap: { 'Inline Script #1': 'x' },
    });
    const texts = [...root.querySelectorAll('.finding-details > summary')].map((s) => s.textContent);
    expect(texts).toEqual(expect.arrayContaining([`el.innerHTML = "${RAW}"`, `a&b<${RAW}>`, 'jquery&<>']));
  });

  test('External Scripts and Inline Scripts labels are raw', async () => {
    const url = 'https://cdn.example.test/a&b.js?x=<i>';
    const { root } = await loadOverlay({
      results: {},
      contentMap: { [url]: 'console.log(1)', 'Inline Script #1 & <b>': 'x' },
    });
    const links = [...root.querySelectorAll('.script-link')].map((a) => a.textContent);
    expect(links).toContain(url);
    expect(links).toContain('Inline Script #1 & <b>');
  });

  test('occurrence sources are shown raw, for URL and local sources', async () => {
    const url = 'https://cdn.example.test/a&b.js';
    const local = 'Inline Script #1 & <i>';
    const { root } = await loadOverlay({
      results: { 'Potential Secrets': { 'AKIA_TEST': [occ(url, { index: 3 }), occ(local, { index: 5 })] } },
      contentMap: { [url]: 'const k = "AKIA_TEST";', [local]: 'x' },
    });
    const occurrences = root.querySelector('.finding-details div div').parentElement.textContent;
    expect(occurrences).toContain(`↳ ${url}`);
    expect(occurrences).toContain(`${local} (click to view)`);
    expect(root.querySelector('.clickable-source').dataset.source).toBe(local);
  });

  test('Copy on a hostile section copies the raw text', async () => {
    const { root } = await loadOverlay({
      results: { 'Potential Secrets': { [RAW]: [occ('Inline Script #1')] } },
      contentMap: { 'Inline Script #1': 'x' },
    });
    root.querySelector('.btn--copy-section').click();
    await waitFor(() => clipboardWrite.mock.calls.length > 0);
    expect(clipboardWrite).toHaveBeenCalledWith(RAW);
  });

  test('regression guard: DOM XSS section Copy strips the arrow and click hint from local sources', async () => {
    const local = 'Inline Script #1';
    const { root } = await loadOverlay({
      results: { 'Potential DOM XSS Sinks': { 'innerHTML = x': [occ(local, { index: 2 })] } },
      contentMap: { [local]: 'x' },
    });
    expect(root.querySelector('.clickable-source').tagName).toBe('BUTTON');
    root.querySelector('.btn--copy-section').click();
    await waitFor(() => clipboardWrite.mock.calls.length > 0);
    const copied = clipboardWrite.mock.calls[0][0];
    expect(copied).not.toContain('↳');
    expect(copied).not.toContain('(click to view)');
    expect(copied).toBe('Inline Script #1  [Line: 1 & Col: 1]');
  });
});
