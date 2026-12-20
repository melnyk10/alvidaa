#!/usr/bin/env node
'use strict';
/* push-media — copy a backdrop video onto the TV for the native player.
 *
 *   node tools/launcher-host/push-media.cjs <clip.mp4> --host <tv-ip>
 *       [--port 8008] [--key <path>] [--via <ssh-host>]
 *       [--channel /APPS/pkgs/tv.vidaa.app.operationui/CHA] [--dry-run]
 *
 * The clip goes to /var/local/alvidaa/media (writable ext4), and
 * <channel>/media links there so the player can read it beside the stock
 * operation-ui files. The script prints the file:// URL to pass to
 * native-install.cjs --video-wallpaper.
 *
 * Before any write it:
 *   - checks every target path against never-touch.json;
 *   - measures free space on /var/local and refuses unless the clip plus a
 *     64 MiB reserve fits. The TV has no df or stat, so free blocks come from
 *     /proc/fs/ext4/<dev>/mb_groups, and the block size from the partition
 *     size and group count (an ext4 group holds 8 x blocksize blocks). If
 *     either cannot be read, it refuses: an unmeasured TV is not "enough".
 * The upload lands in <name>.part, is checked by md5, and only then renamed.
 *
 * --via runs the TV ssh from another host, for when the TV key lives there
 * (--key is then a path on that host). --dry-run reads the TV and writes
 * nothing.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const cp = require('node:child_process');

const MEDIA_DIR = '/var/local/alvidaa/media';
const MEDIA_MOUNT = '/var/local';
const RESERVE = 64 * 1024 * 1024;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.mp4$/;
const CHANNEL = /^\/APPS\/pkgs\/tv\.vidaa\.app\.operationui\/CH[A-Z]$/;
const P = 'export PATH=/bin:/usr/bin:/sbin:/usr/sbin; ';

function shq(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

// A key on the jump host may start with ~/, which must stay unquoted to expand.
function keyArg(key, remote) {
  if (remote && /^~\/[\w./-]+$/.test(key)) return key;
  return shq(key);
}

function sshArgv(opts, command) {
  const args = ['-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=no',
    '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR', '-p', String(opts.port)];
  if (opts.key) args.push('-i', opts.key);
  args.push('root@' + opts.host, command);
  if (!opts.via) return args;
  const inner = args.map((arg, i) =>
    (args[i - 1] === '-i' ? keyArg(arg, true) : shq(arg))).join(' ');
  return ['-o', 'ConnectTimeout=10', opts.via, 'ssh ' + inner];
}

function ssh(opts, command, input) {
  const result = cp.spawnSync('ssh', sshArgv(opts, command), {
    input: input == null ? undefined : input,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024
  });
  if (result.status !== 0) {
    throw new Error('ssh failed (' + result.status + '): ' +
      String(result.stderr || '').trim().split('\n').slice(-2).join(' '));
  }
  return String(result.stdout);
}

// ext4: blocks per group = 8 * blocksize, so groups = ceil(bytes / bs / (8 * bs)).
function blockSize(bytes, groups) {
  for (const bs of [1024, 2048, 4096, 8192, 16384, 32768, 65536]) {
    if (Math.ceil(bytes / bs / (8 * bs)) === groups) return bs;
  }
  return null;
}

function parseFree(text) {
  const field = name => {
    const m = String(text).match(new RegExp('^' + name + ' (\\d+)$', 'm'));
    return m ? Number(m[1]) : null;
  };
  const freeBlocks = field('free'), groups = field('groups'), sectors = field('sectors');
  if (freeBlocks == null || !groups || !sectors) return null;
  const bs = blockSize(sectors * 512, groups);
  if (!bs) return null;
  return { freeBytes: freeBlocks * bs, blockSize: bs };
}

const FREE_SCRIPT = P +
  'dev=$(awk \'$2=="' + MEDIA_MOUNT + '"{print $1}\' /proc/mounts); dev=${dev##*/}; ' +
  'g=/proc/fs/ext4/$dev/mb_groups; ' +
  'echo "free $(awk \'NR>1{s+=$3} END{print s+0}\' $g)"; ' +
  'echo "groups $(awk \'NR>1{n++} END{print n+0}\' $g)"; ' +
  'echo "sectors $(cat /sys/class/block/$dev/size)"';

function md5Of(text) {
  const m = String(text).match(/^([0-9a-f]{32})\b/m);
  return m ? m[1] : null;
}

function mib(bytes) { return (bytes / 1048576).toFixed(1) + ' MiB'; }

function push(file, opts, deps = {}) {
  const run = deps.run || ((command, input) => ssh(opts, command, input));
  const log = deps.log || console.log;
  const read = deps.readFile || fs.readFileSync;
  const { assertSafe } = deps.neverTouch || require('./never-touch.cjs');

  const name = path.basename(file);
  if (!NAME.test(name)) throw new Error('clip name must be a plain .mp4 file name: ' + name);
  const channel = opts.channel || '/APPS/pkgs/tv.vidaa.app.operationui/CHA';
  if (!CHANNEL.test(channel)) throw new Error('unexpected operation-ui channel: ' + channel);
  const dest = MEDIA_DIR + '/' + name, part = dest + '.part', link = channel + '/media';
  for (const target of [MEDIA_DIR, dest, part, link]) assertSafe(target);

  const data = read(file);
  const md5 = crypto.createHash('md5').update(data).digest('hex');
  const url = 'file://' + link + '/' + name;

  const free = parseFree(run(FREE_SCRIPT));
  if (!free) throw new Error('could not measure free space on ' + MEDIA_MOUNT + '; nothing was written');
  const need = data.length + RESERVE;
  log('free on ' + MEDIA_MOUNT + ': ' + mib(free.freeBytes) + ' (' + free.blockSize +
    '-byte blocks); clip ' + mib(data.length) + ' + ' + mib(RESERVE) + ' reserve');

  const existing = md5Of(run(P + 'md5sum ' + shq(dest) + ' 2>/dev/null; true'));
  if (existing === md5) {
    log(dest + ' is already on the TV with the same md5');
  } else if (free.freeBytes < need) {
    throw new Error('not enough space: need ' + mib(need) + ', have ' + mib(free.freeBytes) + '; nothing was written');
  }

  const linkState = run(P + 'if [ -L ' + shq(link) + ' ]; then echo "link $(readlink ' + shq(link) +
    ')"; elif [ -e ' + shq(link) + ' ]; then echo other; else echo none; fi').trim();
  if (linkState === 'other') throw new Error(link + ' exists and is not a link; nothing was written');
  if (linkState.startsWith('link ') && linkState !== 'link ' + MEDIA_DIR) {
    throw new Error(link + ' points somewhere else (' + linkState.slice(5) + '); nothing was written');
  }

  if (opts.dryRun) {
    log('[dry-run] would ' + (existing === md5 ? 'keep ' : 'upload to ') + dest +
      (linkState === 'none' ? ' and link ' + link + ' -> ' + MEDIA_DIR : ''));
    log('url: ' + url);
    return { url, dryRun: true };
  }

  run(P + 'mkdir -p ' + shq(MEDIA_DIR) + ' && chmod 755 ' + shq(MEDIA_DIR) +
    (linkState === 'none' ? ' && ln -s ' + shq(MEDIA_DIR) + ' ' + shq(link) : ''));
  if (existing !== md5) {
    run(P + 'rm -f ' + shq(part) + ' && cat > ' + shq(part), data);
    const got = md5Of(run(P + 'md5sum ' + shq(part)));
    if (got !== md5) {
      run(P + 'rm -f ' + shq(part));
      throw new Error('md5 mismatch after upload (' + got + ' != ' + md5 + '); removed ' + part);
    }
    run(P + 'chmod 644 ' + shq(part) + ' && mv -f ' + shq(part) + ' ' + shq(dest));
    log('copied ' + name + ' to ' + dest + ' (md5 ' + md5 + ')');
  }
  log('url: ' + url);
  log('install with: node tools/launcher-host/native-install.cjs install <variant> ... --video-wallpaper ' + url);
  return { url, dryRun: false };
}

function parse(argv) {
  const opts = { port: 8008, key: null, via: null, channel: null, dryRun: false };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--host') opts.host = argv[++i];
    else if (arg === '--port') opts.port = Number(argv[++i]);
    else if (arg === '--key') opts.key = argv[++i];
    else if (arg === '--via') opts.via = argv[++i];
    else if (arg === '--channel') opts.channel = argv[++i];
    else if (arg === '--dry-run') opts.dryRun = true;
    else positional.push(arg);
  }
  return { file: positional[0], opts };
}

if (require.main === module) {
  const { file, opts } = parse(process.argv.slice(2));
  if (!file || !opts.host) {
    console.error('usage: push-media.cjs <clip.mp4> --host <tv-ip> [--port 8008] [--key <path>] ' +
      '[--via <ssh-host>] [--channel <operation-ui dir>] [--dry-run]');
    process.exit(2);
  }
  try {
    push(file, opts);
  } catch (error) {
    console.error('push-media: ' + error.message);
    process.exit(1);
  }
}

module.exports = { push, parse, parseFree, blockSize, sshArgv, MEDIA_DIR, RESERVE };
