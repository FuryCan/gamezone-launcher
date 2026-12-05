'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('GameZone Windows icon contains a valid 256px ICO frame', () => {
  const iconPath = path.join(__dirname, '..', 'assets', 'gamezone.ico');
  const data = fs.readFileSync(iconPath);
  assert.ok(data.length > 1000, 'ICO file should not be empty or truncated');
  assert.equal(data.readUInt16LE(0), 0, 'reserved header must be zero');
  assert.equal(data.readUInt16LE(2), 1, 'ICO image type must be 1');
  assert.ok(data.readUInt16LE(4) >= 1, 'ICO must contain at least one image');
  assert.equal(data[6] || 256, 256, 'icon frame width must be 256 pixels');
  assert.equal(data[7] || 256, 256, 'icon frame height must be 256 pixels');
  const size = data.readUInt32LE(14);
  const offset = data.readUInt32LE(18);
  assert.ok(size > 0 && offset >= 22 && offset + size <= data.length,
    'icon image payload must fit inside the ICO file');
});
