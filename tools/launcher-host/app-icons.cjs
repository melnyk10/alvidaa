#!/usr/bin/env node
'use strict';
/* Owner-supplied app icons, matched by the app name the TV reports.
 *
 * The TV's cached icons are often small or padded and look soft on a 170px
 * tile. PNGs dropped into app-icons/ replace them at build time, drawn on the
 * same glass as the input tiles; an app with no file keeps the TV's icon. The
 * folder is git-ignored: brand logos are not ours to publish, the same reason
 * device-art.cjs ships silhouettes.
 *
 * 340x340 PNGs (twice the tile, so a 1080p UI halves them evenly and a 4K one
 * maps 1:1): a white symbol on a transparent background.
 */
const fs = require('node:fs');
const path = require('node:path');

const ICON_DIR = path.join(__dirname, 'app-icons');

// Tested against the lowercased, trimmed app name, first match wins. The TV's
// own apps are anchored so "Plex Media Server" never reads as Media.
const RULES = [
  [/netflix/, 'netflix'],
  [/youtube(?!\s*(kids|music))/, 'youtube'],
  [/\bplex\b/, 'plex'],
  [/twitch/, 'twitch'],
  [/spotify/, 'spotify'],
  [/\bufc\b/, 'ufc'],
  [/apple\s*tv/, 'apple-tv'],
  [/^(my\s*)?media(\s*player)?$/, 'media'],
  [/^(tv\s*|web\s*)?browser$/, 'browser'],
  [/^(vidaa\s*)?(app\s*store|appstore|store)(\s*\(vidaa\))?$/, 'app-store']
];

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function iconFor(name) {
  const label = String(name || '').trim().toLowerCase();
  if (!label) return null;
  for (const [pattern, id] of RULES) if (pattern.test(label)) return id;
  return null;
}

// { rules: [[regexSource, id]], icons: { id: dataUri } } for the files present,
// or null when the folder holds none.
function bundle(dir = ICON_DIR) {
  const icons = {};
  for (const id of new Set(RULES.map(rule => rule[1]))) {
    const file = path.join(dir, id + '.png');
    if (!fs.existsSync(file)) continue;
    const bytes = fs.readFileSync(file);
    if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
      throw new Error(file + ' is not a PNG (Cobalt paints PNG data URIs only)');
    }
    icons[id] = 'data:image/png;base64,' + bytes.toString('base64');
  }
  if (!Object.keys(icons).length) return null;
  return {
    rules: RULES.filter(rule => icons[rule[1]]).map(rule => [rule[0].source, rule[1]]),
    icons
  };
}

module.exports = { RULES, ICON_DIR, iconFor, bundle };

if (require.main === module) {
  const table = bundle();
  if (!table) console.log('no app icons in ' + ICON_DIR);
  else for (const [id, uri] of Object.entries(table.icons)) {
    console.log(id + ': ' + Math.round(uri.length * 3 / 4 / 1024) + ' KB');
  }
}
