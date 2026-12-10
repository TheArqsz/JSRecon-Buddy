/** Minimal flat rule parser; each rule is tagged with its @media query. Covers this repo's stylesheets only. */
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

/** Declaration block of the first rule whose selector matches exactly; top level unless `media` is given. */
export function ruleBody(css, selector, media = null) {
  const wanted = selector.replace(/\s+/g, ' ').trim();
  return parseRules(css).find((r) => r.selector === wanted && r.media === media)?.body;
}

/** Last declared value of a property in a declaration block. */
export function declValue(body, prop) {
  const matches = [...body.matchAll(new RegExp(`(?:^|[;\\s{])${prop}\\s*:\\s*([^;]+)`, 'g'))];
  return matches.length ? matches[matches.length - 1][1].trim() : undefined;
}

/** Resolves var(--name) to its declared value; non-var values pass through unchanged. */
export function resolveVar(css, value) {
  if (!value) return value;
  const m = value.match(/^var\(\s*(--[\w-]+)\s*\)$/);
  if (!m) return value;
  const decl = new RegExp(`${m[1]}\\s*:\\s*([^;]+);`).exec(css);
  return decl ? decl[1].replace(/!important/, '').trim() : undefined;
}
