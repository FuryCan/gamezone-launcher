'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const DownloadManager = require('../download-manager.cjs');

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

test('empty or dot file names use a safe fallback', () => {
  assert.equal(DownloadManager.safeFileName(''), 'game-download.bin');
  assert.equal(DownloadManager.safeFileName('..'), 'game-download.bin');
});

test('SHA-256 validation accepts empty optional hashes and 64 hex characters', () => {
  assert.equal(DownloadManager.validSha256(''), true);
  assert.equal(DownloadManager.validSha256('a'.repeat(64)), true);
  assert.equal(DownloadManager.validSha256('a'.repeat(63)), false);
  assert.equal(DownloadManager.validSha256('g'.repeat(64)), false);
});
