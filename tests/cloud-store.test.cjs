'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const CloudStore = require('../cloud-store.cjs');

function sampleGame() {
  return {
    id: '75a5fc10-d0eb-47bb-a258-0c099371f866',
    slug: 'public-demo',
    title: 'Public Demo',
    category: 'Aksiyon, Online',
    description: '',
    version: '1.0.0',
    cover_url: '',
    download_url: 'https://downloads.example/public-demo.zip',
    file_name: '',
    sha256: '',
    file_size_bytes: 0,
    package_type: 'zip',
    status: 'available',
    is_published: true,
    sort_order: 0
  };
}

test('public catalog remains visible when member identity lookup fails', async () => {
  const store = new CloudStore({ dataDirectory: '/tmp/gamezone-cloud-test', safeStorage: null });
  let captured = null;
  store.getIdentity = async () => { throw new Error('Profile or role lookup unavailable'); };
  store.request = async (endpoint, options) => {
    captured = { endpoint, options };
    return [sampleGame()];
  };

  const games = await store.listGames();
  assert.equal(games.length, 1);
  assert.equal(games[0].title, 'Public Demo');
  assert.equal(captured.options.auth, false);
  assert.match(captured.endpoint, /is_published=eq\.true/);
  assert.match(captured.endpoint, /status=eq\.available/);
});

test('founder catalogue keeps unpublished drafts visible only to admin session', async () => {
  const store = new CloudStore({ dataDirectory: '/tmp/gamezone-cloud-test', safeStorage: null });
  let captured = null;
  store.getIdentity = async () => ({ isAdmin: true });
  store.request = async (endpoint, options) => {
    captured = { endpoint, options };
    return [sampleGame(), { ...sampleGame(), id: 'draft-id', title: 'Draft', status: 'draft', is_published: false }];
  };

  const games = await store.listGames();
  assert.equal(games.length, 2);
  assert.equal(captured.options.auth, undefined);
  assert.equal(captured.endpoint.includes('is_published='), false);
  assert.equal(captured.endpoint.includes('status='), false);
});

test('multipart game records save parts even without one direct archive URL', async () => {
  const store = new CloudStore({ dataDirectory: '/tmp/gamezone-cloud-test', safeStorage: null });
  let savedBody = null;
  store.request = async (_endpoint, options) => {
    savedBody = options.body;
    return [{
      ...sampleGame(),
      download_url: '',
      download_parts: savedBody.download_parts
    }];
  };

  const saved = await store.saveGame({
    title: 'Split Archive',
    category: 'Aksiyon',
    version: '1.0.0',
    downloadUrl: '',
    parts: [
      { name: 'Part 1', url: 'https://cdn.example/split.part1.rar', fileName: 'split.part1.rar' },
      { name: 'Part 2', url: 'https://cdn.example/split.part2.rar', fileName: 'split.part2.rar' }
    ],
    isPublished: true
  });
  assert.equal(savedBody.download_url, '');
  assert.equal(savedBody.download_parts.length, 2);
  assert.equal(saved.parts[0].fileName, 'split.part1.rar');
  assert.equal(saved.parts[1].fileName, 'split.part2.rar');
});

test('game save rejects a blank direct URL when there are no parts', async () => {
  const store = new CloudStore({ dataDirectory: '/tmp/gamezone-cloud-test', safeStorage: null });
  await assert.rejects(() => store.saveGame({
    title: 'Missing Download',
    category: 'Aksiyon',
    version: '1.0.0',
    downloadUrl: '',
    parts: [],
    isPublished: true
  }), /doğrudan indirme bağlantısı veya en az iki oyun parçası/i);
});
