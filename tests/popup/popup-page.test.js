import { describe, test, expect } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { ruleBody, resolveVar, declValue } from '../helpers/css.js';
import { contrastRatio } from '../helpers/contrast.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const html = fs.readFileSync(path.join(ROOT, 'src/popup/popup.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/popup/popup.css'), 'utf8');
const doc = new DOMParser().parseFromString(html, 'text/html');

/** Effective text colour of an element with a translucent opacity over the popup background. */
function effectiveContrast(selector) {
  const body = ruleBody(css, selector);
  const colour = resolveVar(css, declValue(body, 'color'));
  const opacity = Number(resolveVar(css, declValue(body, 'opacity')));
  const [r, g, b] = colour.startsWith('#')
    ? [0, 2, 4].map((i) => parseInt(colour.slice(1 + i, 3 + i), 16))
    : [];
  const bg = resolveVar(css, 'var(--color-bg-primary)');
  return contrastRatio(`rgba(${r}, ${g}, ${b}, ${opacity})`, bg);
}

describe('popup.html (L)', () => {
  test('document is lang="en" with a title', () => {
    expect(doc.documentElement.getAttribute('lang')).toBe('en');
    expect(doc.title).toBe('JS Recon Buddy');
  });

  test('the scan toggle has an accessible name', () => {
    expect(doc.getElementById('scan-toggle').getAttribute('aria-label')).toBeTruthy();
  });
});

describe('popup.css (L)', () => {
  test('the slider shows a 2px visible focus outline when the toggle has keyboard focus', () => {
    const body = ruleBody(css, '#scan-toggle:focus-visible+.slider');
    expect(body).toBeDefined();
    expect(body).toMatch(/outline:\s*2px\s+solid/);
  });

  test('version text meets 4.5:1 including its opacity', () => {
    expect(effectiveContrast('#version-display')).toBeGreaterThanOrEqual(4.5);
  });

  test('footer link text meets 4.5:1 including its opacity', () => {
    expect(effectiveContrast('.footer-link')).toBeGreaterThanOrEqual(4.5);
  });

  test('footer link icon meets 4.5:1 including its opacity', () => {
    const body = ruleBody(css, '.github-link svg');
    const fill = resolveVar(css, declValue(body, 'fill'));
    const opacity = Number(resolveVar(css, declValue(body, 'opacity')));
    const bg = resolveVar(css, 'var(--color-bg-primary)');
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(fill.slice(1 + i, 3 + i), 16));
    expect(contrastRatio(`rgba(${r}, ${g}, ${b}, ${opacity})`, bg)).toBeGreaterThanOrEqual(4.5);
  });

  test('the tooltip starts hidden with opacity 0', () => {
    expect(ruleBody(css, '.tooltip')).toMatch(/opacity:\s*0\s*;/);
  });
});
