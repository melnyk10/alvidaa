#!/usr/bin/env node
'use strict';
/* The snow tile for the falling-snow layer, baked as a PNG data URI.
 *
 * The flakes have to be an image. Cobalt paints a gradient background as one
 * rectangle over the whole box and ignores background-size, -position and
 * -repeat for it (cobalt/layout/used_style.cc, VisitRadialGradient), so a
 * tiled radial-gradient pattern draws its flakes once, in the top-left
 * corner. url() backgrounds do repeat (VisitAbsoluteURL).
 *
 * The tile is drawn at twice its 1080p size so a 4K UI stays sharp. Flake
 * x/y are fractions of the tile, r is the solid radius in 1080p px, a the
 * opacity; the edge fades over FADE px. Flakes near an edge wrap, so the
 * repeat has no seam. Small faint flakes and a few large bright ones stand
 * in for depth, since one layer cannot fall at several speeds.
 */
const zlib = require('node:zlib');

const SCALE = 2;
const FADE = 1.5;
const TILE = 540;

// Fixed seed, so every build bakes the same tile.
function scatter() {
  let seed = 0x5eed;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const flakes = [];
  // [count, smallest r, largest r, opacity], far to near.
  for (const [count, r0, r1, a] of [[36, 1.2, 1.6, 0.45], [14, 2.0, 2.6, 0.65], [5, 3.2, 4.2, 0.85]]) {
    for (let placed = 0; placed < count;) {
      const x = rand(), y = rand(), r = r0 + rand() * (r1 - r0);
      // Keep flakes 24px apart (wrapping), so none merge into a blob.
      const clear = flakes.every(([fx, fy]) => {
        const dx = Math.min(Math.abs(fx - x), 1 - Math.abs(fx - x)) * TILE;
        const dy = Math.min(Math.abs(fy - y), 1 - Math.abs(fy - y)) * TILE;
        return Math.hypot(dx, dy) >= 24;
      });
      if (clear) { flakes.push([+x.toFixed(4), +y.toFixed(4), +r.toFixed(2), a]); placed++; }
    }
  }
  return flakes;
}

const LAYERS = { snow: { tile: TILE, flakes: scatter() } };

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

// Straight (not premultiplied) 8-bit RGBA, one filter byte (none) per row.
function encodePng(width, height, rgba) {
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function tilePng(layer) {
  const size = layer.tile * SCALE;
  const rgba = Buffer.alloc(size * size * 4);
  for (const [fx, fy, r, alpha] of layer.flakes) {
    const cx = fx * size, cy = fy * size;
    const solid = r * SCALE, edge = (r + FADE) * SCALE;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const x0 = Math.max(0, Math.floor(cx + ox - edge)), x1 = Math.min(size - 1, Math.ceil(cx + ox + edge));
        const y0 = Math.max(0, Math.floor(cy + oy - edge)), y1 = Math.min(size - 1, Math.ceil(cy + oy + edge));
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const d = Math.hypot(x + 0.5 - (cx + ox), y + 0.5 - (cy + oy));
            const cover = d <= solid ? 1 : Math.max(0, (edge - d) / (edge - solid));
            const a = Math.round(cover * alpha * 255);
            const i = (y * size + x) * 4;
            if (a > rgba[i + 3]) {
              rgba[i] = rgba[i + 1] = rgba[i + 2] = 255;
              rgba[i + 3] = a;
            }
          }
        }
      }
    }
  }
  return encodePng(size, size, rgba);
}

// { snow: dataUri }, keyed like the component's layers.
function bundle() {
  const out = {};
  for (const [key, layer] of Object.entries(LAYERS)) {
    out[key] = 'data:image/png;base64,' + tilePng(layer).toString('base64');
  }
  return out;
}

module.exports = { LAYERS, SCALE, tilePng, bundle };

if (require.main === module) {
  for (const [key, uri] of Object.entries(bundle())) {
    console.log(key + ': ' + Math.round(uri.length * 3 / 4 / 1024 * 10) / 10 + ' KB');
  }
}
