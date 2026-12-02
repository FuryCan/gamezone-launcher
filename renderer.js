'use strict';

const grid = document.getElementById('game-grid');
const filtersElement = document.getElementById('filters');
const searchInput = document.getElementById('search');
const downloadsPanel = document.getElementById('downloads-panel');
const adminPanel = document.getElementById('admin-panel');
const banner = document.getElementById('update-banner');
const modal = document.getElementById('modal');
const modalContent = document.getElementById('modal-content');
const toast = document.getElementById('toast');

let games = [];
let downloads = [];
let installedGames = {};
let appState = { version: '0.3.0', backend: { configured: false, signedIn: false, isAdmin: false } };
let activeView = 'home';
let activeCategory = 'Tümü';
let toastTimer;
let currentAuthMode = 'signin';

const FAVORITES_KEY = 'gamezone:favorites';
const readFavorites = () => {
  try {
    const result = JSON.parse(localStorage.getItem(FAVORITES_KEY) || '[]');
    return Array.isArray(result) ? result.filter(item => typeof item === 'string') : [];
  } catch {
    return [];
  }
};
let favoriteIds = new Set(readFavorites());

function safeText(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function safeUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' && url.hostname ? url.href : '';
  } catch {
    return '';
  }
}

function showToast(message, isError = false) {
  toast.textContent = message;
  toast.classList.toggle('error', isError);
  toast.classList.add('visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('visible'), 3200);
}

function formatBytes(value) {
  const bytes = Number(value) || 0;
  if (bytes <= 0) return 'Boyut bilinmiyor';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return size.toFixed(unit ? 1 : 0) + ' ' + units[unit];
}

function normalizeGame(game) {
  return {
    id: String(game.id || ''),
    slug: String(game.slug || ''),
    title: String(game.title || 'İsimsiz oyun'),
    category: String(game.category || 'Diğer'),
    description: String(game.description || ''),
    version: String(game.version || '1.0.0'),
    cover: safeUrl(game.cover || game.cover_url),
    downloadUrl: safeUrl(game.downloadUrl || game.download_url),
    fileName: String(game.fileName || game.file_name || ''),
    sha256: String(game.sha256 || ''),
    size: String(game.size || game.file_size_label || formatBytes(game.file_size_bytes)),
    sizeBytes: Number(game.sizeBytes || game.file_size_bytes) || 0,
    packageType: String(game.packageType || game.package_type || 'zip'),
    status: String(game.status || (game.is_published ? 'available' : 'draft')),
    isPublished: Boolean(game.isPublished ?? game.is_published ?? true),
    sortOrder: Number(game.sortOrder ?? game.sort_order) || 0
  };
}

function updateIdentity() {
  const backendState = appState.backend || {};
  const signedIn = Boolean(backendState.signedIn);
  document.getElementById('sidebar-user').textContent = signedIn
    ? (backendState.email || 'Üye').split('@')[0].slice(0, 18)
    : 'Misafir';
  document.getElementById('sidebar-role').textContent = backendState.isAdmin
    ? 'Yönetici'
    : signedIn ? 'GameZone üyesi' : 'Yerel profil';
  document.getElementById('account-label').textContent = signedIn ? 'Hesabım' : 'Giriş yap';
  document.getElementById('account-avatar').textContent = signedIn
    ? String(backendState.email || 'U').charAt(0).toUpperCase() : 'G';
  document.getElementById('backend-indicator').title = backendState.configured
    ? 'Çevrimiçi backend yapılandırıldı' : 'Yerel katalog modu';
  document.getElementById('backend-indicator').classList.toggle('online', Boolean(backendState.configured));
  document.getElementById('admin-nav').classList.toggle('hidden', !backendState.isAdmin);
}

async function refreshAppState() {
  appState = await window.gamezone.getAppState();
  updateIdentity();
  document.getElementById('version-label').textContent = 'Sürüm ' + appState.version;
  const folder = String(appState.downloadFolder || '').split(/[\\/]/).filter(Boolean).pop() || 'İndirilenler';
  document.getElementById('folder-label').textContent = folder.length > 17 ? folder.slice(0, 16) + '…' : folder;
}

async function refreshInstalledGames() {
  try {
    installedGames = await window.gamezone.getInstalledGames() || {};
  } catch {
    installedGames = {};
  }
}

async function loadGames() {
  const result = await window.gamezone.getGames();
  games = (result.games || []).map(normalizeGame).filter(game => game.id);
  if (result.warning) showToast(result.warning, true);
  render();
}

async function loadDownloads() {
  downloads = await window.gamezone.listDownloads();
  renderDownloadCount();
  if (activeView === 'downloads') renderDownloads();
}

function renderFavoriteCount() {
  document.getElementById('favorite-count').textContent = String(favoriteIds.size);
}

function renderDownloadCount() {
  const count = downloads.filter(item => ['queued', 'downloading', 'paused', 'error'].includes(item.status)).length;
  document.getElementById('download-count').textContent = String(count);
}

function setView(view) {
  if (view === 'admin' && !appState.backend?.isAdmin) {
    showToast('Yönetici paneli için yönetici hesabıyla giriş yapmalısın.', true);
    return;
  }

  activeView = view;
  activeCategory = 'Tümü';
  document.querySelectorAll('.nav[data-view]').forEach(button => {
    button.classList.toggle('active', button.dataset.view === view);
  });

  const config = {
    home: ['Oyun dünyana hoş geldin.', 'Kütüphaneni keşfet, oyunlarını yönet.', 'KEŞFET', 'Öne çıkan oyunlar'],
    library: ['Oyun Kütüphanesi', 'Kataloğundaki oyunları ara, indir ve başlat.', 'KÜTÜPHANE', 'Tüm oyunlar'],
    downloads: ['İndirme Kuyruğu', 'İndirme ilerlemesini takip et ve işlemleri yönet.', 'İNDİRME MERKEZİ', 'İndirmelerin'],
    favorites: ['Favorilerin', 'Daha sonra dönmek istediğin oyunlar.', 'KİŞİSEL LİSTE', 'Favori oyunların'],
    admin: ['Yönetici Paneli', 'Oyun kataloğunu ve sürüm yamalarını yönet.', 'YÖNETİM', 'Katalog yönetimi']
  }[view];

  document.getElementById('page-title').textContent = config[0];
  document.getElementById('page-subtitle').textContent = config[1];
  document.getElementById('section-eyebrow').textContent = config[2];
  document.getElementById('section-title').textContent = config[3];
  document.getElementById('hero').classList.toggle('hidden', view !== 'home');
  grid.classList.toggle('hidden', view === 'downloads' || view === 'admin');
  downloadsPanel.classList.toggle('hidden', view !== 'downloads');
  adminPanel.classList.toggle('hidden', view !== 'admin');
  render();
}

function renderFilters() {
  const categories = ['Tümü', ...new Set(games.map(game => game.category).filter(Boolean))];
  if (!categories.includes(activeCategory)) activeCategory = 'Tümü';
  filtersElement.innerHTML = categories.map(category =>
    '<button type="button" class="filter' + (category === activeCategory ? ' active' : '') +
    '" data-category="' + safeText(category) + '">' + safeText(category) + '</button>'
  ).join('');
  filtersElement.classList.toggle('hidden', activeView === 'downloads' || activeView === 'admin' || categories.length <= 1);
}

function visibleGames() {
  const query = searchInput.value.trim().toLocaleLowerCase('tr');
  return games.filter(game => {
    const viewMatch = activeView !== 'favorites' || favoriteIds.has(game.id);
    const categoryMatch = activeCategory === 'Tümü' || game.category === activeCategory;
    const queryMatch = (game.title + ' ' + game.description + ' ' + game.category)
      .toLocaleLowerCase('tr').includes(query);
    const publishedMatch = appState.backend?.isAdmin || game.status !== 'draft';
    return viewMatch && categoryMatch && queryMatch && publishedMatch;
  });
}

function gameCard(game) {
  const cover = game.cover
    ? '<img src="' + safeText(game.cover) + '" alt="" loading="lazy">'
    : '<div class="cover-placeholder"><span>GZ</span><i>✦</i></div>';
  const favorite = favoriteIds.has(game.id);
  const isInstalled = Boolean(installedGames[game.id]);
  const download = game.downloadUrl
    ? '<button type="button" class="button-download" data-action="download" data-id="' + safeText(game.id) + '">İndir <span>⇩</span></button>'
    : '<button type="button" class="button-download" disabled>Bağlantı yok</button>';
  const launch = isInstalled
    ? '<button type="button" class="button-launch" data-action="launch" data-id="' + safeText(game.id) + '">Başlat ▶</button>'
    : '';

  return '<article class="game-card"><div class="game-cover">' + cover +
    '<span class="cover-category">' + safeText(game.category) + '</span>' +
    '<button type="button" class="favorite-button' + (favorite ? ' selected' : '') +
    '" data-action="favorite" data-id="' + safeText(game.id) + '" aria-label="' +
    (favorite ? 'Favorilerden çıkar' : 'Favorilere ekle') + '">' + (favorite ? '★' : '☆') + '</button></div>' +
    '<div class="game-info"><div class="game-title-row"><h3>' + safeText(game.title) + '</h3>' +
    '<span class="game-version">v' + safeText(game.version) + '</span></div>' +
    '<p>' + safeText(game.description) + '</p><div class="game-meta"><span>' +
    safeText(game.size) + '</span><b>' + (isInstalled ? 'Kurulu' : 'Hazır') + '</b></div>' +
    '<div class="game-actions">' + download + launch +
    '<button type="button" class="button-detail" data-action="details" data-id="' + safeText(game.id) + '">Detay</button>' +
    '</div></div></article>';
}

function render() {
  renderFavoriteCount();
  renderDownloadCount();
  renderFilters();

  if (activeView === 'downloads') {
    renderDownloads();
    return;
  }
  if (activeView === 'admin') {
    renderAdmin();
    return;
  }

  const items = visibleGames();
  document.getElementById('results-count').textContent = items.length + ' oyun';
  if (!items.length) {
    const description = activeView === 'favorites'
      ? 'Henüz favori oyunun yok. Kartlardaki yıldız simgesine tıklayarak oyun ekleyebilirsin.'
      : games.length
        ? 'Aramana uygun oyun bulunamadı. Filtreleri değiştirmeyi dene.'
        : appState.backend?.configured
          ? 'Çevrimiçi katalog boş. Yönetici panelinden oyun eklenebilir.'
          : 'Yerel örnek katalog boş. Çevrimiçi katalog için Supabase ayarlarını yap.';
    grid.innerHTML = '<div class="empty-state"><span class="empty-icon">⌕</span><h3>Burada şimdilik bir şey yok</h3><p>' +
      safeText(description) + '</p></div>';
    return;
  }
  grid.innerHTML = items.map(gameCard).join('');
}

async function enqueueGame(game, update = null) {
  const source = update || game;
  const url = safeUrl(source.downloadUrl || source.download_url);
  if (!url) {
    showToast('Bu oyun için doğrudan HTTPS dosya bağlantısı eklenmemiş.', true);
    return;
  }
  try {
    await window.gamezone.addDownload({
      gameId: game.id,
      title: game.title + (update ? ' · Yama ' + update.version : ''),
      url,
      fileName: source.fileName || source.file_name || game.fileName,
      sha256: source.sha256 || game.sha256,
      packageType: source.packageType || source.package_type || game.packageType || 'zip'
    });
    showToast('İndirme kuyruğa eklendi.');
    setView('downloads');
    await loadDownloads();
  } catch (error) {
    showToast(error.message || 'İndirme kuyruğa eklenemedi.', true);
  }
}

function toggleFavorite(game) {
  if (favoriteIds.has(game.id)) favoriteIds.delete(game.id);
  else favoriteIds.add(game.id);
  localStorage.setItem(FAVORITES_KEY, JSON.stringify([...favoriteIds]));
  render();
  showToast(favoriteIds.has(game.id) ? 'Favorilerine eklendi.' : 'Favorilerden çıkarıldı.');
}

function closeModal() {
  modal.classList.add('hidden');
  modal.setAttribute('aria-hidden', 'true');
  modalContent.innerHTML = '';
}

function openModal(content, wide = false) {
  modalContent.innerHTML = content;
  document.getElementById('modal-card').classList.toggle('wide', wide);
  modal.classList.remove('hidden');
  modal.setAttribute('aria-hidden', 'false');
}

async function openDetails(game) {
  const isInstalled = Boolean(installedGames[game.id]);
  openModal(
    '<div class="modal-cover">' +
      (game.cover ? '<img class="modal-cover-image" src="' + safeText(game.cover) + '" alt="">' : '<div class="modal-cover-placeholder">GZ</div>') +
      '<span>' + safeText(game.category) + '</span></div>' +
    '<div class="modal-body"><span class="eyebrow">OYUN DETAYI</span><h2 id="modal-title">' + safeText(game.title) + '</h2>' +
    '<p class="modal-description">' + safeText(game.description) + '</p>' +
    '<div class="detail-grid"><div><small>SÜRÜM</small><b>' + safeText(game.version) + '</b></div>' +
    '<div><small>DOSYA BOYUTU</small><b>' + safeText(game.size) + '</b></div>' +
    '<div><small>KURULUM</small><b>' + (isInstalled ? 'Kurulu' : 'Kurulu değil') + '</b></div></div>' +
    '<div class="modal-actions">' +
      (game.downloadUrl ? '<button type="button" class="primary" data-action="download" data-id="' + safeText(game.id) + '">Oyunu indir <b>⇩</b></button>' : '') +
      (isInstalled ? '<button type="button" class="button-launch" data-action="launch" data-id="' + safeText(game.id) + '">Oyunu başlat ▶</button>' : '') +
      '<button type="button" class="button-detail" data-action="choose-exe" data-id="' + safeText(game.id) + '">Başlatma dosyası seç</button>' +
      '<button type="button" class="button-detail" data-action="favorite" data-id="' + safeText(game.id) + '">' +
        (favoriteIds.has(game.id) ? '★ Favorilerde' : '☆ Favorilere ekle') + '</button>' +
    '</div><div id="game-updates" class="game-updates"><p>Oyun sürümleri kontrol ediliyor…</p></div></div>'
  );

  if (appState.backend?.configured) {
    try {
      const updates = await window.gamezone.listUpdates(game.id);
      const latest = updates.find(item => item.published_at);
      const box = document.getElementById('game-updates');
      if (!box) return;
      if (!latest) {
        box.innerHTML = '<small>Bu oyun için yayınlanmış bir yama bulunamadı.</small>';
      } else {
        box.innerHTML = '<b>Son yama · v' + safeText(latest.version) + '</b><p>' +
          safeText(latest.release_notes || 'Sürüm notu eklenmemiş.') + '</p>' +
          '<button type="button" class="button-download" data-action="download-update" data-id="' +
          safeText(game.id) + '" data-update-id="' + safeText(latest.id) + '">Yamayı indir ⇩</button>';
      }
    } catch (error) {
      const box = document.getElementById('game-updates');
      if (box) box.innerHTML = '<small>Yama bilgisi alınamadı: ' + safeText(error.message) + '</small>';
    }
  } else {
    const box = document.getElementById('game-updates');
    if (box) box.innerHTML = '<small>Çevrimiçi oyun yamaları için backend bağlantısı gerekli.</small>';
  }
}

function statusLabel(status) {
  return ({
    queued: 'Sırada',
    downloading: 'İndiriliyor',
    paused: 'Duraklatıldı',
    completed: 'Tamamlandı',
    error: 'Hata',
    cancelled: 'İptal edildi'
  })[status] || status;
}

function renderDownloads() {
  downloadsPanel.classList.remove('hidden');
  grid.classList.add('hidden');
  const active = downloads.filter(item => ['queued', 'downloading', 'paused', 'error'].includes(item.status)).length;

  if (!downloads.length) {
    downloadsPanel.innerHTML = '<div class="empty-state"><span class="empty-icon">⇩</span><h3>İndirme kuyruğun boş</h3><p>Bir oyunun kartındaki İndir düğmesine bastığında indirme işlemi burada görünecek.</p></div>';
    document.getElementById('results-count').textContent = '0 indirme';
    return;
  }

  downloadsPanel.innerHTML =
    '<div class="download-toolbar"><span>' + active + ' aktif / bekleyen indirme</span>' +
    '<button type="button" class="button-detail" data-action="clear-finished">Tamamlananları temizle</button></div>' +
    downloads.map(item => {
      const progress = Number(item.percent) || 0;
      const status = safeText(statusLabel(item.status));
      const canPause = item.status === 'downloading' || item.status === 'queued';
      const canResume = item.status === 'paused' || item.status === 'error';
      return '<article class="download-card"><div class="download-top"><div class="download-symbol">⇩</div>' +
        '<div class="download-copy"><h3>' + safeText(item.title) + '</h3><p>' + safeText(item.fileName) +
        ' · ' + safeText(formatBytes(item.bytesDownloaded)) +
        (item.totalBytes ? ' / ' + safeText(formatBytes(item.totalBytes)) : '') + '</p></div>' +
        '<span class="download-status status-' + safeText(item.status) + '">' + status + '</span></div>' +
        '<div class="progress-track"><span style="width:' + (item.status === 'completed' ? 100 : progress) + '%"></span></div>' +
        '<div class="download-bottom"><span>' + (item.status === 'completed' ? 'Dosya hazır' : progress + '%') +
        (item.error ? ' · ' + safeText(item.error) : '') + '</span><div class="download-actions">' +
        (canPause ? '<button type="button" data-action="pause-download" data-id="' + safeText(item.id) + '">Duraklat</button>' : '') +
        (canResume ? '<button type="button" data-action="resume-download" data-id="' + safeText(item.id) + '">Devam et</button>' : '') +
        (item.status === 'completed' ? '<button type="button" data-action="install-download" data-id="' + safeText(item.id) + '">Kur / aç</button><button type="button" data-action="open-folder" data-id="' + safeText(item.id) + '">Klasörde göster</button>' : '') +
        (['queued', 'downloading', 'paused', 'error'].includes(item.status) ? '<button type="button" data-action="cancel-download" data-id="' + safeText(item.id) + '">İptal</button>' : '') +
        '</div></div></article>';
    }).join('');
  document.getElementById('results-count').textContent = downloads.length + ' indirme';
}

function renderAdmin() {
  const options = games.map(game => '<option value="' + safeText(game.id) + '">' + safeText(game.title) + '</option>').join('');
  adminPanel.innerHTML =
    '<div class="admin-layout">' +
      '<section class="admin-card"><div class="admin-heading"><span class="eyebrow">KATALOG</span><h3>Oyun ekle / düzenle</h3></div>' +
      '<form id="game-form" class="admin-form">' +
        '<input type="hidden" name="id">' +
        '<label>Oyun adı<input name="title" required maxlength="120" placeholder="Oyun adı"></label>' +
        '<div class="form-grid"><label>Kategori<input name="category" required placeholder="Aksiyon"></label><label>Sürüm<input name="version" required value="1.0.0"></label></div>' +
        '<label>Açıklama<textarea name="description" rows="3" placeholder="Oyun hakkında kısa bilgi"></textarea></label>' +
        '<label>Kapak görseli HTTPS adresi<input name="coverUrl" type="url" placeholder="https://..."></label>' +
        '<label>Doğrudan indirme bağlantısı<input name="downloadUrl" type="url" placeholder="https://..."></label>' +
        '<div class="form-grid"><label>Dosya adı<input name="fileName" placeholder="game.zip"></label><label>Paket türü<select name="packageType"><option value="zip">ZIP arşivi</option><option value="installer">EXE / MSI yükleyici</option><option value="portable">Taşınabilir</option></select></label></div>' +
        '<div class="form-grid"><label>Dosya boyutu (byte)<input name="fileSizeBytes" type="number" min="0" value="0"></label><label>SHA-256 (isteğe bağlı)<input name="sha256" maxlength="64" placeholder="64 karakter"></label></div>' +
        '<label class="check-label"><input type="checkbox" name="isPublished" checked> Katalogda yayınla</label>' +
        '<div class="form-actions"><button type="submit" class="primary">Kaydet</button><button type="reset" class="button-detail" id="game-reset">Formu temizle</button></div>' +
      '</form></section>' +
      '<section class="admin-card"><div class="admin-heading"><span class="eyebrow">YAYIN</span><h3>Oyun yaması yayınla</h3></div>' +
      '<form id="update-form" class="admin-form">' +
        '<label>Oyun<select name="gameId" required><option value="">Oyun seç</option>' + options + '</select></label>' +
        '<div class="form-grid"><label>Yama sürümü<input name="version" required placeholder="1.0.1"></label><label>Paket türü<select name="packageType"><option value="zip">ZIP</option><option value="installer">EXE / MSI</option><option value="portable">Taşınabilir</option></select></label></div>' +
        '<label>Doğrudan yama bağlantısı<input name="downloadUrl" type="url" required placeholder="https://..."></label>' +
        '<div class="form-grid"><label>Dosya adı<input name="fileName" placeholder="patch.zip"></label><label>Boyut (byte)<input name="fileSizeBytes" type="number" min="0" value="0"></label></div>' +
        '<label>SHA-256 (isteğe bağlı)<input name="sha256" maxlength="64" placeholder="64 karakter"></label>' +
        '<label>Sürüm notları<textarea name="releaseNotes" rows="3" placeholder="Yamadaki değişiklikler"></textarea></label>' +
        '<label class="check-label"><input type="checkbox" name="isMandatory"> Zorunlu güncelleme</label>' +
        '<button type="submit" class="primary">Yamayı yayınla</button>' +
      '</form></section>' +
    '</div>' +
    '<section class="admin-card admin-game-list"><div class="admin-heading"><span class="eyebrow">MEVCUT KAYITLAR</span><h3>Oyun kataloğu</h3></div>' +
      (games.length ? games.map(game =>
        '<div class="admin-game-row"><div><b>' + safeText(game.title) + '</b><small>v' +
        safeText(game.version) + ' · ' + safeText(game.category) + ' · ' +
        (game.isPublished ? 'Yayında' : 'Taslak') + '</small></div>' +
        '<div><button type="button" class="button-detail" data-action="edit-game" data-id="' +
        safeText(game.id) + '">Düzenle</button><button type="button" class="danger-button" data-action="delete-game" data-id="' +
        safeText(game.id) + '">Sil</button></div></div>'
      ).join('') : '<p class="muted">Henüz oyun eklenmedi.</p>') +
    '</section>';
}

function formValues(form) {
  return Object.fromEntries(new FormData(form).entries());
}

async function refreshAdminView() {
  await loadGames();
  if (activeView === 'admin') renderAdmin();
}

function openAccountModal() {
  const state = appState.backend || {};
  if (!state.configured) {
    openModal(
      '<div class="modal-body"><span class="eyebrow">BACKEND AYARLARI</span><h2 id="modal-title">Supabase bağlantısını kur</h2>' +
      '<p class="modal-description">Hesaplar ve ortak oyun kataloğu için bir Supabase projesi gereklidir. Önce SQL şemasını projendeki SQL Editor üzerinden çalıştır, ardından proje URL’sini ve publishable key değerini buraya gir.</p>' +
      '<form id="backend-form" class="admin-form">' +
        '<label>Project URL<input name="url" type="url" required placeholder="https://proje-ref.supabase.co"></label>' +
        '<label>Publishable key<input name="publishableKey" required autocomplete="off" placeholder="sb_publishable_..."></label>' +
        '<button type="submit" class="primary">Bağlantıyı kaydet</button>' +
      '</form><p class="form-hint">Secret veya service_role anahtarı kullanma. Publishable key uygulamada görünür olabilir; erişimi RLS politikaları korur.</p></div>'
    );
    return;
  }

  if (state.signedIn) {
    openModal(
      '<div class="modal-body"><span class="eyebrow">HESAP</span><h2 id="modal-title">Hesabın</h2>' +
      '<p class="modal-description">' + safeText(state.email) + '</p>' +
      '<div class="account-role">' + (state.isAdmin ? 'Yönetici erişimi etkin' : 'Standart GameZone hesabı') + '</div>' +
      '<button type="button" class="danger-button" data-action="signout">Oturumu kapat</button>' +
      '<button type="button" class="button-detail" data-action="backend-settings">Backend ayarları</button></div>'
    );
    return;
  }

  openAuthForm('signin');
}

function openAuthForm(mode) {
  currentAuthMode = mode;
  const isSignup = mode === 'signup';
  openModal(
    '<div class="modal-body"><span class="eyebrow">GAMEZONE HESABI</span><h2 id="modal-title">' +
    (isSignup ? 'Hesap oluştur' : 'Tekrar hoş geldin') + '</h2>' +
    '<p class="modal-description">Hesabın oyun kataloğu ve yönetici yetkileri için Supabase Auth kullanır.</p>' +
    '<form id="auth-form" class="admin-form">' +
      '<label>E-posta<input name="email" type="email" required autocomplete="email" placeholder="ornek@mail.com"></label>' +
      '<label>Şifre<input name="password" type="password" required minlength="8" autocomplete="' +
      (isSignup ? 'new-password' : 'current-password') + '" placeholder="En az 8 karakter"></label>' +
      '<button type="submit" class="primary">' + (isSignup ? 'Kayıt ol' : 'Giriş yap') + '</button>' +
    '</form><p class="form-hint">' + (isSignup ? 'Zaten hesabın var mı? ' : 'Henüz hesabın yok mu? ') +
    '<button type="button" class="text-button" data-action="' + (isSignup ? 'show-signin' : 'show-signup') + '">' +
    (isSignup ? 'Giriş yap' : 'Hesap oluştur') + '</button></p>' +
    '<button type="button" class="text-button" data-action="backend-settings">Supabase bağlantı ayarları</button></div>'
  );
}

async function handleAccountSubmit(form) {
  const values = formValues(form);
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    if (form.id === 'backend-form') {
      await window.gamezone.configureBackend(values);
      await refreshAppState();
      await loadGames();
      closeModal();
      showToast('Supabase bağlantısı kaydedildi.');
    } else if (form.id === 'auth-form') {
      if (currentAuthMode === 'signup') {
        const result = await window.gamezone.signUp(values);
        closeModal();
        showToast(result.needsEmailConfirmation
          ? 'Kayıt oluşturuldu. Giriş yapmadan önce e-posta adresini doğrula.'
          : 'Hesap oluşturuldu.');
      } else {
        await window.gamezone.signIn(values);
        await refreshAppState();
        await loadGames();
        closeModal();
        showToast('Giriş başarılı.');
      }
    }
  } catch (error) {
    showToast(error.message || 'İşlem tamamlanamadı.', true);
  } finally {
    if (submit.isConnected) submit.disabled = false;
  }
}

async function handleAdminForm(form) {
  const values = formValues(form);
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    if (form.id === 'game-form') {
      values.isPublished = form.elements.isPublished.checked;
      values.fileSizeBytes = Number(values.fileSizeBytes) || 0;
      await window.gamezone.saveGame(values);
      showToast('Oyun kaydedildi.');
    } else {
      values.isMandatory = form.elements.isMandatory.checked;
      values.fileSizeBytes = Number(values.fileSizeBytes) || 0;
      await window.gamezone.publishUpdate(values);
      showToast('Yama yayınlandı.');
      form.reset();
    }
    await refreshAdminView();
  } catch (error) {
    showToast(error.message || 'Yönetici işlemi başarısız.', true);
  } finally {
    if (submit.isConnected) submit.disabled = false;
  }
}

function editGame(id) {
  const game = games.find(item => item.id === id);
  const form = document.getElementById('game-form');
  if (!game || !form) return;
  form.elements.id.value = game.id;
  form.elements.title.value = game.title;
  form.elements.category.value = game.category;
  form.elements.version.value = game.version;
  form.elements.description.value = game.description;
  form.elements.coverUrl.value = game.cover;
  form.elements.downloadUrl.value = game.downloadUrl;
  form.elements.fileName.value = game.fileName;
  form.elements.packageType.value = game.packageType;
  form.elements.fileSizeBytes.value = String(game.sizeBytes || 0);
  form.elements.sha256.value = game.sha256;
  form.elements.isPublished.checked = game.isPublished;
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  showToast('Oyun kaydı düzenleme alanına yüklendi.');
}

async function performAction(button) {
  const action = button.dataset.action;
  const id = button.dataset.id;

  if (action === 'close-modal') return closeModal();
  if (action === 'show-signup') return openAuthForm('signup');
  if (action === 'show-signin') return openAuthForm('signin');
  if (action === 'backend-settings') {
    closeModal();
    appState.backend.configured = false;
    return openAccountModal();
  }
  if (action === 'signout') {
    try {
      await window.gamezone.signOut();
      await refreshAppState();
      await loadGames();
      closeModal();
      showToast('Oturum kapatıldı.');
    } catch (error) { showToast(error.message, true); }
    return;
  }
  if (action === 'favorite') {
    const game = games.find(item => item.id === id);
    if (game) toggleFavorite(game);
    if (!modal.classList.contains('hidden') && game) await openDetails(game);
    return;
  }
  if (action === 'details') {
    const game = games.find(item => item.id === id);
    if (game) await openDetails(game);
    return;
  }
  if (action === 'download') {
    const game = games.find(item => item.id === id);
    if (game) await enqueueGame(game);
    return;
  }
  if (action === 'download-update') {
    const game = games.find(item => item.id === id);
    if (!game) return;
    try {
      const updates = await window.gamezone.listUpdates(id);
      const update = updates.find(item => item.id === button.dataset.updateId);
      if (!update) throw new Error('Yama kaydı bulunamadı.');
      await enqueueGame(game, update);
      closeModal();
    } catch (error) { showToast(error.message, true); }
    return;
  }
  if (action === 'pause-download') await window.gamezone.pauseDownload(id);
  else if (action === 'resume-download') await window.gamezone.resumeDownload(id);
  else if (action === 'cancel-download') await window.gamezone.cancelDownload(id);
  else if (action === 'clear-finished') await window.gamezone.clearFinishedDownloads();
  else if (action === 'open-folder') await window.gamezone.openDownloadFolder(id);
  else if (action === 'install-download') {
    const job = downloads.find(item => item.id === id);
    if (job && job.packageType === 'installer' && !window.confirm('İndirilen yükleyici dosyasını çalıştırmak istiyor musun? Kaynağına güvendiğinden emin ol.')) return;
    try {
      const result = await window.gamezone.installDownload(id);
      if (result.type === 'cancelled') return;
      if (result.executable) await refreshInstalledGames();
      showToast(result.message || 'Kurulum adımı açıldı.');
      renderDownloads();
      render();
    } catch (error) { showToast(error.message || 'Kurulum başarısız.', true); }
  } else if (action === 'launch') {
    try {
      await window.gamezone.launchGame(id);
      showToast('Oyun başlatıldı.');
    } catch (error) { showToast(error.message, true); }
  } else if (action === 'choose-exe') {
    try {
      const result = await window.gamezone.chooseGameExecutable(id);
      if (result) {
        await refreshInstalledGames();
        closeModal();
        render();
        showToast('Oyunun başlatma dosyası kaydedildi.');
      }
    } catch (error) { showToast(error.message, true); }
  } else if (action === 'edit-game') {
    editGame(id);
  } else if (action === 'delete-game') {
    const game = games.find(item => item.id === id);
    if (!game || !window.confirm('“' + game.title + '” kataloğundan silinsin mi?')) return;
    try {
      await window.gamezone.deleteGame(id);
      await refreshAdminView();
      showToast('Oyun katalogdan silindi.');
    } catch (error) { showToast(error.message, true); }
  }
  await loadDownloads();
}

document.addEventListener('click', async event => {
  const viewLink = event.target.closest('[data-view-link]');
  if (viewLink) {
    event.preventDefault();
    setView(viewLink.dataset.viewLink);
    return;
  }
  const nav = event.target.closest('.nav[data-view]');
  if (nav) return setView(nav.dataset.view);
  const filter = event.target.closest('[data-category]');
  if (filter && filtersElement.contains(filter)) {
    activeCategory = filter.dataset.category;
    render();
    return;
  }
  const action = event.target.closest('[data-action]');
  if (action) {
    try { await performAction(action); }
    catch (error) { showToast(error.message || 'İşlem başarısız.', true); }
  }
});

document.addEventListener('submit', async event => {
  const form = event.target;
  if (['backend-form', 'auth-form'].includes(form.id)) {
    event.preventDefault();
    await handleAccountSubmit(form);
  } else if (['game-form', 'update-form'].includes(form.id)) {
    event.preventDefault();
    await handleAdminForm(form);
  }
});

searchInput.addEventListener('input', render);
document.getElementById('browse-games').addEventListener('click', () => setView('library'));
document.getElementById('account-button').addEventListener('click', () => openAccountModal());
document.getElementById('download-folder').addEventListener('click', async () => {
  try {
    const folder = await window.gamezone.chooseDownloadFolder();
    if (folder) {
      await refreshAppState();
      showToast('İndirme klasörü güncellendi.');
    }
  } catch (error) { showToast(error.message, true); }
});
document.getElementById('update-check').addEventListener('click', async () => {
  try { await window.gamezone.checkUpdates(); }
  catch (error) { showToast(error.message, true); }
});

function setUpdateBanner(message, label, callback) {
  banner.replaceChildren();
  banner.classList.remove('hidden');
  const text = document.createElement('span');
  text.textContent = message;
  banner.append(text);
  if (label && callback) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', callback);
    banner.append(button);
  }
}

function updateStatus(status) {
  if (status.state === 'checking') setUpdateBanner('Launcher güncellemeleri kontrol ediliyor…');
  else if (status.state === 'available') {
    setUpdateBanner('Yeni launcher sürümü ' + status.version + ' bulundu.', 'İndir', () => {
      window.gamezone.downloadUpdate().catch(error => showToast(error.message, true));
    });
  } else if (status.state === 'downloading') setUpdateBanner('Launcher güncellemesi indiriliyor: %' + status.percent);
  else if (status.state === 'downloaded') {
    setUpdateBanner('Launcher güncellemesi hazır.', 'Yeniden başlat ve kur', () => window.gamezone.installUpdate());
  } else if (status.state === 'current') setUpdateBanner('Launcher güncel.');
  else if (status.state === 'dev') setUpdateBanner('Geliştirici modunda launcher otomatik güncellemesi devre dışıdır.');
  else if (status.state === 'error') setUpdateBanner('Launcher güncellemesi kontrol edilemedi: ' + (status.message || 'Bilinmeyen hata'));
}

window.gamezone.onUpdateStatus(updateStatus);
window.gamezone.onDownloadsChanged(next => {
  downloads = Array.isArray(next) ? next : [];
  renderDownloadCount();
  if (activeView === 'downloads') renderDownloads();
});
window.gamezone.onNotice(notice => showToast(notice.message || 'Uygulama bildirimi', notice.type === 'error'));

document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    searchInput.focus();
  }
  if (event.key === 'Escape') closeModal();
});

async function initialize() {
  try {
    await refreshAppState();
    await refreshInstalledGames();
    await loadDownloads();
    await loadGames();
  } catch (error) {
    showToast('Başlangıç kontrolünde sorun: ' + error.message, true);
  }
}

setView('home');
initialize();
