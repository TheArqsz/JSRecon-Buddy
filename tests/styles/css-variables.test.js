import { describe, test, expect } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const STYLESHEETS = [
  'src/overlay/overlay.css',
  'src/popup/popup.css',
  'src/options/options.css',
];

/**
 * Collects every custom property referenced through var(--name[, fallback]).
 * Fallbacks count as a reference only when they are absent; a var() with a
 * fallback is still a reference that must resolve or be intentionally covered.
 */
function referencedVars(css) {
  const names = new Set();
  for (const match of css.matchAll(/var\(\s*(--[a-zA-Z0-9-]+)/g)) {
    names.add(match[1]);
  }
  return names;
}

function definedVars(css) {
  const names = new Set();
  for (const match of css.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)) {
    names.add(match[1]);
  }
  return names;
}

describe('stylesheet custom properties', () => {
  for (const file of STYLESHEETS) {
    test(`every var(--x) used in ${file} is defined in that same file`, () => {
      const css = fs.readFileSync(path.join(ROOT, file), 'utf8');
      const defined = definedVars(css);
      const undefinedVars = [...referencedVars(css)].filter((name) => !defined.has(name));

      expect(undefinedVars).toEqual([]);
    });
  }
});
