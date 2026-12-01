'use strict';
// Procedural product pictures: a soft gradient, a few shapes and a category glyph, all from the product's seed.
const PALETTES = [
  ['#fde2e4', '#d0336c', '#3a0d1f'], ['#e3f2fd', '#1e6fd9', '#0b2545'], ['#e8f5e9', '#2e7d4f', '#123524'],
  ['#fff4e0', '#e07a1f', '#4a2508'], ['#f3e8ff', '#7c4dcc', '#251040'], ['#e0f7f4', '#13897a', '#073b35'],
  ['#fdf6d8', '#b58a00', '#3d2e00'], ['#eceff1', '#455a64', '#1c262b'],
];
const GLYPHS = {
  home: 'M30 70 L50 48 L70 70 L70 92 L30 92 Z', kitchen: 'M34 56 h32 v8 a16 16 0 0 1 -32 0 Z M66 60 h6',
  audio: 'M30 62 a20 20 0 0 1 40 0 v16 h-8 v-16 a12 12 0 0 0 -24 0 v16 h-8 Z', computing: 'M28 52 h44 v28 h-44 Z M22 84 h56',
  cameras: 'M28 58 h44 v28 h-44 Z M42 52 h16 v6 h-16 Z', outdoors: 'M50 46 L76 88 H24 Z', fitness: 'M24 66 h52 M30 58 v16 M70 58 v16',
  garden: 'M50 90 V60 M50 62 C40 50 30 56 32 66 M50 66 C60 54 70 60 68 70', toys: 'M34 54 h14 v14 h-14 Z M52 54 h14 v14 h-14 Z M43 70 h14 v14 h-14 Z',
  office: 'M30 56 h40 v32 h-40 Z M38 56 v-6 h24 v6', software: 'M36 56 L26 68 L36 80 M64 56 L74 68 L64 80 M54 52 L46 84',
  'gift-cards': 'M26 58 h48 v28 h-48 Z M50 58 v28 M26 70 h48',
};

function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return ((s >>> 0) % 10000) / 10000;
  };
}

function svg(product, size = 'card') {
  const art = product.art || { seed: 1, palette: 0 };
  const [bg, accent, ink] = PALETTES[art.palette % PALETTES.length];
  const r = rng(art.seed);
  const shapes = [];
  for (let i = 0; i < 4; i += 1) {
    const cx = Math.round(r() * 100); const cy = Math.round(r() * 100); const rad = 10 + Math.round(r() * 26);
    shapes.push(`<circle cx="${cx}" cy="${cy}" r="${rad}" fill="${accent}" opacity="${(0.08 + r() * 0.14).toFixed(2)}"/>`);
  }
  const glyph = GLYPHS[product.categoryId] || GLYPHS.home;
  const w = size === 'hero' ? 640 : 320;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${w}" height="${w}" role="img" aria-label="">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg}"/><stop offset="1" stop-color="#ffffff"/></linearGradient></defs>`
    + `<rect width="100" height="100" fill="url(#g)"/>${shapes.join('')}`
    + `<path d="${glyph}" fill="none" stroke="${ink}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/>`
    + '</svg>';
}

module.exports = { svg };
