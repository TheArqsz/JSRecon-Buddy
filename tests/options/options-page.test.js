import { describe, test, expect } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { ruleBody, parseRules, resolveVar, declValue } from '../helpers/css.js';
import { contrastRatio } from '../helpers/contrast.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const html = fs.readFileSync(path.join(ROOT, 'src/options/options.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/options/options.css'), 'utf8');
const doc = new DOMParser().parseFromString(html, 'text/html');

const CHECKBOX_IDS = [
  'disable-title-notification',
  'disable-passive-scanning',
  'enable-dependency-scan',
  'enable-sourcemap-guessing',
];

describe('options.html labels and semantics (K)', () => {
  test('document is lang="en"', () => {
    expect(doc.documentElement.getAttribute('lang')).toBe('en');
  });

  test('no <legend for> remains; legends are not used as labels', () => {
    expect(html).not.toMatch(/<legend[^>]*\sfor=/);
  });

  test.each(CHECKBOX_IDS)('checkbox %s is labelled by a <label for> that matches its id', (id) => {
    const label = doc.querySelector(`label[for="${id}"]`);
    expect(label).not.toBeNull();
    expect(label.querySelector(`#${id}`)).not.toBeNull();
  });

  test('the excluded domains textarea has a label', () => {
    const textarea = doc.getElementById('excluded-domains');
    expect(doc.querySelector('label[for="excluded-domains"]')).not.toBeNull();
    expect(textarea).not.toBeNull();
  });

  test('the rule search input has an accessible name', () => {
    const search = doc.getElementById('rule-search');
    expect(search.getAttribute('aria-label') || doc.querySelector('label[for="rule-search"]')).toBeTruthy();
  });

  test('the Exclude Secret Rules legend is the direct first child of its fieldset', () => {
    const fieldset = doc.querySelector('fieldset');
    expect(fieldset.firstElementChild.tagName).toBe('LEGEND');
    expect(fieldset.firstElementChild.textContent).toContain('Exclude Secret Rules');
  });

  test('every tooltip icon is focusable with an aria-label equal to its help text', () => {
    const icons = [...doc.querySelectorAll('.tooltip-icon')];
    expect(icons.length).toBe(6);
    for (const icon of icons) {
      expect(icon.getAttribute('tabindex')).toBe('0');
      expect(icon.getAttribute('aria-label')).toBeTruthy();
      expect(icon.getAttribute('aria-label')).toBe(icon.getAttribute('title'));
    }
  });
});

describe('options.css (K)', () => {
  test('the global .form-group label rule no longer reaches rule-list checkboxes', () => {
    expect(css).not.toMatch(/(^|[\s,}])\.form-group label\s*\{/);
    expect(ruleBody(css, '.label-with-tooltip > label')).toBeDefined();
  });

  test('--color-accent-hover is removed and the accent is #66bb6a', () => {
    expect(css).not.toMatch(/--color-accent-hover/);
    expect(ruleBody(css, ':root')).toMatch(/--color-accent:\s*#66bb6a/i);
  });

  test('focus glow uses the accent green, not cyan', () => {
    expect(css).not.toMatch(/0,\s*188,\s*212/);
    expect(ruleBody(css, 'textarea:focus')).toMatch(/rgba\(102,\s*187,\s*106/);
  });

  test('tooltip icon text passes 4.5:1', () => {
    const body = ruleBody(css, '.tooltip-icon');
    const fg = resolveVar(css, declValue(body, 'color'));
    const bg = resolveVar(css, declValue(body, 'background-color') || declValue(body, 'background'));
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  test('tooltip help text is shown on keyboard focus from aria-label', () => {
    const after = parseRules(css).find((r) => r.selector === '.tooltip-icon:focus-visible::after');
    expect(after).toBeDefined();
    expect(after.body).toMatch(/content:\s*attr\(aria-label\)/);
  });
});
