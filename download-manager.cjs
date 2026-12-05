'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

function throwIfAborted(signal) {
  if (!signal?.aborted) return;
  const reason = signal.reason;
  if (reason instanceof Error) throw reason;
  const error = new Error('İndirme işlemi durduruldu.');
  error.name = 'AbortError';
  throw error;
}

function validateHttpsUrl(value) {
  let url;
  try {
    url = new URL(String(value || ''));
  } catch {
    throw new Error('İndirme bağlantısı geçerli bir URL değil.');
  }
  if (url.protocol !== 'https:' || !url.hostname) {
    throw new Error('İndirme adresi HTTPS olmalı.');
  }
  return url;
}

function safeFileName(value) {
  const base = path.basename(String(value || ''))
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim();
  if (!base || base === '.' || base === '..') return 'game-download.bin';
  const deviceName = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])($|[.])/i;
  const safeBase = deviceName.test(base) ? '_' + base : base;
  return safeBase.slice(0, 170);
}

function validSha256(value) {
  return !value || /^[a-f0-9]{64}$/i.test(String(value));
}

function makeDownloadFileName(title, fileName, packageType = 'zip') {
  let candidate = String(fileName || '').trim();
  if (!candidate) {
    const stem = String(title || 'game-download').normalize('NFKC')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
      .trim().replace(/\s+/g, '-').replace(/^[. ]+|[. ]+$/g, '') || 'game-download';
    candidate = stem + (packageType === 'installer' ? '.exe' : '.zip');
  } else if (!path.extname(candidate)) {
    candidate += packageType === 'installer' ? '.exe' : '.zip';
  }
  return safeFileName(candidate);
}

function extractContentDispositionFilename(value) {
  const header = String(value || '');
  const extended = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(header);
  let candidate = '';
  if (extended) {
    candidate = extended[1].trim().replace(/^["']|["']$/g, '');
    try { candidate = decodeURIComponent(candidate); } catch {}
  } else {
    const ordinary = /filename\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;]+))/i.exec(header);
    candidate = ordinary ? (ordinary[1] || ordinary[2] || ordinary[3] || '').trim() : '';
  }
  const clean = safeFileName(candidate.replace(/^["']|["']$/g, ''));
  return candidate && path.extname(clean) ? clean : '';
}

function publicJob(job) {
  return {
    id: job.id,
    gameId: job.gameId,
    title: job.title,
    fileName: job.fileName,
    status: job.status,
    bytesDownloaded: job.bytesDownloaded || 0,
    totalBytes: job.totalBytes || 0,
    percent: job.totalBytes > 0
      ? Math.min(100, Math.floor((job.bytesDownloaded / job.totalBytes) * 100))
      : 0,
    packageType: job.packageType || 'zip',
    error: job.error || null,
    createdAt: job.createdAt,
    completedAt: job.completedAt || null
  };
}


function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([a-f0-9]+);/gi, (_match, code) => String.fromCodePoint(parseInt(code, 16)));
}
function htmlAttribute(tag, name) {
  const attributes = String(tag || '').matchAll(/([a-z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi);
  for (const match of attributes) {
    if (match[1].toLowerCase() === name.toLowerCase()) return decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return '';
}
function isGoogleHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return host === 'google.com' || host.endsWith('.google.com') || host === 'googleusercontent.com' || host.endsWith('.googleusercontent.com');
}
function isMediaFireHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return host === 'mediafire.com' || host.endsWith('.mediafire.com');
}
function shareProvider(value) {
  let url;
  try { url = value instanceof URL ? value : new URL(String(value || '')); } catch { return ''; }
  if (url.hostname.toLowerCase() === 'drive.google.com' || url.hostname.toLowerCase() === 'drive.usercontent.google.com') return 'google-drive';
  if (isMediaFireHost(url.hostname)) return 'mediafire';
  return '';
}
function googleDriveFileId(url) {
  const pathMatch = /^\/file\/d\/([^/]+)/i.exec(url.pathname);
  return pathMatch?.[1] || url.searchParams.get('id') || '';
}
function googleDriveDownloadUrl(value) {
  const url = validateHttpsUrl(value);
  if (url.hostname.toLowerCase() !== 'drive.google.com') return url.toString();
  const id = googleDriveFileId(url);
  if (!id) return url.toString();
  const direct = new URL('https://drive.google.com/uc');
  direct.searchParams.set('export', 'download');
  direct.searchParams.set('id', id);
  const resourceKey = url.searchParams.get('resourcekey');
  if (resourceKey) direct.searchParams.set('resourcekey', resourceKey);
  const confirm = url.searchParams.get('confirm');
  if (confirm) direct.searchParams.set('confirm', confirm);
  return direct.toString();
}
function responseCookieHeader(headers) {
  if (!headers) return '';
  let values = [];
  if (typeof headers.getSetCookie === 'function') values = headers.getSetCookie();
  else {
    const combined = headers.get('set-cookie');
    if (combined) values = combined.split(/,(?=\s*[^;,=\s]+=[^;,]+)/);
  }
  return values.map(value => String(value).split(';', 1)[0].trim()).filter(Boolean).join('; ');
}
function extractGoogleDriveConfirmation(html, fileId, headers, pageUrl) {
  const formTag = /<form\b[^>]*>/i.exec(String(html || ''))?.[0] || '';
  if (formTag) {
    const formStart = String(html).indexOf(formTag) + formTag.length;
    const formEnd = String(html).indexOf('</form>', formStart);
    const body = formEnd >= 0 ? String(html).slice(formStart, formEnd) : '';
    const action = htmlAttribute(formTag, 'action');
    const method = (htmlAttribute(formTag, 'method') || 'get').toLowerCase();
    if (action && method === 'get') {
      const target = new URL(action, pageUrl);
      for (const input of body.matchAll(/<input\b[^>]*>/gi)) {
        const name = htmlAttribute(input[0], 'name');
        if (name) target.searchParams.append(name, htmlAttribute(input[0], 'value'));
      }
      if (fileId && !target.searchParams.has('id')) target.searchParams.set('id', fileId);
      if (!target.searchParams.has('export')) target.searchParams.set('export', 'download');
      const source = new URL(pageUrl);
      if (source.searchParams.has('resourcekey') && !target.searchParams.has('resourcekey')) target.searchParams.set('resourcekey', source.searchParams.get('resourcekey'));
      return { url: validateHttpsUrl(target.toString()).toString(), cookie: responseCookieHeader(headers) };
    }
  }
  const anchors = String(html || '').match(/<a\b[^>]*>/gi) || [];
  for (const tag of anchors) {
    if (htmlAttribute(tag, 'id').toLowerCase() !== 'uc-download-link') continue;
    const href = htmlAttribute(tag, 'href');
    if (href) return { url: validateHttpsUrl(new URL(href, pageUrl).toString()).toString(), cookie: responseCookieHeader(headers) };
  }
  const cookies = responseCookieHeader(headers);
  const warning = /(?:^|;\s*)download_warning_[^=]+=([^;]+)/i.exec(cookies);
  if (warning && fileId) {
    const target = new URL('https://drive.usercontent.google.com/download');
    target.searchParams.set('id', fileId);
    target.searchParams.set('export', 'download');
    target.searchParams.set('confirm', warning[1]);
    const source = new URL(pageUrl);
    if (source.searchParams.has('resourcekey')) target.searchParams.set('resourcekey', source.searchParams.get('resourcekey'));
    return { url: target.toString(), cookie: cookies };
  }
  return null;
}
function extractMediaFireDownloadUrl(html, pageUrl) {
  const anchors = String(html || '').match(/<a\b[^>]*>/gi) || [];
  const button = anchors.find(tag => htmlAttribute(tag, 'id').toLowerCase() === 'downloadbutton');
  const href = button ? htmlAttribute(button, 'href') : '';
  if (!href) return '';
  return validateHttpsUrl(new URL(href, pageUrl).toString()).toString();
}

class DownloadManager {
  constructor({ dataDirectory, defaultDirectory, onChange = () => {}, fetchImpl = globalThis.fetch }) {
    this.dataDirectory = dataDirectory;
    this.defaultDirectory = defaultDirectory;
    this.onChange = onChange;
    this.fetchImpl = fetchImpl;
    this.jobs = new Map();
    this.activeId = null;
    this.activeIds = new Set();
    this.maxConcurrentDownloads = 3;
    this.persistTimer = null;
    this.queueFile = path.join(dataDirectory, 'download-queue.json');
  }

  async initialize() {
    await fs.mkdir(this.defaultDirectory, { recursive: true });
    try {
      const rows = JSON.parse(await fs.readFile(this.queueFile, 'utf8'));
      if (Array.isArray(rows)) {
        for (const row of rows) {
          if (!row || typeof row.id !== 'string' || !row.id) continue;
          const restored = {
            ...row,
            abortController: null,
            stopReason: null,
            resumeRequested: false,
            status: row.status === 'downloading' ? 'paused' : row.status,
            error: row.status === 'downloading' ? 'Uygulama kapanınca indirme durduruldu.' : row.error
          };
          this.jobs.set(restored.id, restored);
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('Download queue could not be loaded:', error);
    }
    this.emitChange();
    this.pump();
  }

  list() {
    return [...this.jobs.values()]
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      .map(publicJob);
  }

  snapshot() {
    return this.list();
  }

  emitChange() {
    this.onChange(this.snapshot());
    this.schedulePersist();
  }

  schedulePersist() {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(async () => {
      this.persistTimer = null;
      const rows = [...this.jobs.values()].map(job => {
        const { abortController, runPromise, ...saved } = job;
        return saved;
      });
      const temporary = this.queueFile + '.tmp';
      try {
        await fs.writeFile(temporary, JSON.stringify(rows, null, 2), 'utf8');
        await fs.rename(temporary, this.queueFile);
      } catch (error) {
        console.error('Download queue could not be saved:', error);
      }
    }, 250);
  }

  async add(input) {
    const url = validateHttpsUrl(input?.url);
    const packageType = ['zip', 'installer', 'portable'].includes(input?.packageType)
      ? input.packageType : 'zip';
    const hasCustomFileName = Boolean(String(input?.fileName || '').trim());
    const requestedName = makeDownloadFileName(input?.title, input?.fileName, packageType);
    const directory = this.defaultDirectory;
    await fs.mkdir(directory, { recursive: true });
    const id = crypto.randomUUID();
    const filePath = await this.reserveFilePath(directory, requestedName);
    const fileName = path.basename(filePath);
    const partPath = filePath + '.part';
    const job = {
      id,
      gameId: String(input?.gameId || ''),
      title: String(input?.title || 'Oyun indirmesi').slice(0, 150),
      url: url.toString(),
      fileName,
      filePath,
      partPath,
      directory,
      sha256: String(input?.sha256 || '').toLowerCase(),
      packageType,
      autoFileName: !hasCustomFileName,
      stopReason: null,
      resumeRequested: false,
      status: 'queued',
      bytesDownloaded: 0,
      totalBytes: 0,
      createdAt: new Date().toISOString(),
      completedAt: null,
      error: null,
      abortController: null
    };

    if (!validSha256(job.sha256)) throw new Error('SHA-256 değeri 64 karakterlik hex olmalı.');
    this.jobs.set(id, job);
    this.emitChange();
    this.pump();
    return publicJob(job);
  }

  async reserveFilePath(directory, fileName) {
    const extension = path.extname(fileName);
    const stem = path.basename(fileName, extension);
    for (let index = 1; index <= 999; index += 1) {
      const candidateName = index === 1 ? fileName : stem + ' (' + index + ')' + extension;
      const candidate = path.join(directory, candidateName);
      const normalized = candidate.toLocaleLowerCase();
      const reserved = [...this.jobs.values()].some(job =>
        [job.filePath, job.partPath].filter(Boolean)
          .some(value => value.toLocaleLowerCase() === normalized)
      );
      if (reserved) continue;
      let occupied = false;
      for (const testPath of [candidate, candidate + '.part']) {
        try {
          await fs.access(testPath);
          occupied = true;
          break;
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      if (!occupied) return candidate;
    }
    throw new Error('Bu klasörde aynı adlı çok fazla dosya var.');
  }

  async pause(id) {
    const job = this.jobs.get(id);
    if (!job || !['queued', 'downloading'].includes(job.status)) return false;

    job.stopReason = 'paused';
    job.resumeRequested = false;
    job.error = null;

    if (!this.activeIds.has(id)) {
      job.status = 'paused';
      this.emitChange();
      return true;
    }

    job.status = 'pausing';
    job.abortController?.abort(new Error('Kullanıcı indirmeyi duraklattı.'));
    this.emitChange();

    // Wait until fetch, stream and file handles have settled.
    if (job.runPromise) await job.runPromise;
    if (job.status === 'pausing') {
      job.status = 'paused';
      this.emitChange();
    }
    return true;
  }

  async resume(id) {
    const job = this.jobs.get(id);
    if (!job || !['paused', 'error'].includes(job.status)) return false;
    if (this.activeIds.has(id) && job.abortController) {
      job.resumeRequested = true;
      job.error = null;
      this.emitChange();
      return true;
    }
    job.stopReason = null;
    job.resumeRequested = false;
    job.error = null;
    job.status = 'queued';
    this.emitChange();
    this.pump();
    return true;
  }

  async cancel(id) {
    const job = this.jobs.get(id);
    if (!job || ['completed', 'cancelled', 'cancelling'].includes(job.status)) return false;

    job.stopReason = 'cancelled';
    job.resumeRequested = false;
    if (!this.activeIds.has(id)) {
      job.status = 'cancelled';
      await fs.rm(job.partPath, { force: true }).catch(() => {});
      await fs.rm(job.filePath, { force: true }).catch(() => {});
      this.emitChange();
      return true;
    }

    job.status = 'cancelling';
    job.abortController?.abort(new Error('İndirme iptal edildi.'));
    this.emitChange();

    // Do not return until the active response stream and file writer are closed.
    if (job.runPromise) await job.runPromise;
    if (job.status !== 'cancelled') {
      job.status = 'cancelled';
      await fs.rm(job.partPath, { force: true }).catch(() => {});
      await fs.rm(job.filePath, { force: true }).catch(() => {});
      this.emitChange();
    }
    return true;
  }

  async clearFinished() {
    for (const [id, job] of this.jobs) {
      if (['completed', 'cancelled'].includes(job.status)) this.jobs.delete(id);
    }
    this.emitChange();
    return true;
  }

  setMaxConcurrentDownloads(value) {
    const limit = Number(value);
    if (!Number.isInteger(limit) || limit < 1 || limit > 6) {
      throw new Error('Eşzamanlı indirme sayısı 1 ile 6 arasında olmalı.');
    }
    this.maxConcurrentDownloads = limit;
    this.pump();
    return this.maxConcurrentDownloads;
  }

  async pump() {
    while (this.activeIds.size < this.maxConcurrentDownloads) {
      const job = [...this.jobs.values()].find(item =>
        item.status === 'queued' && !this.activeIds.has(item.id)
      );
      if (!job) return;
      this.activeIds.add(job.id);
      this.activeId = this.activeIds.values().next().value || null;
      const runPromise = this.runJob(job);
      job.runPromise = runPromise;
      void runPromise;
    }
  }

  async runJob(job) {
    job.status = 'downloading';
    job.error = null;
    job.abortController = new AbortController();
    this.emitChange();

    try {
      await this.download(job);
      if (job.status === 'downloading') {
        job.status = 'completed';
        job.completedAt = new Date().toISOString();
        job.error = null;
      }
    } catch (error) {
      if (job.stopReason !== 'paused' && job.stopReason !== 'cancelled' && job.status !== 'cancelled') {
        job.status = 'error';
        job.error = error?.message || 'İndirme başarısız.';
      }
    } finally {
      const cancelled = job.stopReason === 'cancelled' ||
        job.status === 'cancelling' || job.status === 'cancelled';
      const shouldResume = job.stopReason === 'paused' && job.resumeRequested && !cancelled;

      if (cancelled) {
        job.status = 'cancelled';
        await fs.rm(job.partPath, { force: true }).catch(() => {});
        await fs.rm(job.filePath, { force: true }).catch(() => {});
      } else if (shouldResume) {
        job.status = 'queued';
      } else if (job.stopReason === 'paused' || job.status === 'pausing' || job.status === 'paused') {
        job.status = 'paused';
      }

      job.abortController = null;
      job.stopReason = null;
      job.resumeRequested = false;
      this.activeIds.delete(job.id);
      this.activeId = this.activeIds.values().next().value || null;
      job.runPromise = null;
      this.emitChange();
      setImmediate(() => this.pump());
    }
  }

  async fetchFollowingRedirects(value, signal, offset = 0, extraHeaders = {}) {
    let url = validateHttpsUrl(value);
    let cookies = String(extraHeaders.Cookie || '');
    for (let attempt = 0; attempt <= 7; attempt += 1) {
      const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36',
        Accept: '*/*',
        ...extraHeaders
      };
      if (offset > 0) headers.Range = 'bytes=' + offset + '-';
      if (isGoogleHost(url.hostname) && cookies) headers.Cookie = cookies;
      else delete headers.Cookie;
      throwIfAborted(signal);
      const response = await this.fetchImpl(url, { method: 'GET', headers, redirect: 'manual', signal });
      throwIfAborted(signal);
      if (isGoogleHost(url.hostname)) {
        const received = responseCookieHeader(response.headers);
        if (received) cookies = [cookies, received].filter(Boolean).join('; ');
      }
      if (!REDIRECT_CODES.has(response.status)) return { response, url };
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      if (!location) throw new Error('İndirme sunucusu geçersiz yönlendirme döndürdü.');
      url = validateHttpsUrl(new URL(location, url).toString());
    }
    throw new Error('İndirme bağlantısı çok fazla yönlendirme yaptı.');
  }

  async requestWithSafeRedirects(job, signal, offset) {
    const sourceUrl = validateHttpsUrl(job.url);
    const provider = shareProvider(sourceUrl);
    const startUrl = provider === 'google-drive' ? googleDriveDownloadUrl(sourceUrl) : sourceUrl.toString();
    // Fetch share pages without a byte range, but preserve resume requests for direct URLs.
    let result = await this.fetchFollowingRedirects(startUrl, signal, provider ? 0 : offset);
    let response = result.response;
    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) {
      const html = await response.text();
      throwIfAborted(signal);
      let resolved = null;
      if (provider === 'google-drive' || shareProvider(result.url) === 'google-drive') {
        resolved = extractGoogleDriveConfirmation(html, googleDriveFileId(sourceUrl), response.headers, result.url);
      } else if (provider === 'mediafire' || shareProvider(result.url) === 'mediafire') {
        const directUrl = extractMediaFireDownloadUrl(html, result.url);
        if (directUrl) resolved = { url: directUrl, referer: result.url };
      }
      if (!resolved) {
        if (provider === 'google-drive') throw new Error('Google Drive dosyası doğrudan indirilemedi. Dosya paylaşımını “Bağlantıya sahip herkes görüntüleyebilir” yap; kota, erişim veya onay engeli varsa Drive indirme sayfasını kontrol et.');
        if (provider === 'mediafire') throw new Error('MediaFire indirme bağlantısı sayfadan alınamadı. Tek dosyalık herkese açık paylaşım linki kullan; klasör, özel veya doğrulama isteyen bağlantılar otomatik indirilemeyebilir.');
        throw new Error('Bu bağlantı dosyanın kendisi yerine bir web sayfası açıyor. Google Drive/MediaFire paylaşım linki veya doğrudan HTTPS dosya bağlantısı kullan.');
      }
      const headers = {};
      if (resolved.cookie) headers.Cookie = resolved.cookie;
      if (resolved.referer) headers.Referer = resolved.referer;
      result = await this.fetchFollowingRedirects(resolved.url, signal, offset, headers);
      response = result.response;
      throwIfAborted(signal);
    }
    const finalType = String(response.headers.get('content-type') || '').toLowerCase();
    if (finalType.includes('text/html')) {
      await response.body?.cancel().catch(() => {});
      if (provider === 'google-drive') throw new Error('Google Drive hâlâ dosya yerine onay veya erişim sayfası döndürüyor. Paylaşım iznini ve indirme kotasını kontrol et.');
      if (provider === 'mediafire') throw new Error('MediaFire dosya yerine doğrulama veya bekleme sayfası döndürdü. Bu bağlantı launcher üzerinden indirilemiyor.');
      throw new Error('İndirme adresi dosya yerine HTML sayfası döndürdü. Doğrudan dosya bağlantısı ekle.');
    }
    return response;
  }

  async applyResponseFilename(job, response) {
    if (!job.autoFileName) return;
    const suggested = extractContentDispositionFilename(response.headers.get('content-disposition'));
    if (!suggested || suggested === job.fileName) return;
    const nextPath = await this.reserveFilePath(job.directory, suggested);
    const nextPartPath = nextPath + '.part';
    try {
      await fs.rename(job.partPath, nextPartPath);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    job.filePath = nextPath;
    job.partPath = nextPartPath;
    job.fileName = path.basename(nextPath);
    job.autoFileName = false;
    this.emitChange();
  }

  async download(job) {
    const signal = job.abortController.signal;
    throwIfAborted(signal);
    let offset = 0;
    try {
      const stat = await fs.stat(job.partPath);
      offset = stat.size;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    job.bytesDownloaded = offset;

    let response = await this.requestWithSafeRedirects(job, signal, offset);
    throwIfAborted(signal);
    await this.applyResponseFilename(job, response);
    if (offset > 0 && response.status === 200) {
      await response.body?.cancel().catch(() => {});
      offset = 0;
      job.bytesDownloaded = 0;
      response = await this.requestWithSafeRedirects(job, signal, 0);
      throwIfAborted(signal);
      await this.applyResponseFilename(job, response);
    }

    if (response.status !== 200 && response.status !== 206) {
      await response.body?.cancel().catch(() => {});
      throw new Error('İndirme sunucusu HTTP ' + response.status + ' döndürdü.');
    }
    if (!response.body) throw new Error('İndirme sunucusu boş yanıt döndürdü.');

    if (response.status === 206) {
      const range = response.headers.get('content-range') || '';
      const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(range);
      if (!match || Number(match[1]) !== offset) {
        await response.body.cancel().catch(() => {});
        throw new Error('Sunucu devam ettirme için geçersiz Content-Range döndürdü.');
      }
      job.totalBytes = match[3] === '*' ? 0 : Number(match[3]);
    } else {
      job.totalBytes = Number(response.headers.get('content-length')) || 0;
    }

    let lastProgressEmission = 0;
    const meter = new Transform({
      transform: (chunk, encoding, callback) => {
        job.bytesDownloaded += chunk.length;
        const now = Date.now();
        // Bound IPC/render work when data arrives at high speed.
        if (now - lastProgressEmission >= 120) {
          lastProgressEmission = now;
          this.onChange(this.snapshot());
        }
        callback(null, chunk);
      }
    });

    await fs.mkdir(job.directory, { recursive: true });
    await pipeline(
      Readable.fromWeb(response.body),
      meter,
      require('node:fs').createWriteStream(job.partPath, {
        flags: offset > 0 ? 'a' : 'w',
        highWaterMark: 1024 * 1024
      }),
      { signal }
    );
    throwIfAborted(signal);
    this.onChange(this.snapshot());

    if (job.totalBytes > 0 && job.bytesDownloaded !== job.totalBytes) {
      throw new Error('İndirilen dosyanın boyutu beklenen değerle eşleşmiyor. Devam etmeyi deneyebilirsin.');
    }

    if (job.sha256) {
      const hash = crypto.createHash('sha256');
      const stream = require('node:fs').createReadStream(job.partPath, { signal });
      for await (const chunk of stream) {
        throwIfAborted(signal);
        hash.update(chunk);
      }
      throwIfAborted(signal);
      const actual = hash.digest('hex');
      if (actual !== job.sha256) {
        await fs.rm(job.partPath, { force: true });
        throw new Error('Dosya SHA-256 doğrulamasından geçemedi; kısmi dosya silindi.');
      }
    }

    throwIfAborted(signal);
    await fs.rm(job.filePath, { force: true });
    throwIfAborted(signal);
    await fs.rename(job.partPath, job.filePath);
    if (signal.aborted) {
      // Roll back if a pause/cancel arrives while the atomic rename is pending.
      await fs.rename(job.filePath, job.partPath).catch(() => {});
      throwIfAborted(signal);
    }
    const finalStat = await fs.stat(job.filePath);
    job.bytesDownloaded = finalStat.size;
    if (!job.totalBytes) job.totalBytes = finalStat.size;
  }

  get(id) {
    const job = this.jobs.get(id);
    return job ? publicJob(job) : null;
  }

  async completedFile(id) {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'completed') throw new Error('İndirme tamamlanmamış.');
    await fs.access(job.filePath);
    return {
      ...publicJob(job),
      filePath: job.filePath,
      directory: job.directory,
      gameId: job.gameId,
      packageType: job.packageType
    };
  }
}

DownloadManager.validateHttpsUrl = validateHttpsUrl;
DownloadManager.safeFileName = safeFileName;
DownloadManager.validSha256 = validSha256;
DownloadManager.makeDownloadFileName = makeDownloadFileName;
DownloadManager.extractContentDispositionFilename = extractContentDispositionFilename;
DownloadManager.googleDriveDownloadUrl = googleDriveDownloadUrl;
DownloadManager.extractMediaFireDownloadUrl = extractMediaFireDownloadUrl;
DownloadManager.extractGoogleDriveConfirmation = extractGoogleDriveConfirmation;
DownloadManager.shareProvider = shareProvider;
DownloadManager.publicJob = publicJob;

module.exports = DownloadManager;
