'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const config = require('./cloud-config.cjs');
const normalizeDownloadParts = require('./game-parts.cjs');

function cleanText(value, max) {
  return String(value ?? '').trim().slice(0, max);
}
function makeSlug(value) {
  const tr = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' };
  return String(value || '').trim().toLocaleLowerCase('tr')
    .replace(/[çğıöşü]/g, c => tr[c]).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
function safeBytes(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}
function httpsUrl(value, label) {
  const text = cleanText(value, 2048);
  if (!text) return '';
  let parsed;
  try { parsed = new URL(text); } catch { throw new Error(label + ' geçerli bir bağlantı değil.'); }
  if (parsed.protocol !== 'https:' || !parsed.hostname) throw new Error(label + ' HTTPS kullanmalı.');
  return parsed.toString();
}
function mapGame(row) {
  return {
    id: String(row.id), slug: row.slug, title: row.title, category: row.category,
    description: row.description || '', version: row.version || '1.0.0',
    cover: row.cover_url || '', downloadUrl: row.download_url || '',
    fileName: row.file_name || '', sha256: row.sha256 || '',
    sizeBytes: Number(row.file_size_bytes) || 0,
    size: formatBytes(row.file_size_bytes), packageType: row.package_type || 'zip',
    parts: normalizeDownloadParts(row.download_parts || []),
    status: row.status || 'available', isPublished: Boolean(row.is_published),
    sortOrder: Number(row.sort_order) || 0
  };
}
function mapUpdate(row) {
  return {
    id: String(row.id), gameId: String(row.game_id), version: row.version,
    downloadUrl: row.download_url, fileName: row.file_name || '',
    sha256: row.sha256 || '', fileSizeBytes: Number(row.file_size_bytes) || 0,
    packageType: row.package_type || 'zip', releaseNotes: row.release_notes || '',
    isMandatory: Boolean(row.is_mandatory), publishedAt: row.published_at
  };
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

class CloudStore {
  constructor({ dataDirectory, safeStorage }) {
    this.baseUrl = config.url.replace(/\/+$/, '');
    this.apiKey = config.publishableKey;
    this.founderDomain = config.founderEmailDomain;
    this.sessionPath = path.join(dataDirectory, 'supabase-session.bin');
    this.safeStorage = safeStorage;
    this.session = null;
  }

  async initialize() {
    if (!this.safeStorage || !this.safeStorage.isEncryptionAvailable()) return;
    try {
      const encrypted = await fs.readFile(this.sessionPath);
      const raw = this.safeStorage.decryptString(encrypted);
      this.session = JSON.parse(raw);
      if (!this.session || !this.session.refresh_token) this.session = null;
    } catch (error) {
      if (error.code !== 'ENOENT') await this.clearSession();
    }
  }

  async saveSession(payload) {
    if (!payload || !payload.access_token || !payload.refresh_token) return;
    if (!this.safeStorage || !this.safeStorage.isEncryptionAvailable()) {
      throw new Error('Windows güvenli oturum depolaması kullanılamıyor. Oturum kaydedilmedi.');
    }
    const session = {
      access_token: payload.access_token,
      refresh_token: payload.refresh_token,
      expires_at: Number(payload.expires_at) ||
        Math.floor(Date.now() / 1000) + (Number(payload.expires_in) || 3600)
    };
    const encrypted = this.safeStorage.encryptString(JSON.stringify(session));
    await fs.mkdir(path.dirname(this.sessionPath), { recursive: true });
    const temporary = this.sessionPath + '.tmp';
    await fs.writeFile(temporary, encrypted, { mode: 0o600 });
    await fs.rename(temporary, this.sessionPath);
    this.session = session;
  }

  async clearSession() {
    this.session = null;
    try { await fs.unlink(this.sessionPath); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  async accessToken() {
    if (!this.session) return null;
    if (Number(this.session.expires_at) > Math.floor(Date.now() / 1000) + 90) {
      return this.session.access_token;
    }
    try {
      const payload = await this.request('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST', auth: false, body: { refresh_token: this.session.refresh_token }
      });
      await this.saveSession(payload);
      return this.session.access_token;
    } catch (error) {
      if (error.status === 400 || error.status === 401) await this.clearSession();
      throw error;
    }
  }

  async request(endpoint, options = {}) {
    const method = options.method || 'GET';
    const token = options.auth === false ? this.apiKey : (await this.accessToken()) || this.apiKey;
    const headers = {
      apikey: this.apiKey,
      Authorization: 'Bearer ' + token,
      Accept: 'application/json',
      ...(options.headers || {})
    };
    let body;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }
    let response;
    try {
      response = await fetch(this.baseUrl + endpoint, {
        method, headers, body, signal: AbortSignal.timeout(20000)
      });
    } catch (error) {
      throw new Error('GameZone bulut sunucusuna bağlanılamadı: ' + error.message);
    }
    const text = await response.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = { message: text }; }
    }
    if (!response.ok) {
      const error = new Error(data?.msg || data?.message || data?.error_description ||
        ('Supabase isteği başarısız (' + response.status + ').'));
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async signIn(email, password) {
    const result = await this.request('/auth/v1/token?grant_type=password', {
      method: 'POST', auth: false, body: { email, password }
    });
    await this.saveSession(result);
    return this.getIdentity();
  }

  async registerMember(input) {
    const email = cleanText(input?.email, 254).toLowerCase();
    const password = String(input?.password || '');
    const displayName = cleanText(input?.displayName, 40) || 'GameZone Üyesi';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Geçerli bir e-posta adresi gir.');
    if (password.length < 10 || password.length > 128) throw new Error('Şifre 10-128 karakter arasında olmalı.');
    const result = await this.request('/auth/v1/signup', {
      method: 'POST', auth: false,
      body: { email, password, data: { display_name: displayName } }
    });
    if (result?.access_token && result?.refresh_token) {
      await this.saveSession(result);
      return { signedIn: true, identity: await this.getIdentity() };
    }
    return { signedIn: false, confirmationRequired: true, email };
  }

  async signInFounder(input) {
    const username = cleanText(input?.username, 32);
    const password = String(input?.password || '');
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
      throw new Error('Kurucu kullanıcı adı 3-32 karakter olmalı; harf, rakam, nokta, tire ve alt çizgi kullan.');
    }
    if (!password) throw new Error('Kurucu şifresini gir.');
    const email = username.toLowerCase() + '@' + this.founderDomain;
    const identity = await this.signIn(email, password);
    if (!identity.isAdmin) {
      await this.clearSession();
      throw new Error('Bu hesap kurucu yetkisine sahip değil. Supabase proje sahibi admin rolünü tanımlamalı.');
    }
    return {
      configured: true, authenticated: true, username,
      email: null
    };
  }

  async signOut() {
    try {
      if (this.session) {
        await this.request('/auth/v1/logout', { method: 'POST' });
      }
    } finally {
      await this.clearSession();
    }
    return true;
  }

  async getIdentity() {
    if (!this.session) {
      return { authenticated: false, isAdmin: false, user: null, profile: null };
    }
    let user;
    try {
      user = await this.request('/auth/v1/user');
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        await this.clearSession();
        return { authenticated: false, isAdmin: false, user: null, profile: null };
      }
      throw error;
    }
    const [profiles, roles] = await Promise.all([
      this.request('/rest/v1/profiles?select=display_name&id=eq.' + encodeURIComponent(user.id)),
      this.request('/rest/v1/user_roles?select=role&user_id=eq.' + encodeURIComponent(user.id))
    ]);
    const profile = Array.isArray(profiles) ? profiles[0] : null;
    const isAdmin = Array.isArray(roles) && roles.some(row => row.role === 'admin');
    return {
      authenticated: true, isAdmin, user,
      profile: {
        id: user.id,
        kind: isAdmin ? 'founder' : 'member',
        displayName: profile?.display_name || user.user_metadata?.display_name || 'GameZone Üyesi',
        email: user.email || ''
      }
    };
  }

  async appState() {
    let connected = false;
    try {
      await this.request('/rest/v1/games?select=id&limit=1', { auth: false });
      connected = true;
    } catch {}
    let identity = { authenticated: false, isAdmin: false, user: null, profile: null };
    try { identity = await this.getIdentity(); } catch {}
    const email = identity.user?.email || '';
    const founderUsername = identity.isAdmin && email.toLowerCase().endsWith('@' + this.founderDomain)
      ? email.slice(0, -(this.founderDomain.length + 1)) : null;
    return {
      connected, authenticated: identity.authenticated, isAdmin: identity.isAdmin,
      profile: identity.profile, founderUsername
    };
  }

  async getProfile() {
    const identity = await this.getIdentity();
    return identity.profile;
  }

  async updateProfile(input) {
    const identity = await this.getIdentity();
    if (!identity.authenticated) throw new Error('Profilini güncellemek için üyelik girişi yapmalısın.');
    const displayName = cleanText(input?.displayName, 40) || 'GameZone Üyesi';
    await this.request('/rest/v1/profiles?id=eq.' + encodeURIComponent(identity.user.id), {
      method: 'PATCH', body: { display_name: displayName },
      headers: { Prefer: 'return=minimal' }
    });
    return { ...identity.profile, displayName };
  }

  async listGames() {
    let isAdmin = false;
    try {
      const identity = await this.getIdentity();
      isAdmin = Boolean(identity?.isAdmin);
    } catch (error) {
      console.warn('GameZone admin identity could not be resolved; using the public catalogue:', error.message);
    }

    const query = new URLSearchParams({ select: '*', order: 'sort_order.asc,title.asc' });
    if (!isAdmin) {
      query.set('is_published', 'eq.true');
      query.set('status', 'eq.available');
    }
    const rows = await this.request(
      '/rest/v1/games?' + query.toString(),
      isAdmin ? {} : { auth: false }
    );
    return Array.isArray(rows) ? rows.map(mapGame) : [];
  }

  async getFavorites() {
    const identity = await this.getIdentity();
    if (!identity.authenticated) throw new Error('Üye oturumu bulunamadı.');
    const rows = await this.request('/rest/v1/favorites?select=game_id&order=created_at.desc');
    return Array.isArray(rows) ? rows.map(row => String(row.game_id)) : [];
  }

  async saveFavorites(ids) {
    const identity = await this.getIdentity();
    if (!identity.authenticated) throw new Error('Favorileri buluta kaydetmek için giriş yapmalısın.');
    const clean = Array.isArray(ids)
      ? [...new Set(ids.filter(id => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)))].slice(0, 500)
      : [];
    await this.request('/rest/v1/favorites?user_id=eq.' + encodeURIComponent(identity.user.id), {
      method: 'DELETE', headers: { Prefer: 'return=minimal' }
    });
    if (clean.length) {
      await this.request('/rest/v1/favorites', {
        method: 'POST', body: clean.map(gameId => ({ user_id: identity.user.id, game_id: gameId })),
        headers: { Prefer: 'return=minimal' }
      });
    }
    return clean;
  }

  async saveGame(input) {
    const title = cleanText(input?.title, 120);
    const category = cleanText(input?.category, 300);
    const version = cleanText(input?.version, 40) || '1.0.0';
    const slug = makeSlug(input?.slug || title);
    if (!title || !category || !slug) throw new Error('Oyun adı ve kategorisi zorunlu.');
    const size = safeBytes(input?.fileSizeBytes);
    const parts = normalizeDownloadParts(input?.parts || []);
    const downloadUrl = httpsUrl(input?.downloadUrl, 'İndirme bağlantısı');
    if (!downloadUrl && parts.length === 0) {
      throw new Error('Doğrudan indirme bağlantısı veya en az iki oyun parçası eklemelisin.');
    }
    const sha256 = cleanText(input?.sha256, 64).toLowerCase();
    if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('SHA-256 64 karakterlik hex olmalı.');
    const published = Boolean(input?.isPublished);
    const row = {
      slug, title, category, description: cleanText(input?.description, 2000), version,
      cover_url: httpsUrl(input?.coverUrl, 'Kapak görseli'), download_url: downloadUrl,
      download_parts: parts,
      file_name: cleanText(input?.fileName, 180), sha256, file_size_bytes: size,
      package_type: ['zip', 'installer', 'portable'].includes(input?.packageType) ? input.packageType : 'zip',
      status: published ? 'available' : 'draft', is_published: published,
      sort_order: safeBytes(input?.sortOrder)
    };
    let result;
    if (input?.id && /^[0-9a-f-]{36}$/i.test(String(input.id))) {
      result = await this.request('/rest/v1/games?id=eq.' + encodeURIComponent(input.id), {
        method: 'PATCH', body: row, headers: { Prefer: 'return=representation' }
      });
    } else {
      result = await this.request('/rest/v1/games', {
        method: 'POST', body: row, headers: { Prefer: 'return=representation' }
      });
    }
    if (!Array.isArray(result) || !result[0]) throw new Error('Oyun kaydı sunucudan dönmedi.');
    return mapGame(result[0]);
  }

  async deleteGame(id) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw new Error('Geçersiz oyun kaydı.');
    await this.request('/rest/v1/games?id=eq.' + encodeURIComponent(id), {
      method: 'DELETE', headers: { Prefer: 'return=minimal' }
    });
    return true;
  }

  async listUpdates(gameId) {
    const query = new URLSearchParams({ select: '*', order: 'published_at.desc' });
    if (gameId) query.set('game_id', 'eq.' + String(gameId));
    const rows = await this.request('/rest/v1/game_updates?' + query.toString());
    return Array.isArray(rows) ? rows.map(mapUpdate) : [];
  }

  async publishUpdate(input) {
    const gameId = String(input?.gameId || '');
    const version = cleanText(input?.version, 40);
    const downloadUrl = cleanText(input?.downloadUrl, 2048);
    if (!/^[0-9a-f-]{36}$/i.test(gameId) || !version || !/^https:\/\/[^/]+/i.test(downloadUrl)) {
      throw new Error('Oyun, sürüm ve HTTPS yama bağlantısı zorunlu.');
    }
    const sha256 = cleanText(input?.sha256, 64).toLowerCase();
    if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('SHA-256 64 karakterlik hex olmalı.');
    const result = await this.request('/rest/v1/game_updates', {
      method: 'POST',
      body: {
        game_id: gameId, version, download_url: downloadUrl,
        file_name: cleanText(input?.fileName, 180), sha256,
        file_size_bytes: safeBytes(input?.fileSizeBytes),
        package_type: ['zip', 'installer', 'portable'].includes(input?.packageType) ? input.packageType : 'zip',
        release_notes: cleanText(input?.releaseNotes, 3000),
        is_mandatory: Boolean(input?.isMandatory)
      },
      headers: { Prefer: 'return=representation' }
    });
    if (!Array.isArray(result) || !result[0]) throw new Error('Yama kaydı sunucudan dönmedi.');
    return mapUpdate(result[0]);
  }
}

module.exports = CloudStore;
