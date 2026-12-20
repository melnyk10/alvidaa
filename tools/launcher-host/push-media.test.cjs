'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { push, parseFree, blockSize, sshArgv, MEDIA_DIR, RESERVE } = require('./push-media.cjs');

const CLIP = Buffer.from('fake mp4 bytes');
const MD5 = crypto.createHash('md5').update(CLIP).digest('hex');
const DEST = MEDIA_DIR + '/snowy.mp4';
const LINK = '/APPS/pkgs/tv.vidaa.app.operationui/CHA/media';
// 4 KiB blocks: 2,000,000 sectors = 1,024,000,000 bytes = 250,000 blocks = 8 groups.
const FREE = blocks => 'free ' + blocks + '\ngroups 8\nsectors 2000000\n';

function fakeTv(options = {}) {
  const tv = { files: new Map(Object.entries(options.files || {})), link: options.link || 'none', commands: [] };
  tv.run = (command, input) => {
    tv.commands.push(command);
    if (command.includes('mb_groups')) return options.freeText || FREE(options.freeBlocks ?? 100000);
    if (command.includes('readlink')) return tv.link === 'none' ? 'none\n' : tv.link === 'other' ? 'other\n' : 'link ' + tv.link + '\n';
    if (command.includes('cat > ')) {
      tv.files.set(DEST + '.part', options.corrupt ? Buffer.from('broken') : input);
      return '';
    }
    if (command.includes(' mv -f ')) {
      tv.files.set(DEST, tv.files.get(DEST + '.part'));
      tv.files.delete(DEST + '.part');
      return '';
    }
    const sum = command.match(/md5sum '([^']+)'/);
    if (sum) {
      const body = tv.files.get(sum[1]);
      return body ? crypto.createHash('md5').update(body).digest('hex') + '  ' + sum[1] + '\n' : '';
    }
    if (command.includes('ln -s')) tv.link = MEDIA_DIR;
    return '';
  };
  return tv;
}

function go(tv, opts = {}) {
  const lines = [];
  const result = push('/clips/snowy.mp4', { host: 'tv', port: 8008, ...opts },
    { run: tv.run, log: line => lines.push(line), readFile: () => CLIP });
  return { result, lines };
}

test('block size comes from partition size and group count', () => {
  assert.equal(blockSize(1024000000, 8), 4096);
  assert.equal(blockSize(1024000000, 50), null);
  assert.deepEqual({ ...parseFree(FREE(175701)) }, { freeBytes: 175701 * 4096, blockSize: 4096 });
  assert.equal(parseFree('free 10\ngroups 0\nsectors 5\n'), null);
  assert.equal(parseFree(''), null);
});

test('copies through a .part file, checks md5, links the channel and prints the URL', () => {
  const tv = fakeTv();
  const { result, lines } = go(tv);
  assert.equal(result.url, 'file://' + LINK + '/snowy.mp4');
  assert.ok(tv.files.has(DEST) && !tv.files.has(DEST + '.part'));
  assert.equal(tv.link, MEDIA_DIR);
  const upload = tv.commands.findIndex(c => c.includes('cat > '));
  const check = tv.commands.findIndex(c => c.includes("md5sum '" + DEST + ".part'"));
  const rename = tv.commands.findIndex(c => c.includes(' mv -f '));
  assert.ok(upload < check && check < rename, 'upload, then verify, then rename');
  assert.ok(lines.some(l => l.includes('md5 ' + MD5)));
});

test('refuses before writing when space is short or unmeasured', () => {
  const short = fakeTv({ freeBlocks: Math.floor(RESERVE / 4096) });
  assert.throws(() => go(short), /not enough space/);
  assert.ok(!short.commands.some(c => /mkdir|cat > |ln -s/.test(c)));
  const blind = fakeTv({ freeText: 'free \ngroups \nsectors \n' });
  assert.throws(() => go(blind), /could not measure free space/);
  assert.equal(blind.commands.length, 1);
});

test('refuses a link that is not ours, bad names and channels', () => {
  assert.throws(() => go(fakeTv({ link: 'other' })), /not a link/);
  assert.throws(() => go(fakeTv({ link: '/tmp/elsewhere' })), /points somewhere else/);
  assert.throws(() => push('/clips/../x.mov', { host: 'tv' }, { run: () => '', readFile: () => CLIP }), /plain \.mp4/);
  assert.throws(() => go(fakeTv(), { channel: '/APPS/channelA/hisenseUI' }), /unexpected operation-ui channel/);
});

test('a bad upload is removed and nothing is renamed', () => {
  const tv = fakeTv({ corrupt: true });
  assert.throws(() => go(tv), /md5 mismatch/);
  assert.ok(!tv.files.has(DEST));
  assert.ok(tv.commands.some(c => c.includes("rm -f '" + DEST + ".part'")));
  assert.ok(!tv.commands.some(c => c.includes(' mv -f ')));
});

test('an identical clip is not uploaded again, and dry-run writes nothing', () => {
  const same = fakeTv({ files: { [DEST]: CLIP }, link: MEDIA_DIR, freeBlocks: 1 });
  go(same);
  assert.ok(!same.commands.some(c => c.includes('cat > ')), 'same md5: no upload, even when space is short');
  const dry = fakeTv();
  const { result } = go(dry, { dryRun: true });
  assert.equal(result.dryRun, true);
  assert.ok(!dry.commands.some(c => /mkdir|cat > |ln -s|mv -f|rm -f/.test(c)));
});

test('--via runs the TV ssh on the jump host and keeps a ~/ key unquoted', () => {
  const argv = sshArgv({ host: '192.168.0.51', port: 8008, key: '~/.ssh/tv_key', via: 'media-server' }, 'echo hi');
  assert.equal(argv[argv.length - 2], 'media-server');
  const inner = argv[argv.length - 1];
  assert.match(inner, /^ssh /);
  assert.ok(inner.includes("'-i' ~/.ssh/tv_key "), 'the ~/ key path expands on the jump host');
  assert.ok(inner.includes("'root@192.168.0.51' 'echo hi'"));
  const direct = sshArgv({ host: 'tv', port: 2222, key: '/k', via: null }, 'true');
  assert.deepEqual(direct.slice(-4), ['-i', '/k', 'root@tv', 'true']);
});
