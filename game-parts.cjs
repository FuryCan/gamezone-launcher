'use strict';

function normalizeDownloadParts(value) {
  if (value === undefined || value === null || value === '') return [];
  if (!Array.isArray(value)) throw new Error('Oyun parçaları liste biçiminde olmalı.');
  if (value.length === 0) return [];
  if (value.length < 2 || value.length > 20) {
    throw new Error('Çok parçalı paket en az 2, en fazla 20 parça içermeli.');
  }
  return value.map((part, index) => {
    if (!part || typeof part !== 'object' || Array.isArray(part)) {
      throw new Error('Parça ' + (index + 1) + ' bilgisi geçersiz.');
    }
    const name = String(part.name ?? '').trim().slice(0, 60);
    const urlText = String(part.url ?? '').trim().slice(0, 2048);
    const fileName = String(part.fileName ?? part.file_name ?? '').trim().slice(0, 180);
    const sha256 = String(part.sha256 ?? '').trim().toLowerCase();
    if (!name) throw new Error('Parça ' + (index + 1) + ' için ad girilmeli.');
    if (!urlText) throw new Error(name + ' için indirme bağlantısı girilmeli.');
    let url;
    try { url = new URL(urlText); } catch { throw new Error(name + ' için geçerli bir bağlantı girilmeli.'); }
    if (url.protocol !== 'https:' || !url.hostname) throw new Error(name + ' bağlantısı HTTPS kullanmalı.');
    if (!fileName || /[<>:"/\\|?*\u0000-\u001f]/.test(fileName) ||
        fileName === '.' || fileName === '..' || /[. ]$/.test(fileName) ||
        !/\.[a-z0-9]{1,12}$/i.test(fileName)) {
      throw new Error(name + ' için geçerli bir dosya adı girilmeli (ör. oyun.part1.rar).');
    }
    if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) throw new Error(name + ' için SHA-256 64 karakterlik hex olmalı.');
    const rawSize = Number(part.sizeBytes ?? part.fileSizeBytes ?? 0);
    const sizeBytes = Number.isSafeInteger(rawSize) && rawSize >= 0 ? rawSize : 0;
    return { name, url: url.toString(), fileName, sha256, sizeBytes };
  });
}

module.exports = normalizeDownloadParts;
