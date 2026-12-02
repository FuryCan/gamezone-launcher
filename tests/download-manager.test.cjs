'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const DownloadManager = require('../download-manager.cjs');

async function createManager(fetchImpl) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gamezone-download-test-'));
  const manager = new DownloadManager({
    dataDirectory: root,
    defaultDirectory: root,
    fetchImpl
  });
  return { root, manager };
}

function makeJob(root, overrides = {}) {
  const filePath = path.join(root, 'game-test.zip');
  return {
    id: 'test-job',
    gameId: 'test-game',
    title: 'Test game',
    url: 'https://downloads.example/game-test.zip',
    fileName: 'game-test.zip',
    filePath,
    partPath: filePath + '.part',
    directory: root,
    sha256: '',
    packageType: 'zip',
    status: 'downloading',
    bytesDownloaded: 0,
    totalBytes: 0,
    abortController: new AbortController(),
    ...overrides
  };
}

test('only HTTPS download URLs are accepted', () => {
  assert.equal(DownloadManager.validateHttpsUrl('https://downloads.example/game.zip').protocol, 'https:');
  assert.throws(() => DownloadManager.validateHttpsUrl('http://downloads.example/game.zip'), /HTTPS/);
  assert.throws(() => DownloadManager.validateHttpsUrl('file:///C:/game.zip'));
});

test('download file names cannot contain path separators or reserved characters', () => {
  const name = DownloadManager.safeFileName('..\\..\\game:installer?.exe');
  assert.equal(name.includes('\\'), false);
  assert.equal(name.includes('/'), false);
  assert.equal(name.includes(':'), false);
  assert.equal(name.includes('?'), false);
  assert.ok(name.endsWith('.exe'));
});

test('empty, dot and Windows device file names are made safe', () => {
  assert.equal(DownloadManager.safeFileName(''), 'game-download.bin');
  assert.equal(DownloadManager.safeFileName('..'), 'game-download.bin');
  assert.equal(DownloadManager.safeFileName('CON'), '_CON');
  assert.equal(DownloadManager.safeFileName('nul.txt'), '_nul.txt');
});

test('SHA-256 validation accepts empty optional hashes and 64 hex characters', () => {
  assert.equal(DownloadManager.validSha256(''), true);
  assert.equal(DownloadManager.validSha256('a'.repeat(64)), true);
  assert.equal(DownloadManager.validSha256('a'.repeat(63)), false);
  assert.equal(DownloadManager.validSha256('g'.repeat(64)), false);
});

test('download writes the file and verifies SHA-256', async t => {
  const payload = Buffer.from('GameZone test archive');
  const digest = crypto.createHash('sha256').update(payload).digest('hex');
  const { root, manager } = await createManager(async () => new Response(payload, {
    status: 200,
    headers: { 'content-length': String(payload.length) }
  }));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const job = makeJob(root, { sha256: digest });
  await manager.download(job);

  assert.deepEqual(await fs.readFile(job.filePath), payload);
  await assert.rejects(fs.access(job.partPath), { code: 'ENOENT' });
  assert.equal(job.bytesDownloaded, payload.length);
});

test('download resumes an existing partial file using HTTP Range', async t => {
  const full = Buffer.from('abcdefgh');
  const prefix = full.subarray(0, 4);
  const suffix = full.subarray(4);
  const { root, manager } = await createManager(async (_url, options) => {
    assert.equal(options.headers.Range, 'bytes=4-');
    return new Response(suffix, {
      status: 206,
      headers: {
        'content-range': 'bytes 4-7/8',
        'content-length': String(suffix.length)
      }
    });
  });
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const job = makeJob(root);
  await fs.writeFile(job.partPath, prefix);
  await manager.download(job);

  assert.deepEqual(await fs.readFile(job.filePath), full);
  assert.equal(job.bytesDownloaded, 8);
  assert.equal(job.totalBytes, 8);
});

test('a checksum mismatch deletes the untrusted partial download', async t => {
  const payload = Buffer.from('not the expected binary');
  const { root, manager } = await createManager(async () => new Response(payload, {
    status: 200,
    headers: { 'content-length': String(payload.length) }
  }));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const job = makeJob(root, { sha256: '0'.repeat(64) });
  await assert.rejects(manager.download(job), /SHA-256/);
  await assert.rejects(fs.access(job.partPath), { code: 'ENOENT' });
});

test('file reservations avoid overwriting an existing or queued game file', async t => {
  const { root, manager } = await createManager(async () => new Response(Buffer.alloc(0)));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const first = await manager.reserveFilePath(root, 'same-game.zip');
  await fs.writeFile(first, 'already here');
  const second = await manager.reserveFilePath(root, 'same-game.zip');
  assert.equal(path.basename(second), 'same-game (2).zip');
});
