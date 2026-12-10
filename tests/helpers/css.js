/**
 * Minimal CSS rule parser for structural assertions in tests.
 * Returns a flat list of style rules, each tagged with the @media query
 * (if any) it was declared inside. Good enough for the stylesheets in this repo.
 * @param {string} css
 * @returns {Array<{selector: string, body: string, media: string|null}>}
 */
export function parseRules(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];

  function walk(text, media) {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open === -1) break;
      const prelude = text.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < text.length && depth > 0) {
        if (text[j] === '{') depth++;
        else if (text[j] === '}') depth--;
        j++;
      }
      const inner = text.slice(open + 1, j - 1);
      if (prelude.startsWith('@media')) {
        walk(inner, prelude.replace(/^@media\s*/, ''));
      } else if (!prelude.startsWith('@')) {
        rules.push({ selector: prelude.replace(/\s+/g, ' '), body: inner, media });
      }
      i = j;
    }
  }

  walk(clean, null);
  return rules;
}

/**
 * Returns the declaration block of the first top-level rule whose selector list
 * matches exactly (whitespace-normalised).
 * @param {string} css
 * @param {string} selector
 * @param {string|null} [media=null] - Required @media query text, or null for top level.
 * @returns {string|undefined}
 */
export function ruleBody(css, selector, media = null) {
  const wanted = selector.replace(/\s+/g, ' ').trim();
  return parseRules(css).find((r) => r.selector === wanted && r.media === media)?.body;
}

/**
 * Reads a declaration value, e.g. declValue('color: #fff; font-size: 12px', 'font-size') === '12px'.
 * @param {string} body
 * @param {string} prop
 * @returns {string|undefined}
 */
export function declValue(body, prop) {
  const matches = [...body.matchAll(new RegExp(`(?:^|[;\\s{])${prop}\\s*:\\s*([^;]+)`, 'g'))];
  return matches.length ? matches[matches.length - 1][1].trim() : undefined;
}

/**
 * Resolves a single var(--name) reference to its declared value in the given CSS.
 * Non-var values are returned unchanged.
 * @param {string} css
 * @param {string|undefined} value
 * @returns {string|undefined}
 */
export function resolveVar(css, value) {
  if (!value) return value;
  const m = value.match(/^var\(\s*(--[\w-]+)\s*\)$/);
  if (!m) return value;
  const decl = new RegExp(`${m[1]}\\s*:\\s*([^;]+);`).exec(css);
  return decl ? decl[1].replace(/!important/, '').trim() : undefined;
}
