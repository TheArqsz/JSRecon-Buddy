import { describe, test, expect } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { parseRules, ruleBody, declValue } from '../helpers/css.js';
import { contrastRatio, OVERLAY_WORST_CASE_BG } from '../helpers/contrast.js';
import { resolveVar } from '../helpers/css.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const css = fs.readFileSync(path.join(ROOT, 'src/overlay/overlay.css'), 'utf8');
const overlayJs = fs.readFileSync(path.join(ROOT, 'src/overlay/overlay.js'), 'utf8');

describe('overlay.css :host hardening (C)', () => {
  const host = parseRules(css).filter((r) => r.selector === ':host').map((r) => r.body).join('\n');

  test(':host custom properties are declared with !important', () => {
    const customProps = [...host.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/g)];
    expect(customProps.length).toBeGreaterThan(10);
    const missing = customProps.filter(([, , value]) => !/!important\s*$/.test(value)).map(([, name]) => name);
    expect(missing).toEqual([]);
  });

  test(':host resets with all: initial !important', () => {
    expect(host).toMatch(/all:\s*initial\s*!important/);
  });

  test.each([
    'display', 'position', 'top', 'left', 'width', 'height', 'min-width', 'min-height',
    'max-width', 'max-height', 'margin', 'border', 'padding', 'box-sizing', 'overflow',
    'visibility', 'opacity', 'transform', 'filter', 'background', 'color', 'font',
    'line-height', 'text-align', 'z-index',
  ])('%s is declared !important on :host', (prop) => {
    const value = declValue(host, prop);
    expect(value).toBeDefined();
    expect(value).toMatch(/!important\s*$/);
  });

  test(':host has no animation; the entrance animation lives on .scanner', () => {
    expect(host).not.toMatch(/animation/);
    const scanner = ruleBody(css, '.scanner');
    expect(scanner).toMatch(/animation:\s*fadeInUp/);
    // Visibility must not depend on the animation: the base state is fully visible
    // and only the keyframes start from opacity 0 / translated.
    expect(scanner).not.toMatch(/opacity:\s*0/);
    const from = css.match(/@keyframes fadeInUp\s*\{\s*from\s*\{([^}]*)\}/);
    expect(from).not.toBeNull();
    expect(from[1]).toMatch(/opacity:\s*0/);
    expect(from[1]).toMatch(/translateY/);
  });

  test('exactly one fade-in @keyframes plus spin, no duplicates', () => {
    const names = [...css.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]);
    expect(names.filter((n) => n === 'fadeInUp')).toHaveLength(1);
    expect(names.sort()).toEqual(['fadeInUp', 'spin']);
  });

  test('prefers-reduced-motion disables the animation', () => {
    const block = ruleBody(css, '.scanner', '(prefers-reduced-motion: reduce)');
    expect(block).toBeDefined();
    expect(block).toMatch(/animation:\s*none/);
  });

  test('createOverlay inline styles no longer set opacity, transform or fontSize', () => {
    const assign = overlayJs.match(/Object\.assign\(shadowHost\.style,\s*\{([\s\S]*?)\}\);/);
    expect(assign).not.toBeNull();
    expect(assign[1]).not.toMatch(/\bopacity\b/);
    expect(assign[1]).not.toMatch(/\btransform\b/);
    expect(assign[1]).not.toMatch(/\bfontSize\b/);
    expect(assign[1]).toMatch(/position:\s*'fixed'/);
    expect(assign[1]).toMatch(/backgroundColor/);
  });
});

describe('overlay.css units and layout (C)', () => {
  test('no rem units remain', () => {
    expect(css).not.toMatch(/\d(\.\d+)?rem\b/);
  });

  test('font sizes are px values from the allowed scale', () => {
    const sizes = [...css.matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1].trim());
    // 28px is the modal close glyph (not body text); it predates this change.
    const allowed = /^(var\(--font-size-[a-z]+\)|(10|12|14|16|20|24|28)px)$/;
    expect(sizes.filter((s) => !allowed.test(s))).toEqual([]);
  });

  test('results area grows and scrolls instead of a viewport cap', () => {
    const body = ruleBody(css, '.scanner-overlay__results');
    expect(declValue(body, 'flex')).toBe('1 1 0');
    expect(declValue(body, 'min-height')).toBe('120px');
    expect(declValue(body, 'overflow-y')).toBe('auto');
    expect(body).not.toMatch(/max-height/);
  });
});

describe('overlay.css contrast (F)', () => {
  const bg = OVERLAY_WORST_CASE_BG;

  test('finding location drops opacity and uses a light grey that passes 4.5:1', () => {
    const body = ruleBody(css, '.scanner-overlay__results>details .finding-location');
    expect(body).not.toMatch(/opacity/);
    expect(contrastRatio(resolveVar(css, declValue(body, 'color')), bg)).toBeGreaterThanOrEqual(4.5);
  });

  test('occurrence text colour in overlay.js passes 4.5:1', () => {
    const color = overlayJs.match(/occurrencesContainer\.style\.cssText\s*=\s*"[^"]*color:\s*(#[0-9a-fA-F]{3,6})/);
    expect(color).not.toBeNull();
    expect(contrastRatio(color[1], bg)).toBeGreaterThanOrEqual(4.5);
  });

  test('live scan badge text is dark on the green background', () => {
    const body = ruleBody(css, '#scan-status.live-scan');
    const fg = resolveVar(css, declValue(body, 'color'));
    const bgColour = resolveVar(css, declValue(body, 'background-color'));
    expect(fg).toBeDefined();
    expect(contrastRatio(fg, bgColour)).toBeGreaterThanOrEqual(4.5);
  });

  test('.btn--secondary:hover text passes 4.5:1 on its hover background', () => {
    const body = ruleBody(css, '.btn--secondary:hover');
    const fg = resolveVar(css, declValue(body, 'color'));
    expect(fg).toBeDefined();
    expect(contrastRatio(fg, resolveVar(css, declValue(body, 'background-color')))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('overlay.css cleanup (H)', () => {
  test('sticky summary declares width once', () => {
    const body = ruleBody(css, '.scanner-overlay__results>details>summary');
    expect(body.match(/(?:^|[;\s{])width\s*:/g)).toHaveLength(1);
  });

  test('unused .summary-content and .highlight rules are removed', () => {
    expect(css).not.toMatch(/summary-content/);
    expect(css).not.toMatch(/\.highlight\b/);
  });

  test('no selector is declared twice with identical text at the same level', () => {
    const rules = parseRules(css).filter((r) => r.media === null).map((r) => r.selector);
    const dupes = rules.filter((s, i) => rules.indexOf(s) !== i);
    expect(dupes).toEqual([]);
  });
});

describe('overlay.css shared buttons and modals (I)', () => {
  test('.btn family is unscoped so modal buttons get the same styling', () => {
    const selectors = parseRules(css).map((r) => r.selector);
    for (const sel of ['.btn', '.btn--primary', '.btn--primary:disabled', '.btn--primary:hover:not(:disabled)']) {
      expect(selectors).toContain(sel);
    }
    expect(selectors.filter((s) => s.startsWith('.scanner .btn'))).toEqual([]);
  });

  test('.btn--copy keeps its own look inside the source viewer', () => {
    expect(ruleBody(css, '.modal-content-source-viewer .btn--copy')).toBeDefined();
  });

  test('narrow screens stack the source viewer and wrap the header', () => {
    const q = '(max-width: 768px)';
    expect(declValue(ruleBody(css, '.modal-content-source-viewer .source-viewer', q) || '', 'flex-direction')).toBe('column');
    expect(ruleBody(css, '.modal-content-source-viewer .file-browser', q)).toMatch(/width:\s*100%/);
    expect(ruleBody(css, '.modal-content-source-viewer .file-browser', q)).toMatch(/max-height/);
    expect(declValue(ruleBody(css, '.modal-content-source-viewer .code-header', q) || '', 'flex-wrap')).toBe('wrap');
    expect(ruleBody(css, '.modal-content-source-viewer .button-group', q)).toBeDefined();
    expect(declValue(ruleBody(css, '.modal-content', q) || '', 'width')).toBe('95%');
    expect(declValue(ruleBody(css, '.modal-content-source-viewer', q) || '', 'width')).toBe('95%');
  });

  test('context modal pre scrolls with a max-height', () => {
    const body = ruleBody(css, '.modal-content pre');
    expect(body).toMatch(/max-height/);
    expect(declValue(body, 'overflow')).toMatch(/auto|scroll/);
  });

  test('visible focus ring for overlay controls', () => {
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline/);
  });
});

describe('overlay.css keeps the previously rendered sizes', () => {
  test(':host base font stays at the 16px users saw (old inline style)', () => {
    expect(css).toMatch(/--font-size-base:\s*16px/);
  });

  test('section Copy button does not override the responsive .btn size', () => {
    const body = ruleBody(css, '.scanner-overlay__results>details>summary .btn--copy-section');
    expect(declValue(body, 'padding')).toBeUndefined();
  });

  test.each(['.modal-content', '.modal-content-source-viewer'])('%s counts padding inside its width on narrow screens only', (selector) => {
    expect(declValue(ruleBody(css, selector, '(max-width: 768px)'), 'box-sizing')).toBe('border-box');
    expect(declValue(ruleBody(css, selector), 'box-sizing')).toBeUndefined();
  });
});

describe('source viewer on small screens keeps the code pane usable', () => {
  const narrow = '(max-width: 768px)';
  test('code pane has a usable fixed base height', () => {
    const body = ruleBody(css, '.modal-content-source-viewer .code-viewer', narrow);
    expect(declValue(body, 'height')).toBe('180px');
  });
  test('modal scrolls instead of clipping when the screen is very short', () => {
    const body = ruleBody(css, '.modal-content-source-viewer', narrow);
    expect(declValue(body, 'overflow-y')).toBe('auto');
  });
});
