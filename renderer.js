'use strict';

const grid = document.getElementById('game-grid');
const filtersElement = document.getElementById('filters');
const searchInput = document.getElementById('search');
const downloadsPanel = document.getElementById('downloads-panel');
const adminPanel = document.getElementById('admin-panel');
const settingsPanel = document.getElementById('settings-panel');
const supportPanel = document.getElementById('support-panel');
const banner = document.getElementById('update-banner');
const modal = document.getElementById('modal');
const modalContent = document.getElementById('modal-content');
const toast = document.getElementById('toast');

let games = [];
let downloads = [];
let installedGames = {};
let playtimeByGame = {};
let launcherSettings = { maxConcurrentDownloads: 3, backgroundLowPower: true };
let activeTheme = 'standard';
let appState = {
  version: '0.5.0',
  local: {
    profile: { kind: 'guest', displayName: 'Misafir' },
    founder: { configured: false, authenticated: false }
  }
};
let activeView = 'home';
let activeCategory = 'Tümü';
let toastTimer;
let activeDetailsId = null;
const CATEGORY_CHOICES = [
  'Aksiyon','Macera','RPG','FPS','TPS','Yarış','Spor','Strateji','Simülasyon',
  'Korku','Hayatta Kalma','Bulmaca','Platform','Dövüş','Online','LAN','Co-op',
  'Çok Oyunculu','Tek Oyunculu','MMO','Battle Royale','Açık Dünya','Sandbox','Roguelike'
];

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
  if (bytes <= 0) return 'Boyut belirtilmedi';
  const gb = Math.floor(bytes / (1024 ** 3));
  const mb = Math.floor((bytes % (1024 ** 3)) / (1024 ** 2));
  if (gb) return gb + ' GB' + (mb ? ' ' + mb + ' MB' : '');
  const kb = Math.floor((bytes % (1024 ** 2)) / 1024);
  if (mb) return mb + ' MB' + (kb ? ' ' + kb + ' KB' : '');
  return kb ? kb + ' KB' : bytes + ' B';
}
function splitCategories(value) {
  const raw = Array.isArray(value) ? value.join(',') : String(value || '');
  const result = [...new Set(raw.split(/[;,|]/).map(item => item.trim()).filter(Boolean))];
  return result.length ? result : ['Diğer'];
}

function getInstalledExecutable(gameId) {
  const entry = installedGames[String(gameId)];
  return typeof entry === 'string' ? entry : String(entry?.executable || '');
}

function normalizeGame(game) {
  const category = String(game.category || (Array.isArray(game.categories) ? game.categories.join(', ') : 'Diğer'));
  return {
    id: String(game.id || ''),
    title: String(game.title || 'İsimsiz oyun'),
    category,
    categories: splitCategories(game.categories || category),
    description: String(game.description || ''),
    version: String(game.version || '1.0.0'),
    cover: safeUrl(game.cover || game.cover_url),
    downloadUrl: safeUrl(game.downloadUrl || game.download_url),
    fileName: String(game.fileName || game.file_name || ''),
    sha256: String(game.sha256 || ''),
    size: String(game.size || formatBytes(game.sizeBytes || game.file_size_bytes)),
    sizeBytes: Number(game.sizeBytes || game.file_size_bytes) || 0,
    packageType: String(game.packageType || game.package_type || 'zip'),
    parts: Array.isArray(game.parts) ? game.parts : Array.isArray(game.download_parts) ? game.download_parts : [],
    status: String(game.status || 'available'),
    isPublished: Boolean(game.isPublished ?? game.is_published ?? true),
    sortOrder: Number(game.sortOrder ?? game.sort_order) || 0
  };
}

function founderState() {
  return appState.local?.founder || { configured: false, authenticated: false };
}

function profileState() {
  return appState.local?.profile || { kind: 'guest', displayName: 'Misafir' };
}

function updateIdentity() {
  const profile = profileState();
  const founder = founderState();
  const name = profile.displayName || (profile.kind === 'member' ? 'GameZone Üyesi' : 'Misafir');
  document.getElementById('sidebar-user').textContent = name;
  document.getElementById('sidebar-role').textContent =
    profile.kind === 'founder' ? 'GameZone kurucusu'
      : profile.kind === 'member' ? 'GameZone üyesi' : 'Bu cihazdaki misafir';
  document.getElementById('account-label').textContent =
    profile.kind === 'founder' ? 'Kurucu hesabı'
      : profile.kind === 'member' ? 'Üye hesabı' : 'Misafir profili';
  document.getElementById('account-avatar').textContent =
    profile.kind === 'founder' ? 'K' : profile.kind === 'member' ? 'G' : 'M';
  document.getElementById('founder-button').textContent = founder.authenticated
    ? 'Kurucu oturumu açık' : 'Kurucu girişi';
  const connected = Boolean(appState.cloud?.connected);
  const backend = document.getElementById('backend-indicator');
  const status = document.getElementById('service-status');
  const statusLabel = document.getElementById('service-status-label');
  if (backend) {
    backend.title = connected ? 'GameZone bulut bağlantısı etkin' : 'Bulut bağlantısı yok; yerel katalog kullanılabilir';
    backend.classList.toggle('offline', !connected);
  }
  if (status) status.classList.toggle('offline', !connected);
  if (statusLabel) statusLabel.textContent = connected ? 'Bulut bağlantısı etkin' : 'Yerel mod';
  document.getElementById('admin-nav').classList.toggle('hidden', !founder.authenticated);
}

async function refreshAppState() {
  appState = await window.gamezone.getAppState();
  updateIdentity();
  applyStoredTheme();
  document.getElementById('version-label').textContent = 'Sürüm ' + appState.version;
  const folder = String(appState.downloadFolder || '').split(/[\\/]/).filter(Boolean).pop() || 'İndirilenler';
  document.getElementById('folder-label').textContent =
    folder.length > 17 ? folder.slice(0, 16) + '…' : folder;
}

async function refreshInstalledGames() {
  installedGames = await window.gamezone.getInstalledGames() || {};
}

async function loadGames() {
  const result = await window.gamezone.getGames();
  games = (result.games || []).map(normalizeGame).filter(game => game.id);
  if (result.source !== 'cloud' && result.cloudError) {
    showToast('Bulut kataloğu açılamadı; yerel katalog gösteriliyor: ' + result.cloudError, true);
  }
  render();
}

async function refreshLauncherSettings() {
  launcherSettings = await window.gamezone.getSettings();
}

async function refreshPlaytime() {
  playtimeByGame = await window.gamezone.getPlaytime() || {};
}

async function refreshDownloads() {
  downloads = await window.gamezone.listDownloads();
  renderDownloadCount();
  if (activeView === 'downloads') renderDownloads();
}

function renderFavoriteCount() {
  document.getElementById('favorite-count').textContent = String(favoriteIds.size);
}

function renderDownloadCount() {
  const count = downloads.filter(item =>
    ['queued', 'downloading', 'paused', 'error'].includes(item.status)
  ).length;
  document.getElementById('download-count').textContent = String(count);
}

function setView(view) {
  if (view === 'admin' && !founderState().authenticated) {
    showToast('Kurucu paneli için kurucu hesabıyla giriş yapmalısın.');
    openFounderModal();
    return;
  }

  activeView = view;
  activeCategory = 'Tümü';
  document.querySelectorAll('.nav[data-view]').forEach(button => {
    button.classList.toggle('active', button.dataset.view === view);
  });

  const config = {
    home: ['Oyun dünyana hoş geldin.', 'Kütüphaneni keşfet ve oyunlarını kolayca yönet.', 'KEŞFET', 'Öne çıkan oyunlar'],
    library: ['Oyun Kütüphanesi', 'Oyunlarını ara, indir ve tek yerden başlat.', 'KÜTÜPHANE', 'Tüm oyunlar'],
    downloads: ['İndirme Merkezi', 'İndirme işlemlerini ve ilerlemeyi buradan takip et.', 'İNDİRME MERKEZİ', 'İndirme kuyruğu'],
    favorites: ['Favorilerin', 'Kaydettiğin oyunlar burada.', 'KİŞİSEL LİSTE', 'Favori oyunların'],
    admin: ['Kurucu Paneli', 'Oyun kataloğunu ve sürüm yamalarını düzenle.', 'KURUCU ARAÇLARI', 'Oyun yönetimi'],
    settings: ['Ayarlar', 'Görünüm, indirme ve arka plan davranışını yönet.', 'KİŞİSELLEŞTİRME', 'Launcher ayarları'],
    support: ['Destek', 'GameZone topluluğuna katıl ve resmi hesapları takip et.', 'GAMEZONE DESTEK', 'Bize ulaş']
  }[view];

  document.getElementById('page-title').textContent = config[0];
  document.getElementById('page-subtitle').textContent = config[1];
  document.getElementById('section-eyebrow').textContent = config[2];
  document.getElementById('section-title').textContent = config[3];
  document.getElementById('hero').classList.toggle('hidden', view !== 'home');
  grid.classList.toggle('hidden', ['downloads', 'admin', 'settings', 'support'].includes(view));
  downloadsPanel.classList.toggle('hidden', view !== 'downloads');
  adminPanel.classList.toggle('hidden', view !== 'admin');
  settingsPanel.classList.toggle('hidden', view !== 'settings');
  supportPanel.classList.toggle('hidden', view !== 'support');
  render();
}

function renderFilters() {
  const categories = ['Tümü', ...new Set(games.flatMap(game => game.categories || splitCategories(game.category)))];
  if (!categories.includes(activeCategory)) activeCategory = 'Tümü';
  filtersElement.innerHTML = categories.map(category =>
    '<button type="button" class="filter' + (category === activeCategory ? ' active' : '') +
    '" data-category="' + safeText(category) + '">' + safeText(category) + '</button>'
  ).join('');
  filtersElement.classList.toggle('hidden',
    ['downloads', 'admin', 'settings', 'support'].includes(activeView) || categories.length <= 1
  );
}

function visibleGames() {
  const query = searchInput.value.trim().toLocaleLowerCase('tr');
  return games.filter(game => {
    const viewMatch = activeView !== 'favorites' || favoriteIds.has(game.id);
    const categoryMatch = activeCategory === 'Tümü' || (game.categories || splitCategories(game.category)).includes(activeCategory);
    const queryMatch = (game.title + ' ' + game.description + ' ' + game.category)
      .toLocaleLowerCase('tr').includes(query);
    return viewMatch && categoryMatch && queryMatch;
  });
}

let favoriteIds = new Set();

async function loadFavorites() {
  const saved = await window.gamezone.getFavorites();
  favoriteIds = new Set(Array.isArray(saved) ? saved : []);
  try {
    const legacy = JSON.parse(localStorage.getItem('gamezone:favorites') || '[]');
    if (favoriteIds.size === 0 && Array.isArray(legacy) && legacy.length) {
      favoriteIds = new Set(legacy.filter(id => typeof id === 'string'));
      const migrated = await window.gamezone.saveFavorites([...favoriteIds]);
      favoriteIds = new Set(Array.isArray(migrated) ? migrated : [...favoriteIds]);
    }
    localStorage.removeItem('gamezone:favorites');
  } catch {
    // A corrupted old browser-storage value is ignored.
  }
}

function gameCard(game) {
  const cover = game.cover
    ? '<img src="' + safeText(game.cover) + '" alt="" loading="lazy">'
    : '<div class="cover-placeholder"><span>GZ</span></div>';
  const favorite = favoriteIds.has(game.id);
  const isInstalled = Boolean(installedGames[game.id]);
  const canLaunch = Boolean(getInstalledExecutable(game.id));
  const tags = (game.categories || splitCategories(game.category))
    .map(category => '<span class="category-tag">' + safeText(category) + '</span>').join('');
  const hasParts = Array.isArray(game.parts) && game.parts.length >= 2;
  const download = (hasParts || game.downloadUrl)
    ? '<button type="button" class="button-download" data-action="download" data-id="' +
      safeText(game.id) + '">' + (hasParts ? 'Parçaları indir (' + game.parts.length + ')' : 'İndir') + '</button>'
    : '<button type="button" class="button-download" disabled>Bağlantı yok</button>';
  const launch = canLaunch
    ? '<button type="button" class="button-launch" data-action="launch" data-id="' +
      safeText(game.id) + '">Başlat</button>' : '';
  const uninstall = isInstalled
    ? '<button type="button" class="danger-button small-danger" data-action="uninstall-game" data-id="' +
      safeText(game.id) + '">Kaldır</button>' : '';

  return '<article class="game-card"><div class="game-cover">' + cover +
    '<span class="cover-category">' + safeText((game.categories || [])[0] || game.category) + '</span>' +
    '<button type="button" class="favorite-button' + (favorite ? ' selected' : '') +
    '" data-action="favorite" data-id="' + safeText(game.id) + '" aria-label="' +
    (favorite ? 'Favorilerden çıkar' : 'Favorilere ekle') + '">' + (favorite ? '★' : '☆') + '</button></div>' +
    '<div class="game-info"><div class="game-title-row"><h3>' + safeText(game.title) + '</h3>' +
    '<span class="game-version">v' + safeText(game.version) + '</span></div>' +
    '<div class="game-tags">' + tags +
    (hasParts ? '<span class="multipart-tag">' + game.parts.length + ' parça</span>' : '') +
    '</div><p>' + safeText(game.description) + '</p>' +
    '<div class="game-meta"><span>' + safeText(game.size) + '</span><b>' + (isInstalled ? 'Kurulu' : 'Hazır') + '</b></div>' +
    '<div class="game-playtime"><span>Toplam oynama</span><b>' + safeText(formatPlaytime(playtimeByGame[game.id]?.totalMs || 0)) + '</b></div>' +
    '<div class="game-actions">' + download + launch + uninstall +
    '<button type="button" class="button-detail" data-action="details" data-id="' +
    safeText(game.id) + '">Detaylar</button></div></div></article>';
}
function render() {
  renderFavoriteCount();
  renderDownloadCount();
  renderFilters();

  if (activeView === 'settings') {
    renderSettings();
    return;
  }
  if (activeView === 'support') {
    renderSupport();
    return;
  }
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
      ? 'Henüz favori oyunun yok. Kartlardaki yıldız simgesinden favori ekleyebilirsin.'
      : games.length
        ? 'Aramana uygun oyun bulunamadı.'
        : 'Oyun kataloğu bu cihazda henüz doldurulmamış.';
    grid.innerHTML = '<div class="empty-state"><span class="empty-icon">GZ</span>' +
      '<h3>Henüz oyun yok</h3><p>' + safeText(description) + '</p></div>';
    return;
  }
  grid.innerHTML = items.map(gameCard).join('');
}

async function toggleFavorite(game) {
  if (favoriteIds.has(game.id)) favoriteIds.delete(game.id);
  else favoriteIds.add(game.id);
  try {
    await window.gamezone.saveFavorites([...favoriteIds]);
    render();
    showToast(favoriteIds.has(game.id) ? 'Favorilerine eklendi.' : 'Favorilerden çıkarıldı.');
  } catch (error) {
    showToast(error.message || 'Favoriler kaydedilemedi.', true);
  }
}

async function enqueueGame(game, update = null) {
  if (!update && Array.isArray(game.parts) && game.parts.length >= 2) {
    await enqueueGameParts(game);
    return;
  }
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
    closeModal();
    setView('downloads');
    await refreshDownloads();
  } catch (error) {
    showToast(error.message || 'İndirme kuyruğa eklenemedi.', true);
  }
}

async function enqueueGamePart(game, part, index, closeAfter = true) {
  const url = safeUrl(part?.url);
  const fileName = String(part?.fileName || part?.file_name || '').trim();
  if (!url || !fileName) throw new Error('Parça indirme bağlantısı veya dosya adı eksik.');
  await window.gamezone.addDownload({
    gameId: game.id,
    title: game.title + ' · ' + String(part.name || ('Parça ' + (index + 1))),
    url,
    fileName,
    sha256: part.sha256 || '',
    packageType: 'portable'
  });
  if (closeAfter) {
    closeModal();
    setView('downloads');
    await refreshDownloads();
  }
}

async function enqueueGameParts(game) {
  const parts = Array.isArray(game.parts) ? game.parts : [];
  if (parts.length < 2) {
    showToast('Bu oyunun parça listesi eksik.', true);
    return;
  }
  let queued = 0;
  try {
    for (let index = 0; index < parts.length; index += 1) {
      await enqueueGamePart(game, parts[index], index, false);
      queued += 1;
    }
    showToast(queued + ' oyun parçası indirme kuyruğuna eklendi.');
    closeModal();
    setView('downloads');
    await refreshDownloads();
  } catch (error) {
    showToast(queued + ' parça kuyruğa eklendi. ' + (error.message || 'Sonraki parça eklenemedi.'), true);
    if (queued) {
      closeModal();
      setView('downloads');
      await refreshDownloads();
    }
  }
}

function renderGameParts(game) {
  const parts = Array.isArray(game.parts) ? game.parts : [];
  if (parts.length < 2) return '';
  return '<section class="game-parts"><div class="parts-heading"><div><b>Çok parçalı oyun paketi</b>' +
    '<small>' + parts.length + ' ayrı dosya · Tüm parçaları aynı klasöre indir</small></div>' +
    '<button type="button" class="button-download" data-action="download-all-parts" data-id="' +
    safeText(game.id) + '">Tüm parçaları indir</button></div>' +
    '<div class="parts-list">' + parts.map((part, index) =>
      '<div class="game-part-row"><div class="part-index">' + String(index + 1).padStart(2, '0') + '</div>' +
      '<div class="part-copy"><b>' + safeText(part.name || ('Parça ' + (index + 1))) + '</b>' +
      '<small>' + safeText(part.fileName || part.file_name || '') + '</small></div>' +
      '<button type="button" class="button-detail part-download" data-action="download-part" data-id="' +
      safeText(game.id) + '" data-part-index="' + index + '">İndir</button></div>'
    ).join('') + '</div><p class="parts-note">Parça dosyaları ayrı ayrı iner. İndirme tamamlandığında tüm parçaları aynı klasörde tut ve arşivi ilk parçadan aç.</p></section>';
}

function openModal(content, wide = false) {
  modalContent.innerHTML = content;
  document.getElementById('modal-card').classList.toggle('wide', wide);
  modal.classList.remove('hidden');
  modal.setAttribute('aria-hidden', 'false');
}

function closeModal() {
  modal.classList.add('hidden');
  modal.setAttribute('aria-hidden', 'true');
  modalContent.innerHTML = '';
  activeDetailsId = null;
}

async function openDetails(game) {
  activeDetailsId = game.id;
  const installed = Boolean(installedGames[game.id]);
  const canLaunch = Boolean(getInstalledExecutable(game.id));
  openModal(
    '<div class="modal-cover">' +
      (game.cover
        ? '<img class="modal-cover-image" src="' + safeText(game.cover) + '" alt="">'
        : '<div class="modal-cover-placeholder">GZ</div>') +
      '<div class="modal-category-tags">' + (game.categories || splitCategories(game.category)).map(category => '<span class="category-tag">' + safeText(category) + '</span>').join('') + '</div></div>' +
    '<div class="modal-body"><span class="eyebrow">OYUN DETAYI</span>' +
      '<h2 id="modal-title">' + safeText(game.title) + '</h2>' +
      '<p class="modal-description">' + safeText(game.description) + '</p>' +
      '<div class="detail-grid"><div><small>SÜRÜM</small><b>' + safeText(game.version) + '</b></div>' +
      '<div><small>DOSYA BOYUTU</small><b>' + safeText(game.size) + '</b></div>' +
      '<div><small>DURUM</small><b>' + (installed ? 'Kurulu' : 'Kurulu değil') + '</b></div>' +
      '<div><small>TOPLAM OYNAMA</small><b>' + safeText(formatPlaytime(playtimeByGame[game.id]?.totalMs || 0)) + '</b></div></div>' +
      '<div class="modal-actions">' +
        (game.downloadUrl && !(Array.isArray(game.parts) && game.parts.length >= 2) ? '<button type="button" class="primary" data-action="download" data-id="' +
          safeText(game.id) + '">İndir</button>' : '') +
        (canLaunch ? '<button type="button" class="button-launch" data-action="launch" data-id="' +
          safeText(game.id) + '">Başlat</button>' : '') +
        (installed ? '<button type="button" class="danger-button" data-action="uninstall-game" data-id="' +
          safeText(game.id) + '">Oyunu kaldır</button>' : '') +
        '<button type="button" class="button-detail" data-action="choose-exe" data-id="' +
          safeText(game.id) + '">Başlatma dosyasını seç</button>' +
        '<button type="button" class="button-detail" data-action="favorite" data-id="' +
          safeText(game.id) + '">' + (favoriteIds.has(game.id) ? '★ Favorilerde' : '☆ Favorilere ekle') + '</button>' +
      '</div>' + renderGameParts(game) +
      '<div id="game-updates" class="game-updates"><p>Yama bilgileri kontrol ediliyor…</p></div></div>'
  );

  try {
    const updates = await window.gamezone.listUpdates(game.id);
    const latest = updates[0];
    const box = document.getElementById('game-updates');
    if (!box || activeDetailsId !== game.id) return;
    if (!latest) {
      box.innerHTML = '<small>Bu oyun için yayımlanmış yama bulunmuyor.</small>';
    } else {
      box.innerHTML = '<b>Son yama · v' + safeText(latest.version) + '</b><p>' +
        safeText(latest.releaseNotes || 'Sürüm notu eklenmemiş.') + '</p>' +
        '<button type="button" class="button-download" data-action="download-update" data-id="' +
        safeText(game.id) + '" data-update-id="' + safeText(latest.id) + '">Yamayı indir</button>';
    }
  } catch {
    const box = document.getElementById('game-updates');
    if (box) box.innerHTML = '<small>Yama bilgisi şu anda alınamadı.</small>';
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
  const active = downloads.filter(item =>
    ['queued', 'downloading', 'paused', 'error'].includes(item.status)
  ).length;

  if (!downloads.length) {
    downloadsPanel.innerHTML = '<div class="empty-state"><span class="empty-icon">↓</span>' +
      '<h3>İndirme kuyruğun boş</h3><p>Bir oyunu indirdiğinde ilerleme burada görünür.</p></div>';
    document.getElementById('results-count').textContent = '0 indirme';
    return;
  }

  downloadsPanel.innerHTML =
    '<div class="download-toolbar"><span>' + active + ' aktif veya bekleyen indirme</span>' +
    '<button type="button" class="button-detail" data-action="clear-finished">Tamamlananları temizle</button></div>' +
    downloads.map(item => {
      const progress = Number(item.percent) || 0;
      const canPause = item.status === 'downloading' || item.status === 'queued';
      const canResume = item.status === 'paused' || item.status === 'error';
      return '<article class="download-card"><div class="download-top"><div class="download-symbol">↓</div>' +
        '<div class="download-copy"><h3>' + safeText(item.title) + '</h3><p>' +
        safeText(item.fileName) + ' · ' + safeText(formatBytes(item.bytesDownloaded)) +
        (item.totalBytes ? ' / ' + safeText(formatBytes(item.totalBytes)) : '') + '</p></div>' +
        '<span class="download-status status-' + safeText(item.status) + '">' +
        safeText(statusLabel(item.status)) + '</span></div>' +
        '<progress class="progress-track" max="100" value="' +
        (item.status === 'completed' ? 100 : progress) + '"></progress>' +
        '<div class="download-bottom"><span>' + (item.status === 'completed' ? 'Dosya hazır' : progress + '%') +
        (item.error ? ' · ' + safeText(item.error) : '') + '</span><div class="download-actions">' +
        (canPause ? '<button type="button" data-action="pause-download" data-id="' + safeText(item.id) + '">Duraklat</button>' : '') +
        (canResume ? '<button type="button" data-action="resume-download" data-id="' + safeText(item.id) + '">Devam et</button>' : '') +
        (item.status === 'completed'
          ? '<button type="button" data-action="install-download" data-id="' + safeText(item.id) + '">Kur / aç</button>' +
            '<button type="button" data-action="open-folder" data-id="' + safeText(item.id) + '">Klasörde göster</button>'
          : '') +
        (['queued', 'downloading', 'paused', 'error'].includes(item.status)
          ? '<button type="button" data-action="cancel-download" data-id="' + safeText(item.id) + '">İptal</button>'
          : '') +
        '</div></div></article>';
    }).join('');
  document.getElementById('results-count').textContent = downloads.length + ' indirme';
}

function formatPlaytime(milliseconds) {
  const totalMinutes = Math.floor(Math.max(0, Number(milliseconds) || 0) / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days) return days + ' gün ' + hours + ' sa';
  if (hours) return hours + ' sa ' + minutes + ' dk';
  return minutes + ' dk';
}

function hasMemberThemeAccess() {
  const kind = profileState().kind;
  return kind === 'member' || kind === 'founder';
}

function themeStorageKey() {
  const profile = profileState();
  const identity = profile.id || profile.email;
  return identity ? 'gamezone:theme:' + String(identity).toLowerCase() : '';
}

function applyTheme(theme) {
  const selected = ['standard', 'winter', 'summer'].includes(theme) ? theme : 'standard';
  activeTheme = selected;
  document.body.dataset.season = selected;
  document.querySelectorAll('[data-theme-choice]').forEach(button => {
    const active = button.dataset.themeChoice === selected;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function applyStoredTheme() {
  let selected = 'standard';
  const key = themeStorageKey();
  if (hasMemberThemeAccess() && key) {
    try {
      const saved = localStorage.getItem(key);
      if (saved === 'winter' || saved === 'summer' || saved === 'standard') selected = saved;
    } catch {}
  }
  applyTheme(selected);
}

function chooseTheme(theme) {
  if (!['standard', 'winter', 'summer'].includes(theme)) return;
  if (theme !== 'standard' && !hasMemberThemeAccess()) {
    showToast('Kış ve yaz temaları yalnızca GameZone üyelerine açıktır.');
    openProfileModal();
    return;
  }
  applyTheme(theme);
  const key = themeStorageKey();
  if (key) {
    try { localStorage.setItem(key, theme); } catch {}
  }
  renderSettings();
  showToast(theme === 'standard' ? 'Standart tema etkin.' : theme === 'winter' ? 'Kış teması etkin.' : 'Yaz teması etkin.');
}

function renderSettings() {
  const member = hasMemberThemeAccess();
  const themeCard = (theme, title, description, icon) =>
    '<button type="button" class="theme-card' + (activeTheme === theme ? ' active' : '') +
    '" data-action="set-theme" data-theme="' + theme + '" aria-pressed="' + (activeTheme === theme) + '">' +
    '<span class="theme-card-icon">' + icon + '</span><span class="theme-card-copy"><b>' + title +
    '</b><small>' + description + '</small></span>' +
    (activeTheme === theme ? '<span class="theme-card-check">✓</span>' : '') +
    ((theme !== 'standard' && !member) ? '<span class="theme-lock">Üye özel</span>' : '') + '</button>';

  settingsPanel.innerHTML =
    '<div class="settings-layout">' +
      '<section class="setting-card"><span class="eyebrow">GÖRÜNÜM</span><h3>Arayüz teması</h3>' +
        '<p>Standart tema herkes için varsayılandır. Kış ve yaz temaları üye hesabıyla açılır ve hesap bazında saklanır.</p>' +
        '<div class="theme-grid">' +
          themeCard('standard', 'Standart 2026', 'Dengeli, modern koyu arayüz', '◈') +
          themeCard('winter', 'Kış', 'Soğuk mavi ve karlı tonlar', '❄') +
          themeCard('summer', 'Yaz', 'Yumuşak, açık ve ferah tonlar', '☀') +
        '</div>' +
        (!member ? '<div class="settings-hint">Kış ve yaz temalarını açmak için <button type="button" class="inline-link" data-action="open-account">üye girişi yap</button>.</div>' : '') +
      '</section>' +
      '<section class="setting-card"><span class="eyebrow">İNDİRMELER</span><h3>İndirme performansı</h3>' +
        '<p>Launcher kendi başına hız sınırı koymaz. Aynı anda birden fazla oyunu indirmek için kuyruk kapasitesini ayarlayabilirsin.</p>' +
        '<label class="setting-field">Eşzamanlı indirme' +
          '<select id="max-concurrent-downloads">' +
            [1,2,3,4,5,6].map(value => '<option value="' + value + '"' +
              (Number(launcherSettings.maxConcurrentDownloads) === value ? ' selected' : '') + '>' + value + ' görev</option>').join('') +
          '</select></label>' +
        '<div class="setting-fact"><b>Hız limiti</b><span>Sınırsız · Launcher tarafında hız kısıtlaması yok</span></div>' +
        '<div class="setting-fact"><b>Dayanıklılık</b><span>Kısmi dosya ve devam ettirme desteği</span></div>' +
      '</section>' +
      '<section class="setting-card"><span class="eyebrow">SİSTEM</span><h3>Arka plan davranışı</h3>' +
        '<p>İndirme motoru ana süreçte çalışır; pencere arka plana geçtiğinde indirme durdurulmaz.</p>' +
        '<label class="setting-toggle"><input id="background-low-power" type="checkbox"' +
          (launcherSettings.backgroundLowPower ? ' checked' : '') + '><span><b>Arka planda kaynak tasarrufu</b><small>Pencere odakta değilken arayüz çizim ve zamanlayıcılarını sınırla. İndirme süreci devam eder.</small></span></label>' +
        '<label class="setting-toggle"><input id="minimize-to-tray" type="checkbox"' +
          (launcherSettings.minimizeToTray ? ' checked' : '') + '><span><b>Sistem tepsisine küçült</b><small>Küçült veya kapat düğmesine bastığında GameZone görev çubuğu yerine sistem tepsisinde çalışmaya devam etsin.</small></span></label>' +
        '<button type="button" class="primary settings-save" data-action="save-settings">Ayarları kaydet</button>' +
      '</section>' +
      '<section class="setting-card"><span class="eyebrow">OYUN İSTATİSTİKLERİ</span><h3>Oynama süresi</h3>' +
        '<p>Oyun başlatıldığında süreç kimliği izlenir. Oyun kapanınca süre yerel olarak kaydedilir.</p>' +
        '<div class="setting-fact"><b>Gizlilik</b><span>Oynama süreleri bu bilgisayarda tutulur; Supabase hesabına gönderilmez.</span></div>' +
      '</section>' +
    '</div>';
}

function renderSupport() {
  supportPanel.innerHTML =
    '<div class="support-grid">' +
      '<article class="support-card discord-support"><div class="support-symbol">D</div><span class="eyebrow">TOPLULUK</span>' +
        '<h3>GameZone Discord</h3><p>Duyurular, topluluk sohbeti ve oyunlarla ilgili yardım için Discord sunucumuza katıl.</p>' +
        '<button type="button" class="primary" data-action="support-link" data-url="https://discord.com/invite/H7AUZcZZUS">Discord sunucusuna katıl ↗</button>' +
      '</article>' +
      '<article class="support-card instagram-support"><div class="support-symbol">◎</div><span class="eyebrow">RESMİ HESAP</span>' +
        '<h3>GameZone Instagram</h3><p>Güncellemeler, paylaşımlar ve GameZone duyuruları için resmi hesabımızı takip et.</p>' +
        '<button type="button" class="button-detail" data-action="support-link" data-url="https://www.instagram.com/gamezone.resmi/">Instagram hesabını aç ↗</button>' +
      '</article>' +
    '</div>' +
    '<div class="support-footer"><b>GameZone Ailesi</b><span>Güvenli indirme bağlantıları ve hesap bilgilerini kimseyle paylaşma.</span></div>';
}

function renderAdmin() {
  const options = games.map(game =>
    '<option value="' + safeText(game.id) + '">' + safeText(game.title) + '</option>'
  ).join('');
  const categoryOptions = CATEGORY_CHOICES.map(category =>
    '<label class="category-option"><input type="checkbox" name="categoryItems" value="' + safeText(category) + '"><span>' + safeText(category) + '</span></label>'
  ).join('');

  adminPanel.innerHTML =
    '<div class="admin-local-note">Bir oyun için birden fazla kategori seçebilirsin. Her biri katalogda ayrı etiket olarak görünür.</div>' +
    '<div class="admin-layout">' +
      '<section class="admin-card"><div class="admin-heading"><span class="eyebrow">KATALOG</span><h3>Oyun ekle veya düzenle</h3></div>' +
      '<form id="game-form" class="admin-form">' +
        '<input type="hidden" name="id">' +
        '<label>Oyun adı<input name="title" required maxlength="120" placeholder="Oyun adı"></label>' +
        '<fieldset class="category-picker"><legend>Kategoriler</legend><div class="category-options">' + categoryOptions + '</div></fieldset>' +
        '<label>Ek kategoriler<input name="customCategories" maxlength="180" placeholder="Örn. Soulslike, Hikâye, PvE"></label>' +
        '<label>Sürüm<input name="version" required value="1.0.0"></label>' +
        '<label>Açıklama<textarea name="description" rows="3" placeholder="Kısa oyun açıklaması"></textarea></label>' +
        '<label>Kapak görseli bağlantısı<input name="coverUrl" type="url" placeholder="https://..."></label>' +
        '<label>İndirme bağlantısı (Google Drive / MediaFire paylaşım linki de olur; parçalı paket değilse)<input name="downloadUrl" type="url" placeholder="https://drive.google.com/file/d/... veya https://www.mediafire.com/file/..."></label>' +
        '<label class="check-label"><input type="checkbox" name="hasParts"> Çok parçalı oyun paketi ekle</label>' +
        '<label class="parts-editor-label">Oyun parçaları<textarea name="partsText" rows="5" placeholder="Parça 1 | https://... | Oyun.part1.rar&#10;Parça 2 | https://... | Oyun.part2.rar"></textarea><small>Her satıra bir parça yaz: Parça adı | HTTPS indirme bağlantısı | dosya adı. 2–20 parça ekleyebilirsin.</small></label>' +
        '<div class="form-grid"><label>Dosya adı (isteğe bağlı)<input name="fileName" placeholder="Boşsa dosya adına otomatik uzantı eklenir"></label>' +
        '<label>Paket türü<select name="packageType" required><option value="" selected disabled>Paket türünü seç</option><option value="zip">ZIP arşivi</option>' +
        '<option value="installer">EXE / MSI yükleyici</option><option value="portable">Taşınabilir ZIP</option></select></label></div>' +
        '<div class="form-grid"><label>Dosya boyutu<input name="fileSizeValue" type="number" min="0" step="any" value="0"></label>' +
        '<label>Birim<select name="fileSizeUnit"><option value="MB">MB</option><option value="GB">GB</option></select></label></div>' +
        '<label>SHA-256 (isteğe bağlı)<input name="sha256" maxlength="64" placeholder="64 karakter"></label>' +
        '<label class="check-label"><input type="checkbox" name="isPublished" checked> Katalogda yayınla</label>' +
        '<div class="form-actions"><button type="button" class="primary" data-action="save-game">Kaydet</button>' +
        '<button type="reset" class="button-detail" id="game-reset">Temizle</button></div>' +
      '</form></section>' +
      '<section class="admin-card"><div class="admin-heading"><span class="eyebrow">YAMA YÖNETİMİ</span><h3>Oyun güncellemesi yayınla</h3></div>' +
      '<form id="update-form" class="admin-form">' +
        '<label>Oyun<select name="gameId" required><option value="">Oyun seç</option>' + options + '</select></label>' +
        '<div class="form-grid"><label>Yama sürümü<input name="version" required placeholder="1.0.1"></label>' +
        '<label>Paket türü<select name="packageType" required><option value="" selected disabled>Paket türünü seç</option><option value="zip">ZIP</option>' +
        '<option value="installer">EXE / MSI</option><option value="portable">Taşınabilir ZIP</option></select></label></div>' +
        '<label>Yama indirme bağlantısı<input name="downloadUrl" type="url" required placeholder="https://..."></label>' +
        '<div class="form-grid"><label>Dosya adı<input name="fileName" placeholder="İsteğe bağlı"></label>' +
        '<label>Boyut<input name="fileSizeValue" type="number" min="0" step="any" value="0"></label>' +
        '<label>Birim<select name="fileSizeUnit"><option value="MB">MB</option><option value="GB">GB</option></select></label></div>' +
        '<label>SHA-256<input name="sha256" maxlength="64" placeholder="İsteğe bağlı"></label>' +
        '<label>Sürüm notları<textarea name="releaseNotes" rows="3" placeholder="Bu yamadaki değişiklikler"></textarea></label>' +
        '<label class="check-label"><input type="checkbox" name="isMandatory"> Zorunlu güncelleme</label>' +
        '<button type="submit" class="primary">Yamayı yayınla</button>' +
      '</form></section></div>' +
      '<section class="admin-card admin-game-list"><div class="admin-heading"><span class="eyebrow">KAYITLAR</span><h3>Mevcut oyunlar</h3></div>' +
      (games.length ? games.map(game =>
        '<div class="admin-game-row"><div><b>' + safeText(game.title) + '</b><small>v' +
        safeText(game.version) + ' · ' + safeText((game.categories || splitCategories(game.category)).join(' · ')) + ' · ' +
        (game.isPublished ? 'Yayında' : 'Taslak') + '</small></div><div>' +
        '<button type="button" class="button-detail" data-action="edit-game" data-id="' + safeText(game.id) + '">Düzenle</button>' +
        '<button type="button" class="danger-button" data-action="delete-game" data-id="' + safeText(game.id) + '">Sil</button></div></div>'
      ).join('') : '<p class="muted">Henüz oyun eklenmedi.</p>') + '</section>';
}

function openProfileModal() {
  const profile = profileState();
  const authenticated = Boolean(appState.cloud?.authenticated);
  if (authenticated) {
    openModal(
      '<div class="modal-body"><span class="eyebrow">GAMEZONE HESABI</span>' +
      '<h2 id="modal-title">Hesap ayarları</h2>' +
      '<p class="modal-description">Üyeliğin ve favorilerin GameZone bulutunda saklanır.</p>' +
      '<form id="profile-form" class="admin-form">' +
        '<label>Görünen ad<input name="displayName" maxlength="40" value="' +
        safeText(profile.displayName || 'GameZone Üyesi') + '" placeholder="Görünen ad"></label>' +
        '<button type="submit" class="primary">Profili kaydet</button>' +
      '</form><p class="form-hint">Oturum: ' + safeText(profile.email || 'GameZone hesabı') + '</p>' +
      '<button type="button" class="danger-button" data-action="member-logout">Oturumu kapat</button></div>'
    );
    return;
  }
  openModal(
    '<div class="modal-body"><span class="eyebrow">GAMEZONE HESABI</span>' +
    '<h2 id="modal-title">Misafir veya üye olarak devam et</h2>' +
    '<p class="modal-description">Misafir profilin bu bilgisayarda kalır. Üye hesabıyla giriş yaptığında favorilerin cihazların arasında eşitlenir.</p>' +
    '<form id="profile-form" class="admin-form">' +
      '<label>Misafir görünen adı<input name="displayName" maxlength="28" value="' +
      safeText(profile.displayName || 'Misafir') + '" placeholder="Görünen ad"></label>' +
      '<button type="submit" class="button-detail">Misafir profilini kaydet</button>' +
    '</form><div class="admin-heading"><span class="eyebrow">MEVCUT ÜYELİK</span><h3>Giriş yap</h3></div>' +
    '<form id="member-login-form" class="admin-form">' +
      '<label>E-posta<input name="email" type="email" required autocomplete="username" placeholder="ornek@eposta.com"></label>' +
      '<label>Şifre<input name="password" type="password" required autocomplete="current-password" minlength="10"></label>' +
      '<button type="submit" class="primary">Üye girişi</button>' +
    '</form><div class="admin-heading"><span class="eyebrow">YENİ HESAP</span><h3>GameZone üyesi ol</h3></div>' +
    '<form id="member-signup-form" class="admin-form">' +
      '<label>Görünen ad<input name="displayName" required maxlength="40" placeholder="Oyun içi adın"></label>' +
      '<label>E-posta<input name="email" type="email" required autocomplete="email" placeholder="ornek@eposta.com"></label>' +
      '<label>Şifre<input name="password" type="password" required minlength="10" maxlength="128" autocomplete="new-password"></label>' +
      '<button type="submit" class="primary">Üyelik oluştur</button>' +
    '</form><p class="form-hint">Üyelik doğrulaması için e-posta adresine bağlantı gönderilebilir.</p></div>'
  );
}

function openFounderModal() {
  const founder = founderState();
  if (founder.authenticated) {
    openModal(
      '<div class="modal-body"><span class="eyebrow">KURUCU OTURUMU</span>' +
      '<h2 id="modal-title">Yönetici erişimi açık</h2>' +
      '<p class="modal-description">Kurucu hesabı: ' + safeText(founder.username || 'Kurucu') +
      '</p><p class="form-hint">Oyun kataloğu ve yamalar artık tüm GameZone kullanıcıları için bulutta yönetilir.</p>' +
      '<div class="modal-actions"><button type="button" class="primary" data-action="open-admin">Kurucu panelini aç</button>' +
      '<button type="button" class="danger-button" data-action="founder-logout">Oturumu kapat</button></div></div>'
    );
    return;
  }
  openModal(
    '<div class="modal-body"><span class="eyebrow">KURUCU GİRİŞİ</span>' +
    '<h2 id="modal-title">Yönetim erişimi</h2>' +
    '<form id="founder-login-form" class="admin-form">' +
      '<label>Kurucu kullanıcı adı<input name="username" required minlength="3" maxlength="32" autocomplete="username"></label>' +
      '<label>Şifre<input name="password" type="password" required autocomplete="current-password"></label>' +
      '<button type="submit" class="primary">Kurucu girişi yap</button>' +
    '</form><p class="form-hint">Kurucu hesabı yalnızca proje sahibi tarafından Supabase Authentication panelinde oluşturulur. Normal üyeler kurucu yetkisi alamaz.</p></div>'
  );
}

function formValues(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function parseGamePartsText(text, enabled) {
  if (!enabled) return [];
  const lines = String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length < 2 || lines.length > 20) throw new Error('Çok parçalı paket için 2–20 parça satırı girmelisin.');
  return lines.map((line, index) => {
    const fields = line.split('|').map(field => field.trim());
    if (fields.length !== 3 || !fields.every(Boolean)) {
      throw new Error('Parça ' + (index + 1) + ' biçimi hatalı. Örnek: Parça 1 | https://... | oyun.part1.rar');
    }
    const url = safeUrl(fields[1]);
    if (!url) throw new Error('Parça ' + (index + 1) + ' HTTPS bağlantısı geçerli değil.');
    return { name: fields[0], url, fileName: fields[2] };
  });
}

function formSizeBytes(values) {
  const amount = Number(values.fileSizeValue);
  if (!Number.isFinite(amount) || amount < 0) throw new Error('Dosya boyutu geçerli değil.');
  const multiplier = values.fileSizeUnit === 'GB' ? 1024 ** 3 : 1024 ** 2;
  const bytes = Math.round(amount * multiplier);
  if (!Number.isSafeInteger(bytes)) throw new Error('Dosya boyutu çok büyük.');
  return bytes;
}

async function refreshAdminView() {
  await loadGames();
  if (activeView === 'admin') renderAdmin();
}

async function handleProfileSubmit(form) {
  const values = formValues(form);
  try {
    appState.local.profile = await window.gamezone.updateProfile(values);
    updateIdentity();
    closeModal();
    showToast('Profil kaydedildi.');
  } catch (error) {
    showToast(error.message || 'Profil kaydedilemedi.', true);
  }
}

async function handleMemberAuthSubmit(form) {
  const values = formValues(form);
  const button = form.querySelector('button[type="submit"], button[data-action="save-game"]');
  if (button) button.disabled = true;
  try {
    if (form.getAttribute('id') === 'member-login-form') {
      await window.gamezone.loginMember(values);
      showToast('GameZone hesabına giriş yapıldı.');
    } else {
      const result = await window.gamezone.registerMember(values);
      if (result.confirmationRequired) {
        showToast('Kayıt alındı. E-posta adresine gelen doğrulama bağlantısını aç, ardından giriş yap.');
        return;
      }
      showToast('GameZone üyeliğin oluşturuldu.');
    }
    await refreshAppState();
    await loadFavorites();
    await loadGames();
    closeModal();
  } catch (error) {
    showToast(error.message || 'Üyelik işlemi tamamlanamadı.', true);
  } finally {
    if (button.isConnected) button.disabled = false;
  }
}

async function handleFounderSubmit(form) {
  const values = formValues(form);
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await window.gamezone.loginFounder(values);
    showToast('Kurucu girişi başarılı.');
    await refreshAppState();
    closeModal();
    await loadGames();
    render();
  } catch (error) {
    showToast(error.message || 'Kurucu girişi başarısız.', true);
  } finally {
    if (button.isConnected) button.disabled = false;
  }
}

async function handleAdminForm(form) {
  if (!form.reportValidity()) return;
  const values = formValues(form);
  const button = form.querySelector('button[type="submit"], button[data-action="save-game"]');
  if (button) button.disabled = true;
  try {
    const formType = form.getAttribute('id');
  if (formType === 'game-form') {
      // FormData only includes checked checkboxes; unchecked boxes are false.
      const selected = [...form.querySelectorAll('input[name="categoryItems"]:checked')].map(input => input.value);
      const custom = String(values.customCategories || '').split(/[;,]/).map(item => item.trim()).filter(Boolean);
      const categories = [...new Set([...selected, ...custom])];
      values.category = categories.join(', ');
      if (!values.category || values.category.length > 300) throw new Error('En az bir kategori seç; toplam uzunluk 300 karakteri aşmamalı.');
      values.isPublished = Object.prototype.hasOwnProperty.call(values, 'isPublished');
      values.parts = parseGamePartsText(values.partsText, Object.prototype.hasOwnProperty.call(values, 'hasParts'));
      if (!values.downloadUrl && values.parts.length === 0) {
        throw new Error('Doğrudan indirme bağlantısı veya çok parçalı paket eklemelisin.');
      }
      values.fileSizeBytes = formSizeBytes(values);
      delete values.categoryItems;
      delete values.customCategories;
      delete values.hasParts;
      delete values.partsText;
      delete values.fileSizeValue;
      delete values.fileSizeUnit;
      await window.gamezone.saveGame(values);
      showToast('Oyun kaydedildi.');
    } else if (formType === 'update-form') {
      // Avoid brittle DOM lookups: read the checkbox state from submitted form data.
      values.isMandatory = Object.prototype.hasOwnProperty.call(values, 'isMandatory');
      values.fileSizeBytes = formSizeBytes(values);
      delete values.fileSizeValue;
      delete values.fileSizeUnit;
      await window.gamezone.publishUpdate(values);
      showToast('Yama kaydedildi.');
      form.reset();
    } else {
      throw new Error('Bilinmeyen yönetim formu. Sayfayı yenileyip tekrar dene.');
    }
    await refreshAdminView();
  } catch (error) {
    showToast(error.message || 'Yönetim işlemi başarısız.', true);
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}

function editGame(id) {
  const game = games.find(item => item.id === id);
  const form = document.getElementById('game-form');
  if (!game || !form) return;
  form.elements.id.value = game.id;
  form.elements.title.value = game.title;
  const remainingCategories = new Set(game.categories || splitCategories(game.category));
  form.querySelectorAll('input[name="categoryItems"]').forEach(input => {
    input.checked = remainingCategories.has(input.value);
    remainingCategories.delete(input.value);
  });
  form.elements.customCategories.value = [...remainingCategories].join(', ');
  form.elements.version.value = game.version;
  form.elements.description.value = game.description;
  form.elements.coverUrl.value = game.cover;
  form.elements.downloadUrl.value = game.downloadUrl;
  form.elements.hasParts.checked = Array.isArray(game.parts) && game.parts.length >= 2;
  form.elements.partsText.value = (game.parts || []).map(part =>
    [part.name, part.url, part.fileName || part.file_name || ''].join(' | ')
  ).join('\n');
  form.elements.fileName.value = game.fileName;
  form.elements.packageType.value = game.packageType;
  const sizeUnit = game.sizeBytes >= 1024 ** 3 ? 'GB' : 'MB';
  form.elements.fileSizeUnit.value = sizeUnit;
  form.elements.fileSizeValue.value = game.sizeBytes
    ? String(Number((game.sizeBytes / (sizeUnit === 'GB' ? 1024 ** 3 : 1024 ** 2)).toFixed(2)))
    : '0';
  form.elements.sha256.value = game.sha256;
  const publishedField = form.querySelector('[name="isPublished"]');
  if (publishedField) publishedField.checked = game.isPublished;
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  showToast('Oyun bilgileri düzenleme alanına yüklendi.');
}

async function performAction(button) {
  const action = button.dataset.action;
  const id = button.dataset.id;

  if (action === 'close-modal') return closeModal();
  if (action === 'set-theme') {
    chooseTheme(button.dataset.theme);
    return;
  }
  if (action === 'open-account') {
    openProfileModal();
    return;
  }
  if (action === 'support-link') {
    await window.gamezone.openExternal(button.dataset.url);
    return;
  }
  if (action === 'save-settings') {
    const maxConcurrentDownloads = Number(document.getElementById('max-concurrent-downloads')?.value);
    const backgroundLowPower = Boolean(document.getElementById('background-low-power')?.checked);
    const minimizeToTray = Boolean(document.getElementById('minimize-to-tray')?.checked);
    launcherSettings = await window.gamezone.saveSettings({ maxConcurrentDownloads, backgroundLowPower, minimizeToTray });
    renderSettings();
    showToast('Launcher ayarları kaydedildi.');
    return;
  }
  if (action === 'save-game') {
    const form = document.getElementById('game-form');
    if (form) await handleAdminForm(form);
    return;
  }
  if (action === 'favorite') {
    const game = games.find(item => item.id === id);
    if (game) {
      await toggleFavorite(game);
      if (!modal.classList.contains('hidden')) await openDetails(game);
    }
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
  if (action === 'download-all-parts') {
    const game = games.find(item => item.id === id);
    if (game) await enqueueGameParts(game);
    return;
  }
  if (action === 'download-part') {
    const game = games.find(item => item.id === id);
    const partIndex = Number(button.dataset.partIndex);
    const part = game?.parts?.[partIndex];
    if (game && part) {
      await enqueueGamePart(game, part, partIndex, true);
      showToast('Oyun parçası kuyruğa eklendi.');
    }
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
    } catch (error) {
      showToast(error.message || 'Yama indirilemedi.', true);
    }
    return;
  }
  if (action === 'pause-download' || action === 'resume-download' || action === 'cancel-download') {
    const result = action === 'pause-download'
      ? await window.gamezone.pauseDownload(id)
      : action === 'resume-download'
        ? await window.gamezone.resumeDownload(id)
        : await window.gamezone.cancelDownload(id);
    await refreshDownloads();
    if (result) showToast(action === 'pause-download' ? 'İndirme duraklatıldı.'
      : action === 'resume-download' ? 'İndirme devam ettiriliyor.' : 'İndirme iptal edildi.');
    return;
  } else if (action === 'clear-finished') await window.gamezone.clearFinishedDownloads();
  else if (action === 'open-folder') await window.gamezone.openDownloadFolder(id);
  else if (action === 'install-download') {
    try {
      const result = await window.gamezone.installDownload(id);
      if (result.type !== 'cancelled') showToast(result.message || 'Kurulum adımı açıldı.');
      await refreshInstalledGames();
      render();
    } catch (error) {
      showToast(error.message || 'Kurulum başarısız.', true);
    }
  } else if (action === 'launch') {
    try {
      await window.gamezone.launchGame(id);
      showToast('Oyun başlatıldı.');
    } catch (error) {
      showToast(error.message || 'Oyun başlatılamadı.', true);
    }
  } else if (action === 'uninstall-game') {
    try {
      const removed = await window.gamezone.uninstallGame(id);
      if (removed) {
        await refreshInstalledGames();
        render();
        if (!modal.classList.contains('hidden')) {
          const game = games.find(item => item.id === id);
          if (game) await openDetails(game);
        }
        showToast('Oyun kaldırıldı.');
      }
    } catch (error) {
      showToast(error.message || 'Oyun kaldırılamadı.', true);
    }
  } else if (action === 'choose-exe') {
    try {
      const selected = await window.gamezone.chooseGameExecutable(id);
      if (selected) {
        await refreshInstalledGames();
        await loadGames();
        if (activeDetailsId) {
          const game = games.find(item => item.id === id);
          if (game) await openDetails(game);
        }
        showToast('Oyun başlatma dosyası kaydedildi.');
      }
    } catch (error) {
      showToast(error.message || 'Dosya seçilemedi.', true);
    }
  } else if (action === 'edit-game') {
    editGame(id);
  } else if (action === 'delete-game') {
    const game = games.find(item => item.id === id);
    if (!game || !window.confirm('“' + game.title + '” katalogdan silinsin mi?')) return;
    try {
      await window.gamezone.deleteGame(id);
      await refreshAdminView();
      await loadFavorites();
      showToast('Oyun silindi.');
    } catch (error) {
      showToast(error.message || 'Oyun silinemedi.', true);
    }
  } else if (action === 'founder-logout' || action === 'member-logout') {
    if (action === 'founder-logout') await window.gamezone.logoutFounder();
    else await window.gamezone.logoutMember();
    await refreshAppState();
    await loadFavorites();
    await loadGames();
    closeModal();
    setView('home');
    showToast('Oturum kapatıldı.');
  } else if (action === 'open-admin') {
    closeModal();
    setView('admin');
  }

  await refreshDownloads();
}

document.addEventListener('click', async event => {
  const viewLink = event.target.closest('[data-view-link]');
  if (viewLink) {
    event.preventDefault();
    setView(viewLink.dataset.viewLink);
    return;
  }
  const nav = event.target.closest('.nav[data-view]');
  if (nav) {
    setView(nav.dataset.view);
    return;
  }
  const filter = event.target.closest('[data-category]');
  if (filter && filtersElement.contains(filter)) {
    activeCategory = filter.dataset.category;
    render();
    return;
  }
  const action = event.target.closest('[data-action]');
  if (!action) return;
  try {
    await performAction(action);
  } catch (error) {
    showToast(error.message || 'İşlem başarısız.', true);
  }
});

document.addEventListener('submit', async event => {
  const form = event.target;
  if (form.id === 'profile-form') {
    event.preventDefault();
    await handleProfileSubmit(form);
  } else if (form.id === 'founder-login-form') {
    event.preventDefault();
    await handleFounderSubmit(form);
  } else if (form.getAttribute('id') === 'member-login-form' || form.getAttribute('id') === 'member-signup-form') {
    event.preventDefault();
    await handleMemberAuthSubmit(form);
  } else if (form.getAttribute('id') === 'game-form' || form.getAttribute('id') === 'update-form') {
    event.preventDefault();
    await handleAdminForm(form);
  }
});


function setThemeForAccount(theme, persist = true) {
  const selected = ['standard', 'winter', 'summer'].includes(theme) ? theme : 'standard';
  if (selected !== 'standard' && !hasMemberThemeAccess()) return applyTheme('standard');
  applyTheme(selected);
  if (persist) {
    const key = themeStorageKey();
    if (key) {
      try { localStorage.setItem(key, selected); } catch {}
    }
  }
}

applyStoredTheme();

function initializeSnowfall() {
  const layer = document.getElementById('snow-layer');
  if (!layer) return;
  const flakes = ['❄', '❅', '❆', '·'];
  const fragment = document.createDocumentFragment();
  for (let index = 0; index < 34; index += 1) {
    const flake = document.createElement('span');
    flake.className = 'snowflake';
    flake.textContent = flakes[index % flakes.length];
    flake.style.left = (Math.random() * 100).toFixed(2) + '%';
    flake.style.animationDuration = (9 + Math.random() * 15).toFixed(2) + 's';
    flake.style.animationDelay = (-Math.random() * 20).toFixed(2) + 's';
    flake.style.fontSize = (7 + Math.random() * 10).toFixed(1) + 'px';
    flake.style.setProperty('--snow-drift', ((Math.random() - 0.5) * 90).toFixed(0) + 'px');
    fragment.appendChild(flake);
  }
  layer.replaceChildren(fragment);
}

initializeSnowfall();

searchInput.addEventListener('input', render);
document.getElementById('browse-games').addEventListener('click', () => setView('library'));
document.getElementById('account-button').addEventListener('click', openProfileModal);
document.getElementById('founder-button').addEventListener('click', openFounderModal);
document.getElementById('download-folder').addEventListener('click', async () => {
  try {
    const folder = await window.gamezone.chooseDownloadFolder();
    if (folder) {
      await refreshAppState();
      showToast('İndirme klasörü kaydedildi.');
    }
  } catch (error) {
    showToast(error.message || 'Klasör seçilemedi.', true);
  }
});
document.getElementById('update-check').addEventListener('click', async () => {
  try {
    await window.gamezone.checkUpdates();
  } catch (error) {
    showToast(error.message || 'Güncelleme kontrol edilemedi.', true);
  }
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
    setUpdateBanner('Yeni sürüm ' + status.version + ' bulundu.', 'Güncellemeyi indir', () => {
      window.gamezone.downloadUpdate().catch(error => showToast(error.message, true));
    });
  } else if (status.state === 'downloading') {
    setUpdateBanner('Güncelleme indiriliyor: %' + status.percent);
  } else if (status.state === 'downloaded') {
    setUpdateBanner('Güncelleme hazır.', 'Yeniden başlat ve kur', () => window.gamezone.installUpdate());
  } else if (status.state === 'current') {
    setUpdateBanner('Launcher güncel.');
  } else if (status.state === 'dev') {
    setUpdateBanner('Geliştirici modunda otomatik güncelleme devre dışıdır.');
  } else if (status.state === 'error') {
    setUpdateBanner('Güncelleme kontrol edilemedi: ' + (status.message || 'Bilinmeyen hata'));
  }
}

window.gamezone.onUpdateStatus(updateStatus);
window.gamezone.onDownloadsChanged(next => {
  downloads = Array.isArray(next) ? next : [];
  renderDownloadCount();
  if (activeView === 'downloads') renderDownloads();
});
window.gamezone.onPlaytimeChanged(next => {
  playtimeByGame = next && typeof next === 'object' ? next : {};
  if (['home', 'library', 'favorites'].includes(activeView)) render();
});
window.gamezone.onNotice(notice => showToast(
  notice.message || 'Uygulama bildirimi',
  notice.type === 'error'
));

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
    await refreshLauncherSettings();
    await refreshPlaytime();
    await loadFavorites();
    await refreshInstalledGames();
    await refreshDownloads();
    await loadGames();
  } catch (error) {
    showToast('Başlangıç sırasında hata oluştu: ' + error.message, true);
  }
}

setView('home');
initialize();
