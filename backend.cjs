'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createClient } = require('@supabase/supabase-js');

class BackendService {
  constructor({ app, safeStorage }) {
    this.app = app;
    this.safeStorage = safeStorage;
    this.client = null;
    this.config = null;
    this.configPath = path.join(app.getPath('userData'), 'backend-config.json');
    this.sessionPath = path.join(app.getPath('userData'), 'auth-session.enc.json');
    this.sessionCache = {};
  }

  async initialize() {
    try {
      this.config = JSON.parse(await fs.readFile(this.configPath, 'utf8'));
      if (this.config?.url && this.config?.publishableKey) this.createClient();
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('Backend config could not be loaded:', error);
    }
  }

  async readEncryptedSession() {
    if (Object.keys(this.sessionCache).length) return this.sessionCache;
    try {
      const raw = JSON.parse(await fs.readFile(this.sessionPath, 'utf8'));
      const result = {};
      for (const [key, value] of Object.entries(raw)) {
        result[key] = this.safeStorage.decryptString(Buffer.from(value, 'base64'));
      }
      this.sessionCache = result;
      return result;
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('Encrypted auth session could not be read:', error);
      return {};
    }
  }

  async writeEncryptedSession(values) {
    if (!this.safeStorage.isEncryptionAvailable()) {
      throw new Error('Windows güvenli depolaması kullanılamıyor; oturum güvenli şekilde saklanamadı.');
    }
    const encrypted = {};
    for (const [key, value] of Object.entries(values)) {
      encrypted[key] = this.safeStorage.encryptString(String(value)).toString('base64');
    }
    this.sessionCache = values;
    const temporary = this.sessionPath + '.tmp';
    await fs.writeFile(temporary, JSON.stringify(encrypted), 'utf8');
    await fs.rename(temporary, this.sessionPath);
  }

  createClient() {
    const storage = {
      getItem: async key => {
        const values = await this.readEncryptedSession();
        return values[key] ?? null;
      },
      setItem: async (key, value) => {
        const values = { ...(await this.readEncryptedSession()), [key]: value };
        await this.writeEncryptedSession(values);
      },
      removeItem: async key => {
        const values = { ...(await this.readEncryptedSession()) };
        delete values[key];
        await this.writeEncryptedSession(values);
      }
    };

    this.client = createClient(this.config.url, this.config.publishableKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
        storage,
        storageKey: 'gamezone-auth'
      }
    });
  }

  async configure({ url, publishableKey }) {
    let parsed;
    try {
      parsed = new URL(String(url || '').trim());
    } catch {
      throw new Error('Supabase URL geçerli değil.');
    }
    if (parsed.protocol !== 'https:' || !parsed.hostname) {
      throw new Error('Supabase adresi HTTPS olmalı.');
    }
    const key = String(publishableKey || '').trim();
    if (!key || /service_role|sb_secret_/i.test(key)) {
      throw new Error('Buraya yalnızca Supabase publishable/anon key yazılabilir. Secret veya service_role key kullanılamaz.');
    }
    this.config = { url: parsed.origin, publishableKey: key };
    await fs.mkdir(this.app.getPath('userData'), { recursive: true });
    await fs.writeFile(this.configPath, JSON.stringify(this.config, null, 2), 'utf8');
    this.sessionCache = {};
    await fs.rm(this.sessionPath, { force: true });
    this.createClient();
    return this.getState();
  }

  get isConfigured() {
    return Boolean(this.client);
  }

  requireClient() {
    if (!this.client) throw new Error('Önce Supabase proje adresini ve publishable key değerini Ayarlar bölümüne ekle.');
    return this.client;
  }

  async getState() {
    if (!this.client) return { configured: false, signedIn: false, isAdmin: false, email: null };
    const { data, error } = await this.client.auth.getSession();
    if (error) throw error;
    const user = data.session?.user || null;
    let isAdmin = false;
    let warning = null;
    if (user) {
      const result = await this.client.from('admin_users')
        .select('user_id')
        .eq('user_id', user.id)
        .maybeSingle();
      if (result.error && ['42P01', 'PGRST205'].includes(result.error.code)) {
        warning = 'Supabase tabloları henüz kurulmamış. Önce supabase/schema.sql dosyasını Supabase SQL Editor içinde çalıştır.';
      } else if (result.error && result.error.code !== 'PGRST116') {
        throw result.error;
      } else {
        isAdmin = Boolean(result.data);
      }
    }
    return {
      configured: true,
      signedIn: Boolean(user),
      isAdmin,
      email: user?.email || null,
      userId: user?.id || null,
      url: this.config.url,
      setupRequired: Boolean(warning),
      warning
    };
  }

  async signUp({ email, password }) {
    const client = this.requireClient();
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) throw new Error('Geçerli bir e-posta adresi gir.');
    if (String(password || '').length < 8) throw new Error('Şifre en az 8 karakter olmalı.');
    const { data, error } = await client.auth.signUp({ email: cleanEmail, password });
    if (error) throw error;
    return { user: data.user, needsEmailConfirmation: !data.session };
  }

  async signIn({ email, password }) {
    const client = this.requireClient();
    const { data, error } = await client.auth.signInWithPassword({
      email: String(email || '').trim().toLowerCase(),
      password: String(password || '')
    });
    if (error) throw error;
    return { email: data.user?.email || null };
  }

  async signOut() {
    const client = this.requireClient();
    const { error } = await client.auth.signOut();
    if (error) throw error;
    return true;
  }

  async listGames() {
    const client = this.requireClient();
    const { data, error } = await client.from('games')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('title', { ascending: true });
    if (error) throw error;
    return (data || []).map(row => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      category: row.category,
      description: row.description,
      version: row.version,
      cover: row.cover_url || '',
      downloadUrl: row.download_url || '',
      fileName: row.file_name || '',
      sha256: row.sha256 || '',
      size: row.file_size_bytes ? formatBytes(row.file_size_bytes) : (row.file_size_label || 'Belirtilmedi'),
      sizeBytes: row.file_size_bytes || 0,
      packageType: row.package_type || 'zip',
      status: row.is_published ? 'available' : 'draft',
      isPublished: Boolean(row.is_published),
      sortOrder: row.sort_order || 0
    }));
  }

  async saveGame(input) {
    const client = this.requireClient();
    const title = String(input.title || '').trim();
    const category = String(input.category || '').trim();
    const description = String(input.description || '').trim();
    const version = String(input.version || '').trim();
    const transliteration = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' };
    const slug = String(input.slug || title).trim().toLocaleLowerCase('tr')
      .replace(/[çğıöşü]/g, character => transliteration[character])
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!title || !category || !version || !slug) throw new Error('Oyun adı, kategori ve sürüm zorunludur.');

    const coverUrl = validateOptionalHttps(input.coverUrl, 'Kapak görseli');
    const downloadUrl = validateOptionalHttps(input.downloadUrl, 'İndirme adresi');
    const sha256 = String(input.sha256 || '').trim().toLowerCase();
    if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('SHA-256 64 karakter hex olmalı.');
    const row = {
      slug, title, category, description, version,
      cover_url: coverUrl || null,
      download_url: downloadUrl || null,
      file_name: String(input.fileName || '').trim() || null,
      sha256: sha256 || null,
      file_size_bytes: safeInteger(input.fileSizeBytes),
      package_type: ['zip', 'installer', 'portable'].includes(input.packageType) ? input.packageType : 'zip',
      is_published: Boolean(input.isPublished),
      sort_order: safeInteger(input.sortOrder),
      updated_at: new Date().toISOString()
    };

    const query = input.id
      ? client.from('games').update(row).eq('id', input.id).select().single()
      : client.from('games').insert(row).select().single();
    const { data, error } = await query;
    if (error) throw error;
    return data;
  }

  async deleteGame(id) {
    const { error } = await this.requireClient().from('games').delete().eq('id', id);
    if (error) throw error;
    return true;
  }

  async listUpdates(gameId) {
    const query = this.requireClient().from('game_updates')
      .select('*')
      .order('published_at', { ascending: false });
    const { data, error } = gameId ? await query.eq('game_id', gameId) : await query;
    if (error) throw error;
    return data || [];
  }

  async publishUpdate(input) {
    const client = this.requireClient();
    const gameId = String(input.gameId || '');
    const version = String(input.version || '').trim();
    const downloadUrl = validateOptionalHttps(input.downloadUrl, 'Yama indirme adresi');
    if (!gameId || !version || !downloadUrl) throw new Error('Oyun, sürüm ve indirme adresi zorunludur.');
    const sha256 = String(input.sha256 || '').trim().toLowerCase();
    if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('SHA-256 64 karakter hex olmalı.');

    const { data, error } = await client.from('game_updates').insert({
      game_id: gameId,
      version,
      download_url: downloadUrl,
      file_name: String(input.fileName || '').trim() || null,
      sha256: sha256 || null,
      file_size_bytes: safeInteger(input.fileSizeBytes),
      package_type: ['zip', 'installer', 'portable'].includes(input.packageType) ? input.packageType : 'zip',
      release_notes: String(input.releaseNotes || '').trim(),
      is_mandatory: Boolean(input.isMandatory),
      published_at: new Date().toISOString()
    }).select().single();
    if (error) throw error;
    return data;
  }
}

function validateOptionalHttps(value, label) {
  const clean = String(value || '').trim();
  if (!clean) return '';
  let url;
  try {
    url = new URL(clean);
  } catch {
    throw new Error(label + ' geçerli bir URL olmalı.');
  }
  if (url.protocol !== 'https:') throw new Error(label + ' HTTPS olmalı.');
  return url.toString();
}

function safeInteger(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function formatBytes(value) {
  if (!value) return 'Belirtilmedi';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let amount = value;
  let index = 0;
  while (amount >= 1024 && index < units.length - 1) {
    amount /= 1024;
    index += 1;
  }
  return amount.toFixed(index ? 1 : 0) + ' ' + units[index];
}

module.exports = BackendService;
