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

test('missing file names get an extension from the selected package type', () => {
  assert.equal(DownloadManager.makeDownloadFileName('Super Game', '', 'zip'), 'Super-Game.zip');
  assert.equal(DownloadManager.makeDownloadFileName('Super Game', '', 'installer'), 'Super-Game.exe');
  assert.equal(DownloadManager.makeDownloadFileName('Super Game', 'setup', 'installer'), 'setup.exe');
});

test('Content-Disposition filename extraction supports UTF-8 names', () => {
  assert.equal(DownloadManager.extractContentDispositionFilename("attachment; filename*=UTF-8''Y%C3%BCkleyici.zip"), 'Yükleyici.zip');
  assert.equal(DownloadManager.extractContentDispositionFilename('attachment; filename="view"'), '');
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

test('download adopts the actual response filename when no custom name is supplied', async t => {
  const payload = Buffer.from('download-name-payload');
  const { root, manager } = await createManager(async () => new Response(payload, {
    status: 200, headers: { 'content-length': String(payload.length), 'content-disposition': 'attachment; filename="Original-Game.zip"' }
  }));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const job = makeJob(root, {
    autoFileName: true, fileName: 'Game-Test.zip',
    filePath: path.join(root, 'Game-Test.zip'), partPath: path.join(root, 'Game-Test.zip.part')
  });
  await manager.download(job);
  assert.equal(job.fileName, 'Original-Game.zip');
  assert.deepEqual(await fs.readFile(path.join(root, 'Original-Game.zip')), payload);
});

test('fast resume after pause waits for the aborted request to settle', async t => {
  let calls = 0;
  let started;
  const startedPromise = new Promise(resolve => { started = resolve; });
  const { root, manager } = await createManager((_url, options) => {
    calls += 1;
    if (calls === 1) return new Promise((_resolve, reject) => {
      started();
      options.signal.addEventListener('abort', () => {
        const error = new Error('The operation was aborted');
        error.name = 'AbortError';
        reject(error);
      }, { once: true });
    });
    return Promise.resolve(new Response(Buffer.from('resumed'), { status: 200, headers: { 'content-length': '7' } }));
  });
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const added = await manager.add({ gameId:'test-game', title:'Resume Race', url:'https://downloads.example/resume.zip', fileName:'resume.zip', packageType:'zip' });
  await startedPromise;
  await manager.pause(added.id);
  await manager.resume(added.id);
  for (let i=0; i<100 && manager.get(added.id)?.status!=='completed'; i++) await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(manager.get(added.id)?.status, 'completed');
  assert.equal(calls, 2);
  assert.deepEqual(await fs.readFile(path.join(root,'resume.zip')), Buffer.from('resumed'));
});

test('cancel aborts the active request and removes its partial file', async t => {
  let started;
  const startedPromise = new Promise(resolve => { started = resolve; });
  const { root, manager } = await createManager((_url, options) => new Promise((_resolve, reject) => {
    started();
    options.signal.addEventListener('abort', () => {
      const error = new Error('The operation was aborted');
      error.name = 'AbortError';
      reject(error);
    }, { once: true });
  }));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const added = await manager.add({ gameId:'test-game', title:'Cancel Test', url:'https://downloads.example/cancel.zip', fileName:'cancel.zip', packageType:'zip' });
  await startedPromise;
  await manager.cancel(added.id);
  for (let i=0; i<100 && manager.activeId; i++) await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(manager.get(added.id)?.status, 'cancelled');
  await assert.rejects(fs.access(path.join(root,'cancel.zip.part')), { code:'ENOENT' });
});

test('pause waits for the response stream to stop, preserves bytes and resumes with Range', async t => {
  let calls = 0;
  let notifyStarted;
  const started = new Promise(resolve => { notifyStarted = resolve; });
  const { root, manager } = await createManager((_url, options) => {
    calls += 1;
    if (calls === 1) {
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from('abcd'));
          notifyStarted();
          options.signal.addEventListener('abort', () => {
            try {
              const error = new Error('The operation was aborted');
              error.name = 'AbortError';
              controller.error(error);
            } catch {}
          }, { once: true });
        }
      }), { status: 200, headers: { 'content-length': '8' } });
    }
    assert.equal(options.headers.Range, 'bytes=4-');
    return new Response(Buffer.from('efgh'), {
      status: 206,
      headers: { 'content-range': 'bytes 4-7/8', 'content-length': '4' }
    });
  });
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const added = await manager.add({
    gameId: 'stream-pause', title: 'Stream Pause',
    url: 'https://downloads.example/stream-pause.zip',
    fileName: 'stream-pause.zip', packageType: 'zip'
  });
  await started;
  for (let i = 0; i < 100 && manager.get(added.id)?.bytesDownloaded < 4; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(manager.get(added.id)?.bytesDownloaded, 4);

  assert.equal(await manager.pause(added.id), true);
  assert.equal(manager.get(added.id)?.status, 'paused');
  assert.equal(manager.activeIds.size, 0);
  assert.deepEqual(await fs.readFile(path.join(root, 'stream-pause.zip.part')), Buffer.from('abcd'));

  assert.equal(await manager.resume(added.id), true);
  for (let i = 0; i < 150 && manager.get(added.id)?.status !== 'completed'; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(manager.get(added.id)?.status, 'completed');
  assert.equal(calls, 2);
  assert.deepEqual(await fs.readFile(path.join(root, 'stream-pause.zip')), Buffer.from('abcdefgh'));
});

test('cancel waits for the response stream to stop and removes partial and final files', async t => {
  let startedResolve;
  const started = new Promise(resolve => { startedResolve = resolve; });
  const { root, manager } = await createManager((_url, options) => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(Buffer.from('abcd'));
      startedResolve();
      options.signal.addEventListener('abort', () => {
        try {
          const error = new Error('The operation was aborted');
          error.name = 'AbortError';
          controller.error(error);
        } catch {}
      }, { once: true });
    }
  }), { status: 200, headers: { 'content-length': '16' } }));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const added = await manager.add({
    gameId: 'stream-cancel', title: 'Stream Cancel',
    url: 'https://downloads.example/stream-cancel.zip',
    fileName: 'stream-cancel.zip', packageType: 'zip'
  });
  await started;
  for (let i = 0; i < 100 && manager.get(added.id)?.bytesDownloaded < 4; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }

  assert.equal(await manager.cancel(added.id), true);
  assert.equal(manager.get(added.id)?.status, 'cancelled');
  assert.equal(manager.activeIds.size, 0);
  await assert.rejects(fs.access(path.join(root, 'stream-cancel.zip.part')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(root, 'stream-cancel.zip')), { code: 'ENOENT' });
});

test('queued downloads can be paused and cancelled without starting a request', async t => {
  let firstStarted;
  const started = new Promise(resolve => { firstStarted = resolve; });
  const { root, manager } = await createManager((_url, options) => new Promise((_resolve, reject) => {
    firstStarted();
    options.signal.addEventListener('abort', () => {
      const error = new Error('The operation was aborted');
      error.name = 'AbortError';
      reject(error);
    }, { once: true });
  }));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  manager.setMaxConcurrentDownloads(1);

  const first = await manager.add({
    gameId: 'queue-first', title: 'Queue First',
    url: 'https://downloads.example/queue-first.zip', fileName: 'queue-first.zip'
  });
  await started;
  const second = await manager.add({
    gameId: 'queue-second', title: 'Queue Second',
    url: 'https://downloads.example/queue-second.zip', fileName: 'queue-second.zip'
  });

  assert.equal(manager.get(second.id)?.status, 'queued');
  assert.equal(await manager.pause(second.id), true);
  assert.equal(manager.get(second.id)?.status, 'paused');
  assert.equal(await manager.cancel(second.id), true);
  assert.equal(manager.get(second.id)?.status, 'cancelled');
  assert.equal(manager.activeIds.size, 1);
  await manager.cancel(first.id);
  assert.equal(manager.activeIds.size, 0);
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

test('download queue can run multiple independent downloads in parallel', async t => {
  let started = 0;
  const releases = [];
  let notifyStarted;
  const twoStarted = new Promise(resolve => { notifyStarted = resolve; });
  const { root, manager } = await createManager((_url, options) => {
    started += 1;
    if (started >= 2) notifyStarted();
    return new Promise((resolve, reject) => {
      const finish = () => resolve(new Response(Buffer.from('parallel-file'), {
        status: 200, headers: { 'content-length': '13' }
      }));
      releases.push(finish);
      options.signal.addEventListener('abort', () => {
        const error = new Error('The operation was aborted');
        error.name = 'AbortError';
        reject(error);
      }, { once: true });
    });
  });
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  manager.setMaxConcurrentDownloads(2);
  const first = await manager.add({
    gameId: 'parallel-1', title: 'Parallel One',
    url: 'https://downloads.example/parallel-1.zip', fileName: 'parallel-1.zip', packageType: 'zip'
  });
  const second = await manager.add({
    gameId: 'parallel-2', title: 'Parallel Two',
    url: 'https://downloads.example/parallel-2.zip', fileName: 'parallel-2.zip', packageType: 'zip'
  });
  const third = await manager.add({
    gameId: 'parallel-3', title: 'Parallel Three',
    url: 'https://downloads.example/parallel-3.zip', fileName: 'parallel-3.zip', packageType: 'zip'
  });

  await Promise.race([
    twoStarted,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Parallel downloads did not start')), 1500))
  ]);
  assert.equal(started, 2);
  assert.equal(manager.get(first.id).status, 'downloading');
  assert.equal(manager.get(second.id).status, 'downloading');
  assert.equal(manager.get(third.id).status, 'queued');

  while (releases.length) releases.shift()();
  for (let i = 0; i < 150 && manager.list().some(job => job.status !== 'completed'); i += 1) {
    while (releases.length) releases.shift()();
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(started, 3);
  assert.ok(manager.list().every(job => job.status === 'completed'));
  assert.equal(manager.maxConcurrentDownloads, 2);
});

test('parallel download limit rejects invalid values', async t => {
  const { root, manager } = await createManager(async () => new Response(Buffer.alloc(0)));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  assert.throws(() => manager.setMaxConcurrentDownloads(0), /1 ile 6/);
  assert.throws(() => manager.setMaxConcurrentDownloads(7), /1 ile 6/);
});

test('file reservations avoid overwriting an existing or queued game file', async t => {
  const { root, manager } = await createManager(async () => new Response(Buffer.alloc(0)));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const first = await manager.reserveFilePath(root, 'same-game.zip');
  await fs.writeFile(first, 'already here');
  const second = await manager.reserveFilePath(root, 'same-game.zip');
  assert.equal(path.basename(second), 'same-game (2).zip');
});


test('Google Drive share URLs are converted to file download URLs', () => {
  const url = DownloadManager.googleDriveDownloadUrl('https://drive.google.com/file/d/FILE_123/view?usp=sharing&resourcekey=KEY_456');
  const parsed = new URL(url);
  assert.equal(parsed.hostname, 'drive.google.com');
  assert.equal(parsed.pathname, '/uc');
  assert.equal(parsed.searchParams.get('export'), 'download');
  assert.equal(parsed.searchParams.get('id'), 'FILE_123');
  assert.equal(parsed.searchParams.get('resourcekey'), 'KEY_456');
});

test('Google Drive large-file confirmation form is resolved with hidden fields', () => {
  const html = '<form action="https://drive.usercontent.google.com/download" method="get">' +
    '<input type="hidden" name="id" value="FILE_123">' +
    '<input type="hidden" name="export" value="download">' +
    '<input type="hidden" name="confirm" value="TOKEN_ABC"></form>';
  const result = DownloadManager.extractGoogleDriveConfirmation(html, 'FILE_123', new Headers(), 'https://drive.google.com/uc?id=FILE_123');
  const parsed = new URL(result.url);
  assert.equal(parsed.hostname, 'drive.usercontent.google.com');
  assert.equal(parsed.searchParams.get('id'), 'FILE_123');
  assert.equal(parsed.searchParams.get('confirm'), 'TOKEN_ABC');
  assert.equal(result.cookie, '');
});

test('MediaFire share page resolves its download button URL', () => {
  const html = '<a class="button" id="downloadButton" href="//download123.mediafire.com/file/game.zip?x=1&amp;y=2">Download</a>';
  const url = DownloadManager.extractMediaFireDownloadUrl(html, 'https://www.mediafire.com/file/abc/game');
  assert.equal(url, 'https://download123.mediafire.com/file/game.zip?x=1&y=2');
});

test('Google Drive share-page download follows the confirmation form', async t => {
  const payload = Buffer.from('zip-binary-payload');
  const calls = [];
  const { root, manager } = await createManager(async (url, options) => {
    calls.push({ url: String(url), headers: options.headers });
    if (String(url).includes('drive.google.com/uc?')) {
      return new Response('<form action="https://drive.usercontent.google.com/download" method="get">' +
        '<input type="hidden" name="id" value="FILE_123">' +
        '<input type="hidden" name="confirm" value="TOKEN"></form>',
        { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    return new Response(payload, { status: 200, headers: { 'content-type': 'application/zip', 'content-length': String(payload.length) } });
  });
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const job = makeJob(root, { url: 'https://drive.google.com/file/d/FILE_123/view?usp=sharing' });
  const response = await manager.requestWithSafeRedirects(job, job.abortController.signal, 0);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), payload);
  assert.equal(calls.length, 2);
  assert.match(calls[1].url, /confirm=TOKEN/);
});

test('MediaFire share-page download follows the extracted download button', async t => {
  const payload = Buffer.from('mediafire-binary-payload');
  const calls = [];
  const { root, manager } = await createManager(async (url, options) => {
    calls.push({ url: String(url), headers: options.headers });
    if (String(url).includes('mediafire.com/file/')) {
      return new Response('<a id="downloadButton" href="https://download123.mediafire.com/game.zip">Download</a>',
        { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    return new Response(payload, { status: 200, headers: { 'content-type': 'application/zip', 'content-length': String(payload.length) } });
  });
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const job = makeJob(root, { url: 'https://www.mediafire.com/file/abc/game.zip' });
  const response = await manager.requestWithSafeRedirects(job, job.abortController.signal, 0);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), payload);
  assert.equal(calls.length, 2);
  assert.match(calls[1].url, /^https:\/\/download123\.mediafire\.com\//);
});

test('unrecognized HTML download pages fail instead of being saved as game archives', async t => {
  const { root, manager } = await createManager(async () => new Response('<html><body>Not a file</body></html>', {
    status: 200, headers: { 'content-type': 'text/html' }
  }));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const job = makeJob(root, { url: 'https://downloads.example/game-page' });
  await assert.rejects(manager.requestWithSafeRedirects(job, job.abortController.signal, 0), /dosyanın kendisi yerine bir web sayfası/);
});
