'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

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
  const deviceName = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\\.|$)/i;
  const safeBase = deviceName.test(base) ? '_' + base : base;
  return safeBase.slice(0, 170);
}

function validSha256(value) {
  return !value || /^[a-f0-9]{64}$/i.test(String(value));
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

class DownloadManager {
  constructor({ dataDirectory, defaultDirectory, onChange = () => {}, fetchImpl = globalThis.fetch }) {
    this.dataDirectory = dataDirectory;
    this.defaultDirectory = defaultDirectory;
    this.onChange = onChange;
    this.fetchImpl = fetchImpl;
    this.jobs = new Map();
    this.activeId = null;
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
        const { abortController, ...saved } = job;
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
    const requestedName = safeFileName(input?.fileName || path.basename(url.pathname) || 'game-download.bin');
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
      packageType: ['zip', 'installer', 'portable'].includes(input?.packageType)
        ? input.packageType : 'zip',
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
      try {
        await fs.access(candidate);
      } catch (error) {
        if (error.code === 'ENOENT') return candidate;
        throw error;
      }
    }
    throw new Error('Bu klasörde aynı adlı çok fazla dosya var.');
  }

  async pause(id) {
    const job = this.jobs.get(id);
    if (!job || !['queued', 'downloading'].includes(job.status)) return false;
    job.status = 'paused';
    job.error = null;
    job.abortController?.abort(new Error('Kullanıcı indirmeyi duraklattı.'));
    this.emitChange();
    return true;
  }

  async resume(id) {
    const job = this.jobs.get(id);
    if (!job || !['paused', 'error'].includes(job.status)) return false;
    job.error = null;
    job.status = 'queued';
    this.emitChange();
    this.pump();
    return true;
  }

  async cancel(id) {
    const job = this.jobs.get(id);
    if (!job || ['completed', 'cancelled'].includes(job.status)) return false;
    job.status = 'cancelled';
    job.abortController?.abort(new Error('İndirme iptal edildi.'));
    if (this.activeId !== id) await fs.rm(job.partPath, { force: true }).catch(() => {});
    this.emitChange();
    return true;
  }

  async clearFinished() {
    for (const [id, job] of this.jobs) {
      if (['completed', 'cancelled'].includes(job.status)) this.jobs.delete(id);
    }
    this.emitChange();
    return true;
  }

  async pump() {
    if (this.activeId) return;
    const job = [...this.jobs.values()].find(item => item.status === 'queued');
    if (!job) return;

    this.activeId = job.id;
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
      if (job.status !== 'paused' && job.status !== 'cancelled') {
        job.status = 'error';
        job.error = error?.message || 'İndirme başarısız.';
      }
    } finally {
      if (job.status === 'cancelled') await fs.rm(job.partPath, { force: true }).catch(() => {});
      job.abortController = null;
      if (this.activeId === job.id) this.activeId = null;
      this.emitChange();
      setImmediate(() => this.pump());
    }
  }

  async requestWithSafeRedirects(job, signal, offset) {
    let url = validateHttpsUrl(job.url);
    for (let attempt = 0; attempt <= 5; attempt += 1) {
      const headers = offset > 0 ? { Range: 'bytes=' + offset + '-' } : {};
      const response = await this.fetchImpl(url, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal
      });

      if (!REDIRECT_CODES.has(response.status)) return response;
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      if (!location) throw new Error('İndirme sunucusu geçersiz yönlendirme döndürdü.');
      url = validateHttpsUrl(new URL(location, url).toString());
    }
    throw new Error('İndirme bağlantısı çok fazla yönlendirme yaptı.');
  }

  async download(job) {
    let offset = 0;
    try {
      const stat = await fs.stat(job.partPath);
      offset = stat.size;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    job.bytesDownloaded = offset;

    let response = await this.requestWithSafeRedirects(job, job.abortController.signal, offset);
    if (offset > 0 && response.status === 200) {
      await response.body?.cancel().catch(() => {});
      offset = 0;
      job.bytesDownloaded = 0;
      response = await this.requestWithSafeRedirects(job, job.abortController.signal, 0);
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

    const meter = new Transform({
      transform: (chunk, encoding, callback) => {
        job.bytesDownloaded += chunk.length;
        this.onChange(this.snapshot());
        callback(null, chunk);
      }
    });

    await fs.mkdir(job.directory, { recursive: true });
    await pipeline(
      Readable.fromWeb(response.body),
      meter,
      require('node:fs').createWriteStream(job.partPath, { flags: offset > 0 ? 'a' : 'w' }),
      { signal: job.abortController.signal }
    );

    if (job.totalBytes > 0 && job.bytesDownloaded !== job.totalBytes) {
      throw new Error('İndirilen dosyanın boyutu beklenen değerle eşleşmiyor. Devam etmeyi deneyebilirsin.');
    }

    if (job.sha256) {
      const hash = crypto.createHash('sha256');
      const stream = require('node:fs').createReadStream(job.partPath);
      for await (const chunk of stream) hash.update(chunk);
      const actual = hash.digest('hex');
      if (actual !== job.sha256) {
        await fs.rm(job.partPath, { force: true });
        throw new Error('Dosya SHA-256 doğrulamasından geçemedi; kısmi dosya silindi.');
      }
    }

    await fs.rm(job.filePath, { force: true });
    await fs.rename(job.partPath, job.filePath);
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
DownloadManager.publicJob = publicJob;

module.exports = DownloadManager;
