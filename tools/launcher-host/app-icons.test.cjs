'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const appIcons = require('./app-icons.cjs');

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

function tempDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-icons-'));
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), bytes);
  return dir;
}

test('brand names match anywhere, the TV apps only as the whole name', () => {
  assert.equal(appIcons.iconFor('Netflix'), 'netflix');
  assert.equal(appIcons.iconFor('  YouTube '), 'youtube');
  assert.equal(appIcons.iconFor('YouTube Kids'), null);
  assert.equal(appIcons.iconFor('YouTube Music'), null);
  assert.equal(appIcons.iconFor('Plex'), 'plex');
  assert.equal(appIcons.iconFor('Plex Media Server'), 'plex');
  assert.equal(appIcons.iconFor('Twitch'), 'twitch');
  assert.equal(appIcons.iconFor('Spotify Music'), 'spotify');
  assert.equal(appIcons.iconFor('Media'), 'media');
  assert.equal(appIcons.iconFor('Media Player'), 'media');
  assert.equal(appIcons.iconFor('Social Media Hub'), null);
  assert.equal(appIcons.iconFor('TV Browser'), 'browser');
  assert.equal(appIcons.iconFor('Browser'), 'browser');
  assert.equal(appIcons.iconFor('Old browser home'), null);
  assert.equal(appIcons.iconFor('App Store'), 'app-store');
  assert.equal(appIcons.iconFor('VIDAA Store'), 'app-store');
  assert.equal(appIcons.iconFor('VIDAA App Store'), 'app-store');
  assert.equal(appIcons.iconFor('App Store (VIDAA)'), 'app-store');
  assert.equal(appIcons.iconFor('Store'), 'app-store');
  assert.equal(appIcons.iconFor('Play Store Games'), null);
  assert.equal(appIcons.iconFor('UFC'), 'ufc');
  assert.equal(appIcons.iconFor('UFC Fight Pass'), 'ufc');
  assert.equal(appIcons.iconFor('Apple TV'), 'apple-tv');
  assert.equal(appIcons.iconFor('AppleTV+'), 'apple-tv');
  assert.equal(appIcons.iconFor('Kodi'), null);
  assert.equal(appIcons.iconFor(''), null);
});

test('bundle bakes only the icons present, with only their rules', () => {
  const dir = tempDir({ 'netflix.png': PNG, 'media.png': PNG, 'unrelated.png': PNG });
  const table = appIcons.bundle(dir);
  assert.deepEqual(Object.keys(table.icons).sort(), ['media', 'netflix']);
  assert.ok(table.icons.netflix.startsWith('data:image/png;base64,'));
  assert.deepEqual(table.rules.map(rule => rule[1]), ['netflix', 'media']);
  assert.ok(table.rules.every(([source]) => typeof source === 'string' && new RegExp(source)));
});

test('an empty folder bakes nothing and a non-PNG stops the build', () => {
  assert.equal(appIcons.bundle(tempDir({})), null);
  assert.equal(appIcons.bundle(path.join(os.tmpdir(), 'no-such-app-icons-dir')), null);
  assert.throws(() => appIcons.bundle(tempDir({ 'youtube.png': Buffer.from('<svg/>') })), /not a PNG/);
});
