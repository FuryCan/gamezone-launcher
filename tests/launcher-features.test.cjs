'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const main = fs.readFileSync(require.resolve('../main.cjs'), 'utf8');
const renderer = fs.readFileSync(require.resolve('../renderer.js'), 'utf8');

test('Windows games launch in a visible process and request foreground activation', () => {
  assert.match(main, /detached:\s*false/);
  assert.match(main, /windowsHide:\s*false/);
  assert.match(main, /focusGameWindow\(child\.pid\)/);
  assert.match(main, /AppActivate\(\$targetPid\)/);
});

test('system tray setting hides the window and offers restore and quit', () => {
  assert.match(main, /new Tray\(icon\)/);
  assert.match(main, /settings\.minimizeToTray && !isQuitting/);
  assert.match(main, /label: 'Çıkış'/);
  assert.match(renderer, /id="minimize-to-tray"/);
});

test('multipart packages expose individual part actions and batch download', () => {
  assert.match(renderer, /data-action="download-part"/);
  assert.match(renderer, /data-action="download-all-parts"/);
  assert.match(renderer, /parts\.map\(/);
  assert.match(renderer, /parseGamePartsText/);
});

test('winter snowfall only renders in the winter theme', () => {
  assert.match(renderer, /initializeSnowfall\(\)/);
  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  const css = fs.readFileSync(require.resolve('../styles.css'), 'utf8');
  assert.match(html, /id="snow-layer"/);
  assert.match(css, /body\[data-season="winter"\] \.snow-layer/);
});
