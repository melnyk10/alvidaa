'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const snowArt = require('./snow-art.cjs');

// Minimal decoder for the encoder's own output: RGBA, filter type 0 rows.
function decode(png) {
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let at = 8, width = 0, height = 0;
  const idat = [];
  while (at < png.length) {
    const len = png.readUInt32BE(at), type = png.toString('ascii', at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + len);
    assert.equal(png.readUInt32BE(at + 8 + len), zlib.crc32(png.subarray(at + 4, at + 8 + len)) >>> 0, type + ' crc');
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); assert.equal(data[9], 6, 'RGBA'); }
    if (type === 'IDAT') idat.push(data);
    at += 12 + len;
  }
  const rows = zlib.inflateSync(Buffer.concat(idat));
  const alpha = (x, y) => {
    assert.equal(rows[y * (width * 4 + 1)], 0, 'filter none');
    return rows[y * (width * 4 + 1) + 1 + x * 4 + 3];
  };
  return { width, height, alpha };
}

test('the layer is a valid RGBA PNG at twice its 1080p tile, flakes solid at their alpha', () => {
  const uris = snowArt.bundle();
  assert.deepEqual(Object.keys(uris), ['snow']);
  assert.equal(snowArt.LAYERS.snow.flakes.length, 55);
  for (const [key, layer] of Object.entries(snowArt.LAYERS)) {
    assert.match(uris[key], /^data:image\/png;base64,/);
    const img = decode(Buffer.from(uris[key].split(',')[1], 'base64'));
    const size = layer.tile * snowArt.SCALE;
    assert.equal(img.width, size, key);
    assert.equal(img.height, size, key);
    for (const [fx, fy, , alpha] of layer.flakes) {
      assert.equal(img.alpha(Math.floor(fx * size), Math.floor(fy * size)), Math.round(alpha * 255),
        key + ' flake centre');
    }
    assert.ok(uris[key].length < 32000, key + ' stays under ~24 KB');
  }
});

test('a flake on the edge wraps to the far side, so the repeat has no seam', () => {
  const img = decode(snowArt.tilePng({ tile: 20, flakes: [[0, 0.5, 2, 1]] }));
  assert.ok(img.alpha(0, 20) > 0, 'left edge');
  assert.ok(img.alpha(39, 20) > 0, 'the same flake continues on the right edge');
  assert.equal(img.alpha(20, 20), 0, 'the middle stays clear');
});
