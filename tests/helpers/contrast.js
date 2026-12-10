/**
 * WCAG contrast helpers for tests. Colours are parsed from source text so the
 * tests check the values the stylesheets actually declare.
 */

/**
 * @param {string} value - '#rgb', '#rrggbb', 'rgb(r, g, b)' or 'rgba(r, g, b, a)'.
 * @returns {{r:number,g:number,b:number,a:number}}
 */
export function parseColor(value) {
  const v = value.trim().toLowerCase();
  if (v.startsWith('#')) {
    let hex = v.slice(1);
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
      a: 1,
    };
  }
  const m = v.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/);
  if (!m) throw new Error(`Unsupported colour: ${value}`);
  return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
}

/**
 * Alpha-composites a colour over an opaque background.
 * @param {{r,g,b,a}} fg
 * @param {{r,g,b}} bg
 */
export function composite(fg, bg) {
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  };
}

function channel(c) {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/** WCAG relative luminance. */
export function luminance(color) {
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

/**
 * WCAG contrast ratio between a foreground and an opaque background.
 * A translucent foreground is composited over the background first.
 * @param {string|object} fg
 * @param {string|object} bg
 * @returns {number}
 */
export function contrastRatio(fg, bg) {
  const background = typeof bg === 'string' ? parseColor(bg) : bg;
  const foreground = composite(typeof fg === 'string' ? parseColor(fg) : fg, background);
  const l1 = luminance(foreground);
  const l2 = luminance(background);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Worst-case page background behind the overlay: the overlay's
 * rgba(0,0,0,0.92) composited over a white page.
 */
export const OVERLAY_WORST_CASE_BG = composite(parseColor('rgba(0, 0, 0, 0.92)'), { r: 255, g: 255, b: 255 });
