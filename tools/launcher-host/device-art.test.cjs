'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { artForName, dataUriFor, ART_DIR, FALLBACK } = require('./device-art.cjs');

const ICONS = fs.readdirSync(ART_DIR).filter(f => f.endsWith('.svg'));

test('every vendored icon parses as SVG and carries the ISC notice', () => {
  assert.ok(ICONS.length >= 8, 'the documented icon set is vendored, found: ' + ICONS.join(', '));
  for (const file of ICONS) {
    const svg = fs.readFileSync(path.join(ART_DIR, file), 'utf8');
    const first = svg.split('\n')[0];
    assert.match(first, /^<!-- @license lucide-static v\d+\.\d+\.\d+ - ISC -->$/,
      file + ': the vendored licence comment must be the first line, verbatim');
    // Structural parse: the licence comment, then one svg element with the
    // Lucide geometry attributes, balanced, no unresolvable colour in it.
    assert.match(svg, /^<!-- @license[\s\S]*<svg[\s\S]*<\/svg>\n?$/, file + ': not an svg document');
    assert.match(svg, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, file + ': missing xmlns');
    assert.match(svg, /viewBox="0 0 24 24"/, file + ': missing the 24x24 viewBox');
    assert.doesNotMatch(svg, /currentColor/, file + ': currentColor does not resolve in an <img>');
    assert.match(svg, /stroke="#94a3b8"/, file + ': the baked slate stroke is missing');
    assert.doesNotMatch(svg, /<script/i, file + ': an icon must not carry script');
  }
});

test('artForName maps each documented keyword group to the right silhouette', () => {
  const cases = [
    ['Nintendo Switch', 'gamepad-2'], ['switch', 'gamepad-2'],
    ['PlayStation 5', 'gamepad-2'], ['PS5', 'gamepad-2'], ['PS4', 'gamepad-2'],
    ['Xbox Series X', 'gamepad-2'], ['Wireless Controller', 'gamepad-2'],
    ['Apple TV', 'cast'], ['appletv', 'cast'], ['Chromecast', 'cast'],
    ['Fire TV Stick', 'cast'], ['roku', 'cast'], ['Streaming Stick', 'cast'],
    ['Steam Machine', 'cpu'], ['steam link', 'cpu'], ['Mini PC', 'cpu'],
    ['Desktop', 'cpu'], ['Home Computer', 'cpu'], ['PC', 'cpu'],
    ['Blu-ray Player', 'disc'], ['bluray', 'disc'], ['DVD', 'disc'],
    ['Disc Reader', 'disc'], ['media player', 'disc'],
    ['USB Drive', 'usb'], ['tv stick', 'usb'], ['dongle', 'usb'],
    ['Monitor', 'monitor'], ['Second Display', 'monitor'],
    ['TV', 'tv'], ['Television', 'tv'], ['Antenna', 'tv'], ['Cable box', 'tv'],
    ['Satellite', 'tv'], ['Tuner', 'tv']
  ];
  for (const [name, icon] of cases) {
    assert.equal(artForName(name).icon, icon,
      JSON.stringify(name) + ' must map to ' + icon);
  }
  // Matching is case-insensitive on the name exactly as reported.
  assert.equal(artForName('  PlayStation 5  ').icon, 'gamepad-2', 'trimmed');
  assert.equal(artForName('PLAYSTATION 5').icon, 'gamepad-2', 'upper-cased input');
});

test('"fire tv" and "apple tv" hit cast before the bare tv keyword', () => {
  // These two are the ones that will break when someone reorders the rules.
  assert.equal(artForName('fire tv').icon, 'cast');
  assert.equal(artForName('apple tv').icon, 'cast');
  assert.notEqual(artForName('fire tv').icon, 'tv');
  assert.notEqual(artForName('apple tv').icon, 'tv');
  // ...while the tuner itself still gets the tv silhouette, and the cast
  // group owns "fire stick" before the usb group's bare "stick" could.
  assert.equal(artForName('tv').icon, 'tv');
  assert.equal(artForName('cable').icon, 'tv');
  assert.equal(artForName('Fire Stick').icon, 'cast');
});

test('an unknown name falls back to box; an empty name is null', () => {
  assert.equal(artForName('HDMI-7??').icon, FALLBACK);
  assert.equal(artForName('something unheard of').icon, 'box');
  assert.ok(artForName('something unheard of').svg.length > 0);
  for (const empty of ['', '   ', null, undefined]) {
    assert.equal(artForName(empty), null, JSON.stringify(String(empty)));
  }
});

test('dataUriFor produces a base64 SVG data URI that round-trips, coloured, script-free', () => {
  const uri = dataUriFor('PlayStation 5');
  assert.match(uri, /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/,
    'the allowlist only accepts the base64 form');
  const decoded = Buffer.from(uri.split(',')[1], 'base64').toString('utf8');
  assert.equal(decoded, artForName('PlayStation 5').svg, 'decodes back to the same SVG');
  assert.match(decoded, /stroke="#94a3b8"/, 'a literal colour is baked in');
  assert.doesNotMatch(decoded, /currentColor/, 'currentColor never reaches the img');
  assert.doesNotMatch(decoded, /<script/i, 'no script can ride in an icon');
  assert.equal(dataUriFor(''), null, 'an empty name has no URI, like artForName');
});

test('input symbols: the committed set is baked as 340px PNGs, brand marks only when present', () => {
  const { bundle, SYMBOL_DIR } = require('./device-art.cjs');
  const b = bundle();
  const committed = ['tv', 'hdmi', 'xbox', 'pc', 'usb', 'disc', 'audio', 'av', 'screen-share'];
  for (const id of committed) {
    const buf = Buffer.from(String(b.symbols[id]).split(',')[1] || '', 'base64');
    assert.equal(buf.readUInt32BE(0), 0x89504e47, id + ' is a PNG');
    assert.equal(buf.readUInt32BE(16), 340, id + ' width');
    assert.equal(buf.readUInt32BE(20), 340, id + ' height');
  }
  assert.deepEqual(Object.keys(b.doorSymbols).sort(), ['launcher', 'settings']);
  assert.deepEqual(b.symbolRules, [['steam', 'steam'], ['airplay', 'airplay']]);
  const brands = path.join(SYMBOL_DIR, 'brands');
  for (const id of ['ps5', 'switch', 'steam', 'airplay', 'fire-tv', 'apple-tv']) {
    assert.equal(Boolean(b.symbols[id]), fs.existsSync(path.join(brands, id + '.png')), id + ' follows the private folder');
  }
});

test('raster hardware & door PNG assets exist, are valid PNGs, and map living-room names', () => {
  const { pngForName, bundle, PNG_DIR, DOORS } = require('./device-art.cjs');
  const pngs = fs.readdirSync(PNG_DIR).filter(f => f.endsWith('.png'));
  assert.ok(pngs.length >= 16, 'expected 13 hardware + 3 door PNGs, got ' + pngs.length);
  for (const file of pngs) {
    const buf = fs.readFileSync(path.join(PNG_DIR, file));
    assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      file + ': valid PNG signature');
  }
  const cases = [
    ['PlayStation 5', 'ps5'], ['PS5', 'ps5'], ['PlayStation 4', 'ps5'], ['PS3', 'ps5'],
    ['Nintendo Switch', 'switch'],
    ['Xbox Series X', 'xbox'],
    ['Apple TV', 'apple-tv'], ['AirPlay', 'apple-tv'],
    ['Fire TV Stick', 'fire-tv'], ['FireTV', 'fire-tv'], ['Amazon Fire', 'fire-tv'], ['AFTMM', 'fire-tv'], ['Chromecast', 'fire-tv'],
    ['Screen Sharing', 'screen-share'], ['Miracast', 'screen-share'],
    ['Music Sharing', 'audio'], ['Bluetooth Speaker', 'audio'], ['eARC Soundbar', 'audio'],
    ['Steam Machine', 'pc'], ['Mini PC', 'pc'],
    ['Blu-ray Player', 'disc'],
    ['USB Drive', 'usb'], ['Media', 'usb'],
    ['AV', 'av'], ['AVS', 'av'],
    ['TV Channels▶', 'tv'], ['TV', 'tv'],
    ['HDMI6', 'hdmi'], ['HDMI2', 'hdmi']
  ];
  for (const [name, expected] of cases) {
    const hit = pngForName(name);
    assert.ok(hit, name + ': should resolve a PNG asset');
    assert.equal(hit.asset, expected, name + ' -> ' + expected);
    assert.match(hit.dataUri, /^data:image\/png;base64,/);
  }
  const b = bundle();
  for (const kind of Object.keys(DOORS)) {
    assert.match(b.doors[kind], /^data:image\/png;base64,/, 'door ' + kind + ' bundled as PNG');
  }
});
