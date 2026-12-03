'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const LocalStore = require('../local-store.cjs');

async function createStore(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gamezone-local-store-'));
  const appPath = path.join(root, 'app');
  const userDataPath = path.join(root, 'user-data');
  await fs.mkdir(appPath, { recursive: true });
  await fs.writeFile(path.join(appPath, 'games.json'), JSON.stringify({
    games: [{
      id: 'starter-game',
      title: 'Başlangıç Oyunu',
      category: 'Macera',
      version: '1.0.0',
      isPublished: true
    }]
  }));
  const store = new LocalStore({ appPath, userDataPath });
  await store.initialize();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return { store, root };
}

test('first run creates an automatic guest profile with persistent favorites', async t => {
  const { store, root } = await createStore(t);
  const first = await store.getAppState();
  assert.equal(first.profile.kind, 'guest');
  assert.equal(first.profile.displayName, 'Misafir');
  assert.equal(first.founder.configured, false);

  await store.updateProfile({ kind: 'member', displayName: 'Fury' });
  await store.saveFavorites(['starter-game', 'starter-game']);
  assert.equal((await store.getAppState()).profile.displayName, 'Fury');
  assert.deepEqual(await store.getFavorites(), ['starter-game']);

  const reloaded = new LocalStore({
    appPath: path.join(root, 'app'),
    userDataPath: path.join(root, 'user-data')
  });
  await reloaded.initialize();
  assert.equal((await reloaded.getAppState()).profile.kind, 'member');
  assert.deepEqual(await reloaded.getFavorites(), ['starter-game']);
});

test('only the configured local founder can edit the local catalogue', async t => {
  const { store } = await createStore(t);
  await assert.rejects(
    store.saveGame({ title: 'Yetkisiz', category: 'Aksiyon', version: '1.0' }),
    /kurucu hesabıyla giriş/
  );

  await store.setupFounder({ username: 'furycan', password: 'OnlyFounderPass123!' });
  assert.equal((await store.getAppState()).founder.authenticated, true);
  await assert.rejects(
    store.setupFounder({ username: 'other', password: 'AnotherFounderPass123!' }),
    /zaten oluşturulmuş/
  );

  const game = await store.saveGame({
    title: 'Çığlık Şövalyesi',
    category: 'Aksiyon',
    description: 'Yerel katalog testi',
    version: '1.2.0',
    downloadUrl: 'https://downloads.example/game.zip',
    isPublished: true,
    packageType: 'zip'
  });
  assert.equal(game.slug, 'ciglik-sovalyesi');
  assert.equal((await store.listGames()).some(item => item.id === game.id), true);

  await store.publishUpdate({
    gameId: game.id,
    version: '1.2.1',
    downloadUrl: 'https://downloads.example/patch.zip',
    releaseNotes: 'Test yaması'
  });
  assert.equal((await store.listUpdates(game.id)).length, 1);

  store.logoutFounder();
  await assert.rejects(
    store.deleteGame(game.id),
    /kurucu hesabıyla giriş/
  );
  await assert.rejects(
    store.loginFounder({ username: 'furycan', password: 'WrongPassword123!' }),
    /Kullanıcı adı veya şifre hatalı/
  );
  await store.loginFounder({ username: 'FuryCan', password: 'OnlyFounderPass123!' });
  await store.deleteGame(game.id);
  assert.equal((await store.listUpdates(game.id)).length, 0);
});

test('profile types and public download URLs are constrained', async t => {
  const { store } = await createStore(t);
  const profile = await store.updateProfile({ kind: 'random', displayName: '  ' });
  assert.equal(profile.kind, 'guest');
  assert.equal(profile.displayName, 'Misafir');

  await store.setupFounder({ username: 'owner', password: 'VeryStrongOwnerPass123!' });
  await assert.rejects(
    store.saveGame({
      title: 'Unsafe URL',
      category: 'Action',
      version: '1.0',
      downloadUrl: 'http://example.com/game.zip',
      isPublished: true
    }),
    /HTTPS/
  );
});
