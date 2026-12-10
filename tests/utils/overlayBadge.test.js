import { describe, test, expect } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { getHttpMethodBadgeStyle } from '../../src/utils/overlayUtils.js';
import { contrastRatio, OVERLAY_WORST_CASE_BG } from '../helpers/contrast.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const overlayJs = fs.readFileSync(path.join(ROOT, 'src/overlay/overlay.js'), 'utf8');

describe('HTTP method badge colours (F)', () => {
  test.each(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS', 'TRACE'])(
    '%s badge passes 4.5:1 on its own background',
    (method) => {
      const { background, color } = getHttpMethodBadgeStyle(method);
      expect(background).toMatch(/^#[0-9a-f]{6}$/i);
      expect(contrastRatio(color, background)).toBeGreaterThanOrEqual(4.5);
    },
  );

  test('unknown or missing method still gets a readable badge', () => {
    for (const method of ['FOO', '', undefined]) {
      const { background, color } = getHttpMethodBadgeStyle(method);
      expect(contrastRatio(color, background)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('overlay.js renders badges through the exported helper', () => {
    expect(overlayJs).toMatch(/getHttpMethodBadgeStyle\(httpMethod\)/);
    expect(overlayJs).not.toMatch(/const methodColors = \{/);
  });
});

describe('inline colours in overlay.js (F)', () => {
  test('every hard-coded text colour passes 4.5:1 on the worst-case overlay background', () => {
    const colours = [...overlayJs.matchAll(/(?:style\.color\s*=\s*|color:\s*)'(#[0-9a-fA-F]{6})'/g)].map((m) => m[1]);
    const cssText = [...overlayJs.matchAll(/color:\s*(#[0-9a-fA-F]{3,6})/g)].map((m) => m[1]);
    const all = [...new Set([...colours, ...cssText])];
    expect(all.length).toBeGreaterThan(0);
    const failing = all.filter((c) => contrastRatio(c, OVERLAY_WORST_CASE_BG) < 4.5);
    expect(failing).toEqual([]);
  });
});
