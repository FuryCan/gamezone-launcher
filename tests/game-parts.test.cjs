'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const normalizeDownloadParts = require('../game-parts.cjs');

test('normalizes and preserves multi-part file names', () => {
  const parts = normalizeDownloadParts([
    { name: 'Part 1', url: 'https://cdn.example/game.part1.rar', fileName: 'game.part1.rar' },
    { name: 'Part 2', url: 'https://cdn.example/game.part2.rar', fileName: 'game.part2.rar' }
  ]);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].fileName, 'game.part1.rar');
  assert.equal(parts[1].fileName, 'game.part2.rar');
  assert.equal(parts[0].sizeBytes, 0);
});

test('allows an empty parts list for regular games', () => {
  assert.deepEqual(normalizeDownloadParts([]), []);
  assert.deepEqual(normalizeDownloadParts(undefined), []);
});

test('rejects a single part and more than twenty parts', () => {
  assert.throws(() => normalizeDownloadParts([
    { name: 'Part 1', url: 'https://cdn.example/one.rar', fileName: 'one.rar' }
  ]), /en az 2/);
  const many = Array.from({length: 21}, (_, index) => ({
    name: 'Part ' + (index + 1),
    url: 'https://cdn.example/part-' + (index + 1) + '.rar',
    fileName: 'part-' + (index + 1) + '.rar'
  }));
  assert.throws(() => normalizeDownloadParts(many), /en fazla 20/);
});

test('rejects non-HTTPS links, unsafe file names and malformed hashes', () => {
  const base = { name: 'Part', url: 'https://cdn.example/part.rar', fileName: 'part.rar' };
  assert.throws(() => normalizeDownloadParts([
    {...base, url:'http://cdn.example/part.rar'},
    {...base, name:'Part 2', fileName:'part2.rar'}
  ]), /HTTPS/);
  assert.throws(() => normalizeDownloadParts([
    {...base, fileName:'../part.rar'},
    {...base, name:'Part 2', fileName:'part2.rar'}
  ]), /dosya adı/);
  assert.throws(() => normalizeDownloadParts([
    {...base, sha256:'not-a-hash'},
    {...base, name:'Part 2', fileName:'part2.rar'}
  ]), /SHA-256/);
});
