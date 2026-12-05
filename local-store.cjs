'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const normalizeDownloadParts = require('./game-parts.cjs');

const DEFAULT_PROFILE = {
  kind: 'guest',
  displayName: 'Misafir'
};

function safeText(value, max = 180) {
  return String(value ?? '').trim().slice(0, max);
}

function optionalHttps(value, label) {
  const clean = safeText(value, 2048);
  if (!clean) return '';
  let url;
  try {
    url = new URL(clean);
  } catch {
    throw new Error(label + ' geçerli bir bağlantı değil.');
  }
  if (url.protocol !== 'https:' || !url.hostname) {
    throw new Error(label + ' HTTPS kullanmalı.');
  }
  return url.toString();
}

function safeInteger(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function makeSlug(value) {
  const transliteration = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' };
  return String(value || '').trim().toLocaleLowerCase('tr')
    .replace(/[çğıöşü]/g, character => transliteration[character])
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function publicFounder(founder) {
  const configured = Boolean(founder?.username && founder?.salt && founder?.hash);
  return {
    configured,
    authenticated: configured && Boolean(founder?.authenticated),
    username: configured && founder?.authenticated ? founder.username : null
  };
}

class LocalStore {
  constructor({ userDataPath, appPath }) {
    this.directory = userDataPath;
    this.appPath = appPath;
    this.files = {
      founder: path.join(userDataPath, 'founder-account.json'),
      profile: path.join(userDataPath, 'local-profile.json'),
      favorites: path.join(userDataPath, 'favorites.json'),
      games: path.join(userDataPath, 'games-catalog.json'),
      updates: path.join(userDataPath, 'game-updates.json')
    };
    this.founder = null;
    this.founderSession = false;
    this.profile = null;
  }

  async readJson(filePath, fallback) {
    try {
      return JSON.parse(await fs.readFile(filePath, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return fallback;
      throw error;
    }
  }

  async writeJson(filePath, value) {
    await fs.mkdir(this.directory, { recursive: true });
    const temporary = filePath + '.tmp';
    await fs.writeFile(temporary, JSON.stringify(value, null, 2), {
      encoding: 'utf8',
      mode: 0o600
    });
    await fs.rename(temporary, filePath);
  }

  async initialize() {
    await fs.mkdir(this.directory, { recursive: true });

    const founder = await this.readJson(this.files.founder, null);
    if (founder?.username && founder?.salt && founder?.hash) this.founder = founder;

    this.profile = await this.readJson(this.files.profile, null);
    if (!this.profile?.id) {
      this.profile = {
        id: crypto.randomUUID(),
        ...DEFAULT_PROFILE,
        createdAt: new Date().toISOString()
      };
      await this.writeJson(this.files.profile, this.profile);
    }

    try {
      await fs.access(this.files.games);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const bundled = await this.readJson(path.join(this.appPath, 'games.json'), { games: [] });
      const games = Array.isArray(bundled) ? bundled : (Array.isArray(bundled.games) ? bundled.games : []);
      await this.writeJson(this.files.games, games);
    }

    const updates = await this.readJson(this.files.updates, []);
    if (!Array.isArray(updates)) await this.writeJson(this.files.updates, []);
    const favorites = await this.readJson(this.files.favorites, []);
    if (!Array.isArray(favorites)) await this.writeJson(this.files.favorites, []);
  }

  async getAppState() {
    return {
      profile: this.profile,
      founder: publicFounder({
        ...this.founder,
        authenticated: this.founderSession
      })
    };
  }

  async updateProfile(input) {
    const kind = input?.kind === 'member' ? 'member' : 'guest';
    const displayName = safeText(input?.displayName, 28) || (kind === 'member' ? 'GameZone Üyesi' : 'Misafir');
    this.profile = {
      ...this.profile,
      kind,
      displayName,
      updatedAt: new Date().toISOString()
    };
    await this.writeJson(this.files.profile, this.profile);
    return this.profile;
  }

  async getFavorites() {
    const favorites = await this.readJson(this.files.favorites, []);
    return Array.isArray(favorites) ? [...new Set(favorites.filter(id => typeof id === 'string'))] : [];
  }

  async saveFavorites(ids) {
    const clean = Array.isArray(ids)
      ? [...new Set(ids.filter(id => typeof id === 'string').map(id => id.slice(0, 100)))].slice(0, 500)
      : [];
    await this.writeJson(this.files.favorites, clean);
    return clean;
  }

  async setupFounder(input) {
    if (this.founder) throw new Error('Kurucu hesabı bu Windows kullanıcısı için zaten oluşturulmuş.');
    const username = safeText(input?.username, 32);
    const password = String(input?.password || '');
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
      throw new Error('Kullanıcı adı 3-32 karakter olmalı; harf, rakam, nokta, tire ve alt çizgi kullan.');
    }
    if (password.length < 12 || password.length > 128) {
      throw new Error('Kurucu şifresi 12-128 karakter arasında olmalı.');
    }

    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(password, salt, 64);
    this.founder = {
      username,
      salt: salt.toString('hex'),
      hash: hash.toString('hex'),
      createdAt: new Date().toISOString()
    };
    await this.writeJson(this.files.founder, this.founder);
    this.founderSession = true;
    return publicFounder({ ...this.founder, authenticated: true });
  }

  async loginFounder(input) {
    if (!this.founder) throw new Error('Kurucu hesabı henüz oluşturulmamış.');
    const username = safeText(input?.username, 32);
    const password = String(input?.password || '');
    const salt = Buffer.from(this.founder.salt, 'hex');
    const expected = Buffer.from(this.founder.hash, 'hex');
    const actual = crypto.scryptSync(password, salt, 64);
    const usernameMatches = username.toLocaleLowerCase('en-US') === this.founder.username.toLocaleLowerCase('en-US');
    const passwordMatches = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
    if (!usernameMatches || !passwordMatches) throw new Error('Kullanıcı adı veya şifre hatalı.');
    this.founderSession = true;
    return publicFounder({ ...this.founder, authenticated: true });
  }

  logoutFounder() {
    this.founderSession = false;
    return publicFounder({ ...this.founder, authenticated: false });
  }

  requireFounder() {
    if (!this.founder || !this.founderSession) {
      throw new Error('Bu işlem için kurucu hesabıyla giriş yapmalısın.');
    }
  }

  async listGames() {
    const games = await this.readJson(this.files.games, []);
    return (Array.isArray(games) ? games : [])
      .filter(game => this.founderSession || game.isPublished !== false)
      .sort((a, b) => (Number(a.sortOrder) - Number(b.sortOrder)) || String(a.title).localeCompare(String(b.title), 'tr'));
  }

  async saveGame(input) {
    this.requireFounder();
    const title = safeText(input?.title, 120);
    const category = safeText(input?.category, 300);
    const description = safeText(input?.description, 2000);
    const version = safeText(input?.version, 40);
    const slug = makeSlug(input?.slug || title);
    if (!title || !category || !version || !slug) {
      throw new Error('Oyun adı, kategori ve sürüm zorunludur.');
    }

    const cover = optionalHttps(input?.coverUrl, 'Kapak görseli');
    const downloadUrl = optionalHttps(input?.downloadUrl, 'İndirme bağlantısı');
    const parts = normalizeDownloadParts(input?.parts || []);
    if (!downloadUrl && parts.length === 0) {
      throw new Error('Doğrudan indirme bağlantısı veya en az iki oyun parçası eklemelisin.');
    }
    const sha256 = safeText(input?.sha256, 64).toLowerCase();
    if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) {
      throw new Error('SHA-256 64 karakterlik hex değer olmalı.');
    }

    const games = await this.readJson(this.files.games, []);
    const id = input.id ? String(input.id) : crypto.randomUUID();
    const previous = games.find(game => game.id === id);
    const row = {
      id,
      slug,
      title,
      category,
      description,
      version,
      cover,
      downloadUrl,
      parts,
      fileName: safeText(input.fileName, 180),
      sha256,
      sizeBytes: safeInteger(input.fileSizeBytes),
      size: safeInteger(input.fileSizeBytes) ? formatBytes(safeInteger(input.fileSizeBytes)) : 'Belirtilmedi',
      packageType: ['zip', 'installer', 'portable'].includes(input.packageType) ? input.packageType : 'zip',
      isPublished: Boolean(input.isPublished),
      status: input.isPublished ? 'available' : 'draft',
      sortOrder: safeInteger(input.sortOrder),
      createdAt: previous?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const next = previous
      ? games.map(game => game.id === id ? row : game)
      : [...games, row];
    await this.writeJson(this.files.games, next);
    return row;
  }

  async deleteGame(id) {
    this.requireFounder();
    const games = await this.readJson(this.files.games, []);
    const next = games.filter(game => game.id !== String(id));
    if (next.length === games.length) throw new Error('Oyun bulunamadı.');
    await this.writeJson(this.files.games, next);
    const updates = await this.readJson(this.files.updates, []);
    await this.writeJson(this.files.updates, updates.filter(item => item.gameId !== String(id)));
    const favorites = await this.getFavorites();
    await this.saveFavorites(favorites.filter(favoriteId => favoriteId !== String(id)));
    return true;
  }

  async listUpdates(gameId) {
    const updates = await this.readJson(this.files.updates, []);
    return (Array.isArray(updates) ? updates : [])
      .filter(item => !gameId || item.gameId === String(gameId))
      .sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));
  }

  async publishUpdate(input) {
    this.requireFounder();
    const gameId = String(input?.gameId || '');
    const version = safeText(input?.version, 40);
    const downloadUrl = optionalHttps(input?.downloadUrl, 'Yama indirme bağlantısı');
    if (!gameId || !version || !downloadUrl) throw new Error('Oyun, yama sürümü ve indirme bağlantısı zorunludur.');
    const games = await this.readJson(this.files.games, []);
    if (!games.some(game => game.id === gameId)) throw new Error('Yama eklenecek oyun bulunamadı.');
    const sha256 = safeText(input?.sha256, 64).toLowerCase();
    if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('SHA-256 64 karakterlik hex değer olmalı.');

    const updates = await this.readJson(this.files.updates, []);
    const update = {
      id: crypto.randomUUID(),
      gameId,
      version,
      downloadUrl,
      fileName: safeText(input.fileName, 180),
      sha256,
      fileSizeBytes: safeInteger(input.fileSizeBytes),
      packageType: ['zip', 'installer', 'portable'].includes(input.packageType) ? input.packageType : 'zip',
      releaseNotes: safeText(input.releaseNotes, 3000),
      isMandatory: Boolean(input.isMandatory),
      publishedAt: new Date().toISOString()
    };
    await this.writeJson(this.files.updates, [...updates, update]);
    return update;
  }
}

function formatBytes(value) {
  const bytes = Number(value) || 0;
  if (bytes <= 0) return 'Boyut belirtilmedi';
  const gb = Math.floor(bytes / (1024 ** 3));
  const mb = Math.floor((bytes % (1024 ** 3)) / (1024 ** 2));
  if (gb) return gb + ' GB' + (mb ? ' ' + mb + ' MB' : '');
  const kb = Math.floor((bytes % (1024 ** 2)) / 1024);
  if (mb) return mb + ' MB' + (kb ? ' ' + kb + ' KB' : '');
  return kb ? kb + ' KB' : bytes + ' B';
}

LocalStore.makeSlug = makeSlug;
LocalStore.optionalHttps = optionalHttps;
module.exports = LocalStore;
