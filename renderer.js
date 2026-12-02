const grid = document.getElementById("game-grid");
const filtersElement = document.getElementById("filters");
const searchInput = document.getElementById("search");
const banner = document.getElementById("update-banner");
const modal = document.getElementById("game-modal");
const modalContent = document.getElementById("modal-content");
const toast = document.getElementById("toast");

let localGames = [];
let allGames = [];
let activeView = "home";
let activeCategory = "Tümü";
let activeAuthMode = "login";
let cloudConfig = { configured: false, url: "", publishableKey: "" };
let authState = { configured: false, user: null, role: "guest" };
let downloads = new Map();
let installedGames = new Map();
let toastTimer;
let modalGameId = null;
let adminFormOpen = false;

function safeText(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function safeUrl(value) {
  try {
    const parsed = new URL(String(value ?? ""));
    return parsed.protocol === "https:" && parsed.hostname ? parsed.href : "";
  } catch {
    return "";
  }
}

function readLocal(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || "null") ?? fallback; }
  catch { return fallback; }
}

function writeLocal(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { showToast("Yerel kayıt alanına erişilemedi."); }
}

let favoriteIds = new Set(readLocal("gamezone:favorites", []).filter(value => typeof value === "string"));
let downloadHistory = readLocal("gamezone:downloads", []);
if (!Array.isArray(downloadHistory)) downloadHistory = [];

function showToast(message) {
  toast.textContent = String(message || "");
  toast.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 3200);
}

function formatBytes(bytes) {
  const value = Number(bytes || 0);
  if (value < 1024) return value + " B";
  const units = ["KB", "MB", "GB", "TB"];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index++;
  }
  return size.toFixed(size >= 100 ? 0 : 1) + " " + units[index];
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Tarih bilinmiyor";
  return date.toLocaleString("tr-TR", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"
  });
}

function mapCloudGame(game) {
  return {
    id: String(game.id),
    title: String(game.title || ""),
    category: String(game.category || "Diğer"),
    description: String(game.description || ""),
    version: String(game.version || "1.0.0"),
    cover: safeUrl(game.cover_url),
    downloadUrl: safeUrl(game.download_url),
    fileName: String(game.file_name || ""),
    size: String(game.file_size || ""),
    installType: String(game.install_type || "zip"),
    launchPath: String(game.launch_path || ""),
    isPublished: Boolean(game.is_published),
    source: "cloud"
  };
}

function normalizeLocalGame(game) {
  return {
    id: String(game.id),
    title: String(game.title || ""),
    category: String(game.category || "Diğer"),
    description: String(game.description || ""),
    version: String(game.version || "1.0.0"),
    cover: safeUrl(game.cover),
    downloadUrl: safeUrl(game.downloadUrl),
    fileName: String(game.fileName || ""),
    size: String(game.size || ""),
    installType: String(game.installType || "zip"),
    launchPath: String(game.launchPath || ""),
    isPublished: true,
    source: "local"
  };
}

async function refreshCatalog() {
  allGames = [...localGames];
  if (cloudConfig.configured) {
    try {
      const records = await window.gamezone.getCloudGames();
      allGames = (Array.isArray(records) ? records : []).map(mapCloudGame);
    } catch (error) {
      showToast("Bulut kataloğu okunamadı: " + error.message);
    }
  }
  render();
}

async function refreshAuth() {
  try {
    authState = await window.gamezone.getAuthState();
  } catch (error) {
    authState = { configured: cloudConfig.configured, user: null, role: "guest", error: error.message };
  }
  updateAccountUI();
}

function updateAccountUI() {
  const signedIn = Boolean(authState.user);
  const name = signedIn ? (authState.user.email || "Hesap") : "Misafir";
  document.getElementById("sidebar-user").textContent = name;
  document.getElementById("sidebar-role").textContent = signedIn
    ? (authState.role === "admin" ? "Yönetici hesabı" : "Üye hesabı")
    : (cloudConfig.configured ? "Giriş yapılmadı" : "Yerel profil");
  document.getElementById("account-button").textContent = signedIn ? "Hesabım" : "Hesap / Giriş";
  document.getElementById("connection-text").textContent = cloudConfig.configured
    ? (signedIn ? "Bulut hesabı bağlı" : "Bulut hazır")
    : "Yerel mod";
  document.getElementById("account-indicator").style.background = signedIn ? "#37d69a" : "#7b849d";
  document.getElementById("admin-nav").classList.toggle("hidden", authState.role !== "admin");
}

function updateCounts() {
  document.getElementById("favorite-count").textContent = String(favoriteIds.size);
  const activeCount = [...downloads.values()].filter(item => ["queued", "downloading", "paused"].includes(item.state)).length;
  document.getElementById("download-count").textContent = String(activeCount);
}

function setView(view) {
  if (view === "admin" && authState.role !== "admin") {
    showToast("Yönetim paneli yalnızca yönetici hesabına açıktır.");
    return;
  }

  activeView = view;
  activeCategory = "Tümü";
  document.querySelectorAll(".nav[data-view]").forEach(button => {
    button.classList.toggle("active", button.dataset.view === view);
  });

  const config = {
    home: ["Oyun dünyana hoş geldin.", "Oyunlarını keşfet, indir ve yönet.", "KEŞFET", "Öne çıkan oyunlar"],
    library: ["Oyun Kütüphanesi", "Kataloğundaki tüm oyunları tek yerde görüntüle.", "KÜTÜPHANE", "Tüm oyunlar"],
    installed: ["Kurulu Oyunlar", "Bilgisayarına çıkardığın ve başlatmaya hazır oyunlar.", "OYUNLARIM", "Kurulu oyunların"],
    favorites: ["Favorilerin", "Daha sonra dönmek istediğin oyunlar.", "KİŞİSEL LİSTE", "Favori oyunların"],
    downloads: ["İndirme Yöneticisi", "İndirmelerini takip et, duraklat ve devam ettir.", "İNDİRME MERKEZİ", "İndirme kuyruğu"],
    admin: ["Yönetim Paneli", "Oyun kataloğunu güvenli şekilde yönet.", "YÖNETİCİ", "Katalog yönetimi"],
    settings: ["Ayarlar", "İndirme konumunu ve bulut bağlantını düzenle.", "TERCİHLER", "Uygulama ayarları"]
  }[view];
  if (!config) return;

  document.getElementById("page-title").textContent = config[0];
  document.getElementById("page-subtitle").textContent = config[1];
  document.getElementById("section-eyebrow").textContent = config[2];
  document.getElementById("section-title").textContent = config[3];
  document.getElementById("hero").classList.toggle("hidden", view !== "home");
  document.getElementById("search-box").classList.toggle("hidden", view === "settings");
  document.getElementById("filter-row").classList.toggle("hidden", ["downloads", "installed", "admin", "settings"].includes(view));
  render();
}

function renderFilters() {
  const categories = ["Tümü", ...new Set(allGames.map(game => game.category).filter(Boolean))];
  if (!categories.includes(activeCategory)) activeCategory = "Tümü";
  filtersElement.innerHTML = categories.map(category =>
    '<button type="button" class="filter' + (category === activeCategory ? " active" : "") +
    '" data-category="' + safeText(category) + '">' + safeText(category) + "</button>"
  ).join("");
  filtersElement.classList.toggle("hidden", !["home", "library", "favorites"].includes(activeView) || categories.length <= 1);
}

function getVisibleGames() {
  const query = searchInput.value.trim().toLocaleLowerCase("tr");
  return allGames.filter(game => {
    const matchesView = activeView !== "favorites" || favoriteIds.has(game.id);
    const matchesCategory = activeCategory === "Tümü" || game.category === activeCategory;
    const matchesQuery = (game.title + " " + game.description + " " + game.category)
      .toLocaleLowerCase("tr").includes(query);
    return matchesView && matchesCategory && matchesQuery;
  });
}

function renderGameCard(game) {
  const installed = installedGames.get(game.id);
  const cover = game.cover
    ? '<img src="' + safeText(game.cover) + '" alt="" loading="lazy">'
    : '<div class="cover-placeholder"><span>GZ</span><i>✦</i></div>';
  const favorite = favoriteIds.has(game.id);
  const download = game.downloadUrl
    ? '<button type="button" class="button-download" data-action="download" data-id="' + safeText(game.id) + '">İndir <span>↓</span></button>'
    : '<button type="button" class="button-download" disabled>Bağlantı yok</button>';
  const installedAction = installed
    ? '<button type="button" class="button-installed" data-action="' + (installed.launchPath ? "launch-game" : "select-exe") +
      '" data-id="' + safeText(game.id) + '">' + (installed.launchPath ? "Oyunu başlat" : "EXE seç") + '</button>'
    : "";

  return '<article class="game-card"><div class="game-cover">' + cover +
    '<span class="cover-category">' + safeText(game.category) + '</span>' +
    '<button type="button" class="favorite-button' + (favorite ? " selected" : "") +
    '" data-action="favorite" data-id="' + safeText(game.id) + '" aria-label="' +
    (favorite ? "Favorilerden çıkar" : "Favorilere ekle") + '">' + (favorite ? "★" : "☆") + '</button></div>' +
    '<div class="game-info"><div class="game-title-row"><h3>' + safeText(game.title) + '</h3>' +
    '<span class="game-version">v' + safeText(game.version) + '</span></div>' +
    '<p>' + safeText(game.description) + '</p>' +
    '<div class="game-meta"><span>Dosya boyutu</span><b>' + safeText(game.size || "Belirtilmedi") + '</b></div>' +
    '<div class="game-actions">' + download + installedAction +
    '<button type="button" class="button-detail" data-action="details" data-id="' + safeText(game.id) + '">Detay</button>' +
    '</div></div></article>';
}

function renderDownloads() {
  const items = [...downloads.values()].sort((a, b) => {
    const rank = value => value === "downloading" ? 0 : value === "queued" ? 1 : value === "paused" ? 2 : value === "error" ? 3 : 4;
    return rank(a.state) - rank(b.state);
  });

  const activeHtml = items.length ? items.map(item => {
    const percent = Number(item.percent || 0);
    let actions = "";
    if (item.state === "downloading" || item.state === "queued") {
      actions = '<button type="button" data-action="pause-download" data-id="' + safeText(item.id) + '">Duraklat</button>' +
        '<button type="button" class="danger-button" data-action="cancel-download" data-id="' + safeText(item.id) + '">İptal</button>';
    } else if (item.state === "paused" || item.state === "error") {
      actions = '<button type="button" data-action="resume-download" data-id="' + safeText(item.id) + '">Devam et</button>' +
        '<button type="button" class="danger-button" data-action="cancel-download" data-id="' + safeText(item.id) + '">İptal</button>';
    } else if (item.state === "completed") {
      actions = '<button type="button" class="button-download" data-action="install-download" data-id="' + safeText(item.id) + '">Kur / Aç</button>';
    }

    const stateLabel = {
      queued: "Sırada", downloading: "İndiriliyor", paused: "Duraklatıldı",
      completed: "Tamamlandı", error: "Hata", cancelled: "İptal edildi"
    }[item.state] || item.state;

    return '<article class="download-card"><div class="download-card-top"><div class="history-symbol">⇩</div>' +
      '<div class="download-copy"><h3>' + safeText(item.title) + '</h3><p>' + safeText(item.fileName) +
      ' · ' + stateLabel + '</p></div><b class="download-percent">' +
      (item.totalBytes ? "%" + percent : (item.state === "completed" ? "%100" : "—")) + '</b></div>' +
      '<div class="progress-track"><span style="width:' + (item.totalBytes ? percent : (item.state === "completed" ? 100 : 0)) + '%"></span></div>' +
      '<div class="download-card-bottom"><small>' + formatBytes(item.bytesReceived) +
      (item.totalBytes ? " / " + formatBytes(item.totalBytes) : "") +
      (item.error ? " · " + safeText(item.error) : "") + '</small><div class="download-actions">' + actions + '</div></div></article>';
  }).join("") : '<div class="empty-state"><span class="empty-icon">⇩</span><h3>İndirme kuyruğu boş</h3><p>Kütüphaneden bir oyun indirerek burada ilerlemeyi takip edebilirsin.</p></div>';

  const historyHtml = downloadHistory.length
    ? '<div class="history-heading">Son tamamlanan indirmeler</div>' + downloadHistory.slice(0, 20).map(item =>
      '<article class="history-card"><div class="history-symbol">✓</div><div class="history-copy"><h3>' +
      safeText(item.title) + '</h3><p>' + safeText(item.fileName) + '</p><small>' + safeText(formatDate(item.completedAt)) +
      '</small></div></article>'
    ).join("")
    : "";

  grid.innerHTML = '<div class="download-toolbar"><button type="button" data-action="open-download-folder">İndirme klasörünü aç</button>' +
    '<button type="button" class="quiet-button" data-action="clear-downloads">Tamamlananları temizle</button></div>' +
    activeHtml + historyHtml;
  document.getElementById("results-count").textContent = items.length + " görev";
  document.getElementById("view-note").textContent = "İndirme motoru doğrudan HTTPS dosya bağlantılarıyla çalışır. Google Drive / MEGA paylaşım sayfaları için doğrudan indirme URL'si gerekir.";
  document.getElementById("view-note").classList.remove("hidden");
}

function renderInstalled() {
  const rows = [...installedGames.values()];
  if (!rows.length) {
    grid.innerHTML = '<div class="empty-state"><span class="empty-icon">▶</span><h3>Henüz kurulu oyun yok</h3><p>Bir ZIP oyun arşivini indirip “Kur / Aç” seçeneğiyle çıkarttığında burada listelenir.</p></div>';
  } else {
    grid.innerHTML = rows.map(game => '<article class="installed-card"><div class="history-symbol">▶</div>' +
      '<div class="history-copy"><h3>' + safeText(game.title) + '</h3><p>' + safeText(game.installDir) +
      '</p><small>' + (game.launchPath ? safeText(game.launchPath) : "Başlatmak için EXE seçilmedi") + '</small></div>' +
      '<div class="download-actions">' +
      '<button type="button" data-action="select-exe" data-id="' + safeText(game.id) + '">' +
      (game.launchPath ? "EXE değiştir" : "EXE seç") + '</button>' +
      '<button type="button" class="button-download" data-action="launch-game" data-id="' + safeText(game.id) +
      '" ' + (game.launchPath ? "" : "disabled") + '>Oyunu başlat</button></div></article>'
    ).join("");
  }
  document.getElementById("results-count").textContent = rows.length + " oyun";
  document.getElementById("view-note").classList.add("hidden");
}

function renderSettings() {
  const user = authState.user;
  const url = cloudConfig.url || "";
  const key = cloudConfig.publishableKey || "";
  grid.innerHTML = '<section class="settings-panel"><div class="settings-heading"><span class="eyebrow">CİHAZ AYARLARI</span>' +
    '<h3>İndirme konumu</h3><p>Oyun dosyalarının kaydedileceği klasör.</p></div>' +
    '<div class="setting-row"><div><b id="download-folder-label">Yükleniyor…</b><small>İndirilen oyun dosyaları ve ZIP\'ten çıkarılan oyunlar bu konumda tutulur.</small></div>' +
    '<button type="button" data-action="choose-download-folder">Klasörü değiştir</button></div></section>' +
    '<section class="settings-panel"><div class="settings-heading"><span class="eyebrow">BULUT HESABI</span>' +
    '<h3>Supabase bağlantısı</h3><p>Üyelik, yönetici hesabı ve çevrim içi oyun kataloğu için Project URL ve publishable key gerekir.</p></div>' +
    '<form id="cloud-config-form" class="settings-form">' +
    '<label>Project URL<input name="url" type="url" required placeholder="https://proje-kodu.supabase.co" value="' + safeText(url) + '"></label>' +
    '<label>Publishable key<input name="publishableKey" required autocomplete="off" placeholder="sb_publishable_..." value="' + safeText(key) + '"></label>' +
    '<p class="security-hint">Buraya yalnızca Publishable key veya eski anon anahtarını gir. Secret / service_role anahtarı masaüstü uygulamasına konulmamalı.</p>' +
    '<div class="settings-actions"><button class="primary" type="submit">Bulut bağlantısını kaydet</button>' +
    '<button type="button" class="button-detail" data-action="account-open">Hesap / Giriş</button></div></form>' +
    '<div class="connection-status">' + (cloudConfig.configured ? "Bulut yapılandırıldı" : "Bulut henüz bağlanmadı") +
    (user ? " · Oturum: " + safeText(user.email) : "") + '</div>' +
    '<p class="settings-docs">Supabase kurulum adımları depodaki supabase/SETUP.md dosyasında bulunur. Önce schema.sql çalıştırılmalı, sonra ilk yönetici hesabı SQL ile atanmalıdır.</p></section>';
  document.getElementById("results-count").textContent = "";
  document.getElementById("view-note").classList.add("hidden");
  window.gamezone.getDownloadFolder().then(folder => {
    const label = document.getElementById("download-folder-label");
    if (label) label.textContent = folder;
  }).catch(error => showToast(error.message));
}

function adminForm(game = {}) {
  return '<section class="settings-panel admin-editor"><div class="settings-heading"><span class="eyebrow">KATALOG EDİTÖRÜ</span>' +
    '<h3>' + (game.id ? "Oyunu düzenle" : "Yeni oyun ekle") + '</h3><p>Bağlantı doğrudan indirilebilir bir dosyaya işaret etmelidir.</p></div>' +
    '<form id="game-form" class="admin-form">' +
    '<input type="hidden" name="id" value="' + safeText(game.id || "") + '">' +
    '<label>Oyun adı<input name="title" required maxlength="120" value="' + safeText(game.title || "") + '"></label>' +
    '<label>Kategori<input name="category" required maxlength="50" value="' + safeText(game.category || "Aksiyon") + '"></label>' +
    '<label>Sürüm<input name="version" required maxlength="40" value="' + safeText(game.version || "1.0.0") + '"></label>' +
    '<label>Dosya boyutu<input name="size" maxlength="40" placeholder="25 GB" value="' + safeText(game.size || "") + '"></label>' +
    '<label>Dosya adı<input name="fileName" maxlength="150" placeholder="oyun.zip" value="' + safeText(game.fileName || "") + '"></label>' +
    '<label>Kapak görseli (HTTPS)<input name="cover" type="url" value="' + safeText(game.cover || "") + '"></label>' +
    '<label>Doğrudan indirme URL\'si (HTTPS)<input name="downloadUrl" type="url" value="' + safeText(game.downloadUrl || "") + '"></label>' +
    '<label class="wide-field">Açıklama<textarea name="description" rows="3" maxlength="2000">' + safeText(game.description || "") + '</textarea></label>' +
    '<label>Kurulum türü<select name="installType"><option value="zip" ' + (game.installType !== "installer" && game.installType !== "portable" ? "selected" : "") + '>ZIP arşivi</option>' +
    '<option value="installer" ' + (game.installType === "installer" ? "selected" : "") + '>EXE kurulum dosyası</option>' +
    '<option value="portable" ' + (game.installType === "portable" ? "selected" : "") + '>Taşınabilir uygulama</option></select></label>' +
    '<label>Başlatma yolu (isteğe bağlı)<input name="launchPath" placeholder="Bin/Game.exe" value="' + safeText(game.launchPath || "") + '"></label>' +
    '<label class="check-label"><input name="isPublished" type="checkbox" ' + (game.id ? (game.isPublished ? "checked" : "") : "checked") + '> Oyunu yayımla</label>' +
    '<div class="admin-form-actions"><button class="primary" type="submit">Kaydet</button><button class="button-detail" type="button" data-action="cancel-game-edit">Vazgeç</button></div>' +
    '</form></section>';
}

function renderAdmin() {
  const list = allGames.map(game => '<article class="admin-game-row"><div class="history-symbol">GZ</div>' +
    '<div class="history-copy"><h3>' + safeText(game.title) + '</h3><p>' + safeText(game.category) + ' · v' +
    safeText(game.version) + ' · ' + (game.isPublished ? "Yayında" : "Taslak") + '</p></div>' +
    '<div class="download-actions"><button type="button" data-action="edit-game" data-id="' + safeText(game.id) + '">Düzenle</button>' +
    '<button type="button" class="danger-button" data-action="delete-game" data-id="' + safeText(game.id) + '">Sil</button></div></article>'
  ).join("");
  grid.innerHTML = '<div class="admin-toolbar"><p>' + allGames.length + ' kayıtlı oyun</p>' +
    '<button type="button" class="primary" data-action="new-game">+ Yeni oyun ekle</button></div>' +
    (adminFormOpen ? adminForm() : "") +
    (list || '<div class="empty-state"><h3>Katalog boş</h3><p>Yeni oyun ekleyerek başlayabilirsin.</p></div>');
  document.getElementById("results-count").textContent = allGames.length + " oyun";
  document.getElementById("view-note").textContent = "Yönetici yetkileri Supabase user_roles tablosundaki rol ile denetlenir. Bu ekrandaki işlemler ayrıca veritabanı RLS politikalarıyla korunur.";
  document.getElementById("view-note").classList.remove("hidden");
}

function render() {
  updateCounts();
  if (activeView === "downloads") return renderDownloads();
  if (activeView === "installed") return renderInstalled();
  if (activeView === "settings") return renderSettings();
  if (activeView === "admin") return renderAdmin();

  document.getElementById("view-note").classList.add("hidden");
  renderFilters();
  const games = getVisibleGames();
  document.getElementById("results-count").textContent = games.length + " oyun";

  if (!games.length) {
    const message = activeView === "favorites"
      ? "Henüz favori oyunun yok. Kartlardaki yıldız simgesine tıklayarak ekleyebilirsin."
      : allGames.length
        ? "Aramana uygun oyun bulunamadı. Filtreleri değiştirmeyi dene."
        : "Oyun kataloğu boş. Yönetici hesabıyla giriş yapıp yeni oyun ekleyebilirsin.";
    grid.innerHTML = '<div class="empty-state"><span class="empty-icon">⌕</span><h3>Burada şimdilik bir şey yok</h3><p>' +
      safeText(message) + '</p></div>';
    return;
  }
  grid.innerHTML = games.map(renderGameCard).join("");
}

function toggleFavorite(game) {
  if (favoriteIds.has(game.id)) {
    favoriteIds.delete(game.id);
    showToast("Favorilerden çıkarıldı.");
  } else {
    favoriteIds.add(game.id);
    showToast("Favorilerine eklendi.");
  }
  writeLocal("gamezone:favorites", [...favoriteIds]);
  render();
  if (modalGameId === game.id && !modal.classList.contains("hidden")) openDetails(game);
}

async function startGameDownload(game) {
  if (!game.downloadUrl) {
    showToast("Bu oyun için doğrudan HTTPS indirme bağlantısı eklenmemiş.");
    return;
  }
  try {
    const result = await window.gamezone.startDownload({
      gameId: game.id,
      title: game.title,
      downloadUrl: game.downloadUrl,
      fileName: game.fileName,
      version: game.version,
      installType: game.installType
    });
    showToast("İndirme kuyruğa eklendi: " + result.fileName);
    setView("downloads");
    downloads = new Map((await window.gamezone.getDownloads()).map(item => [item.id, item]));
    render();
  } catch (error) {
    showToast("İndirme başlatılamadı: " + error.message);
  }
}

function openDetails(game) {
  modalGameId = game.id;
  const installed = installedGames.get(game.id);
  const cover = game.cover
    ? '<img class="modal-cover-image" src="' + safeText(game.cover) + '" alt="">'
    : '<div class="modal-cover-placeholder">GZ</div>';

  modalContent.innerHTML =
    '<div class="modal-cover">' + cover + '<span>' + safeText(game.category) + '</span></div>' +
    '<div class="modal-body"><span class="eyebrow">OYUN DETAYI</span><h2 id="modal-title">' + safeText(game.title) + '</h2>' +
    '<p class="modal-description">' + safeText(game.description) + '</p>' +
    '<div class="detail-grid"><div><small>SÜRÜM</small><b>' + safeText(game.version) + '</b></div>' +
    '<div><small>DOSYA BOYUTU</small><b>' + safeText(game.size || "Belirtilmedi") + '</b></div>' +
    '<div><small>KURULUM</small><b>' + safeText(game.installType || "zip") + '</b></div></div>' +
    '<div class="modal-actions"><button type="button" class="primary" data-action="download" data-id="' + safeText(game.id) +
    '"' + (game.downloadUrl ? "" : " disabled") + '>İndir <b>↓</b></button>' +
    '<button type="button" class="button-detail" data-action="favorite" data-id="' + safeText(game.id) + '">' +
    (favoriteIds.has(game.id) ? "★ Favorilerde" : "☆ Favorilere ekle") + '</button>' +
    (installed ? '<button type="button" class="button-detail" data-action="' + (installed.launchPath ? "launch-game" : "select-exe") +
    '" data-id="' + safeText(game.id) + '">' + (installed.launchPath ? "Oyunu başlat" : "EXE seç") + '</button>' :
    '<button type="button" class="button-detail" data-action="register-installed" data-id="' + safeText(game.id) + '">Kurulu oyunu ekle</button>') +
    '</div></div>';

  modal.classList.remove("hidden");
  modal.setAttribute("aria-hidden", "false");
}

function closeModal() {
  modal.classList.add("hidden");
  modal.setAttribute("aria-hidden", "true");
  modalGameId = null;
}

function openAccountModal(mode = "login") {
  activeAuthMode = mode;
  modalContent.innerHTML = '<div class="modal-body account-modal"><span class="eyebrow">GAMEZONE HESABI</span>' +
    '<h2 id="modal-title">' + (authState.user ? "Hesabın" : "GameZone hesabına bağlan") + '</h2>' +
    (authState.user
      ? '<p class="modal-description">Giriş yapan hesap: ' + safeText(authState.user.email) + '<br>Rol: ' +
        safeText(authState.role === "admin" ? "Yönetici" : "Üye") + '</p>' +
        '<div class="modal-actions"><button class="primary" type="button" data-action="account-signout">Çıkış yap</button>' +
        '<button class="button-detail" type="button" data-action="close-modal">Kapat</button></div>'
      : !cloudConfig.configured
        ? '<p class="modal-description">Üyelik sistemini kullanmak için önce Ayarlar bölümünden Supabase Project URL ve publishable key eklenmeli.</p>' +
          '<button type="button" class="primary" data-action="open-settings">Ayarlara git</button>'
        : '<div class="auth-tabs"><button type="button" class="' + (mode === "login" ? "active" : "") +
          '" data-action="auth-mode-login">Giriş yap</button><button type="button" class="' +
          (mode === "signup" ? "active" : "") + '" data-action="auth-mode-signup">Kayıt ol</button></div>' +
          '<form id="auth-form" class="auth-form">' +
          (mode === "signup" ? '<label>Görünen ad<input name="displayName" maxlength="60" placeholder="Adın"></label>' : "") +
          '<label>E-posta<input type="email" name="email" required autocomplete="email" placeholder="ornek@mail.com"></label>' +
          '<label>Şifre<input type="password" name="password" required minlength="8" autocomplete="' +
          (mode === "login" ? "current-password" : "new-password") + '" placeholder="En az 8 karakter"></label>' +
          '<button class="primary" type="submit">' + (mode === "login" ? "Giriş yap" : "Hesap oluştur") + '</button>' +
          '<p class="security-hint">Şifren Supabase Auth tarafından yönetilir; launcher içinde düz metin olarak saklanmaz.</p></form>')
    + '</div>';
  modal.classList.remove("hidden");
  modal.setAttribute("aria-hidden", "false");
}

function openGameEdit(game = null) {
  adminFormOpen = true;
  grid.innerHTML = adminForm(game || {});
  document.getElementById("results-count").textContent = "";
  document.getElementById("view-note").classList.add("hidden");
  grid.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function handleAdminSubmit(form) {
  const data = new FormData(form);
  const game = {
    id: data.get("id"),
    title: data.get("title"),
    category: data.get("category"),
    version: data.get("version"),
    size: data.get("size"),
    fileName: data.get("fileName"),
    cover: data.get("cover"),
    downloadUrl: data.get("downloadUrl"),
    description: data.get("description"),
    installType: data.get("installType"),
    launchPath: data.get("launchPath"),
    isPublished: data.get("isPublished") === "on"
  };
  try {
    await window.gamezone.saveCloudGame(game);
    adminFormOpen = false;
    await refreshCatalog();
    showToast("Oyun kataloğa kaydedildi.");
  } catch (error) {
    showToast("Oyun kaydedilemedi: " + error.message);
  }
}

async function handleCloudConfigSubmit(form) {
  const data = new FormData(form);
  try {
    await window.gamezone.saveCloudConfig({
      url: data.get("url"),
      publishableKey: data.get("publishableKey")
    });
    cloudConfig = await window.gamezone.getCloudConfig();
    await refreshAuth();
    await refreshCatalog();
    showToast("Bulut bağlantı ayarları kaydedildi.");
  } catch (error) {
    showToast("Bulut ayarı kaydedilemedi: " + error.message);
  }
}

async function refreshInstalled() {
  const records = await window.gamezone.getInstalledGames();
  installedGames = new Map((Array.isArray(records) ? records : []).map(item => [item.id, item]));
}

async function refreshDownloads() {
  const records = await window.gamezone.getDownloads();
  downloads = new Map((Array.isArray(records) ? records : []).map(item => [item.id, item]));
  updateCounts();
}

async function handleAction(action, id, button) {
  if (action === "close-modal") return closeModal();
  if (action === "open-settings") {
    closeModal();
    setView("settings");
    return;
  }
  if (action === "account-open") return openAccountModal();

  if (action === "auth-mode-login") return openAccountModal("login");
  if (action === "auth-mode-signup") return openAccountModal("signup");

  if (action === "account-signout") {
    try {
      await window.gamezone.signOut();
      authState = { configured: cloudConfig.configured, user: null, role: "guest" };
      updateAccountUI();
      await refreshCatalog();
      closeModal();
      showToast("Hesaptan çıkış yapıldı.");
    } catch (error) {
      showToast("Çıkış yapılamadı: " + error.message);
    }
    return;
  }

  if (action === "new-game") return openGameEdit();
  if (action === "cancel-game-edit") {
    adminFormOpen = false;
    renderAdmin();
    return;
  }
  if (action === "edit-game") {
    const game = allGames.find(item => item.id === id);
    if (game) openGameEdit(game);
    return;
  }
  if (action === "delete-game") {
    const game = allGames.find(item => item.id === id);
    if (!game) return;
    if (!window.confirm('"' + game.title + '" oyununu katalogdan kaldırmak istiyor musun?')) return;
    try {
      await window.gamezone.deleteCloudGame(id);
      await refreshCatalog();
      showToast("Oyun katalogdan kaldırıldı.");
    } catch (error) {
      showToast("Oyun silinemedi: " + error.message);
    }
    return;
  }

  if (action === "choose-download-folder") {
    try {
      const folder = await window.gamezone.chooseDownloadFolder();
      showToast("İndirme konumu güncellendi.");
      const label = document.getElementById("download-folder-label");
      if (label) label.textContent = folder;
    } catch (error) {
      showToast(error.message);
    }
    return;
  }
  if (action === "open-download-folder") {
    try { await window.gamezone.openDownloadFolder(); }
    catch (error) { showToast(error.message); }
    return;
  }
  if (action === "clear-downloads") {
    await window.gamezone.clearFinishedDownloads();
    await refreshDownloads();
    if (activeView === "downloads") renderDownloads();
    return;
  }
  if (action === "pause-download") {
    await window.gamezone.pauseDownload(id);
    return;
  }
  if (action === "resume-download") {
    await window.gamezone.resumeDownload(id);
    return;
  }
  if (action === "cancel-download") {
    await window.gamezone.cancelDownload(id);
    downloads.delete(id);
    render();
    return;
  }
  if (action === "install-download") {
    try {
      const result = await window.gamezone.installDownload(id);
      await refreshInstalled();
      showToast(result.message || "İşlem tamamlandı.");
      render();
    } catch (error) {
      showToast("Kurulum işlemi başarısız: " + error.message);
    }
    return;
  }
  if (action === "register-installed") {
    const game = allGames.find(item => item.id === id);
    if (!game) return;
    try {
      const result = await window.gamezone.registerInstalledGame({
        gameId: game.id,
        title: game.title,
        version: game.version
      });
      await refreshInstalled();
      if (result) showToast("Kurulu oyun GameZone'a eklendi.");
      render();
    } catch (error) {
      showToast("Oyun eklenemedi: " + error.message);
    }
    return;
  }
  if (action === "select-exe") {
    try {
      const result = await window.gamezone.selectGameExecutable(id);
      await refreshInstalled();
      if (result) showToast("Oyun EXE dosyası kaydedildi.");
      render();
      if (modalGameId) {
        const game = allGames.find(item => item.id === modalGameId);
        if (game) openDetails(game);
      }
    } catch (error) {
      showToast(error.message);
    }
    return;
  }
  if (action === "launch-game") {
    try {
      await window.gamezone.launchGame(id);
      showToast("Oyun başlatıldı.");
    } catch (error) {
      showToast("Oyun başlatılamadı: " + error.message);
    }
    return;
  }

  const game = allGames.find(item => item.id === id);
  if (!game) return;
  if (action === "favorite") toggleFavorite(game);
  else if (action === "details") openDetails(game);
  else if (action === "download") await startGameDownload(game);
}

document.addEventListener("click", async event => {
  const viewLink = event.target.closest("[data-view-link]");
  if (viewLink) {
    event.preventDefault();
    setView(viewLink.dataset.viewLink);
    return;
  }

  const navButton = event.target.closest(".nav[data-view]");
  if (navButton) {
    setView(navButton.dataset.view);
    return;
  }

  const filterButton = event.target.closest("[data-category]");
  if (filterButton && filtersElement.contains(filterButton)) {
    activeCategory = filterButton.dataset.category;
    render();
    return;
  }

  const actionButton = event.target.closest("[data-action]");
  if (!actionButton) return;
  await handleAction(actionButton.dataset.action, actionButton.dataset.id, actionButton);
});

document.addEventListener("submit", async event => {
  if (event.target.id === "auth-form") {
    event.preventDefault();
    const data = new FormData(event.target);
    const payload = {
      email: data.get("email"),
      password: data.get("password"),
      displayName: data.get("displayName")
    };
    const submit = event.target.querySelector("button[type=submit]");
    if (submit) submit.disabled = true;
    try {
      if (activeAuthMode === "signup") {
        const result = await window.gamezone.signUp(payload);
        showToast(result.message);
        if (result.needsEmailConfirmation) openAccountModal("login");
        else {
          await refreshAuth();
          await refreshCatalog();
          closeModal();
        }
      } else {
        await window.gamezone.signIn(payload);
        await refreshAuth();
        await refreshCatalog();
        closeModal();
        showToast("Giriş başarılı.");
      }
    } catch (error) {
      showToast("Hesap işlemi başarısız: " + error.message);
      if (submit) submit.disabled = false;
    }
    return;
  }

  if (event.target.id === "cloud-config-form") {
    event.preventDefault();
    await handleCloudConfigSubmit(event.target);
    return;
  }

  if (event.target.id === "game-form") {
    event.preventDefault();
    await handleAdminSubmit(event.target);
  }
});

searchInput.addEventListener("input", render);
document.getElementById("browse-games").addEventListener("click", () => setView("library"));
document.getElementById("account-open").addEventListener("click", () => openAccountModal());
document.getElementById("account-button").addEventListener("click", () => openAccountModal());
document.getElementById("update-check").addEventListener("click", async () => {
  try {
    await window.gamezone.checkUpdates();
  } catch (error) {
    showToast("Güncelleme kontrol edilemedi: " + error.message);
  }
});

function setUpdateBanner(message, actionLabel, action) {
  banner.replaceChildren();
  banner.classList.remove("hidden");
  const text = document.createElement("span");
  text.textContent = message;
  banner.append(text);
  if (actionLabel && action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = actionLabel;
    button.addEventListener("click", action);
    banner.append(button);
  }
}

function updateStatus(status) {
  if (status.state === "checking") setUpdateBanner("Launcher güncellemeleri kontrol ediliyor…");
  else if (status.state === "available") setUpdateBanner("Yeni sürüm " + status.version + " bulundu.", "Güncellemeyi indir", () => {
    window.gamezone.downloadUpdate().catch(error => showToast(error.message));
  });
  else if (status.state === "downloading") setUpdateBanner("Güncelleme indiriliyor: %" + status.percent);
  else if (status.state === "downloaded") setUpdateBanner("Güncelleme hazır.", "Şimdi yeniden başlat", () => window.gamezone.installUpdate());
  else if (status.state === "current") setUpdateBanner("Launcher güncel. Yeni bir sürüm bulunamadı.");
  else if (status.state === "dev") setUpdateBanner("Geliştirici modunda otomatik güncelleme devre dışıdır.");
  else if (status.state === "error") setUpdateBanner("Güncelleme kontrolü başarısız: " + (status.message || "Bilinmeyen hata"));
}

window.gamezone.onUpdateStatus(updateStatus);
window.gamezone.onAppNotice(notice => showToast(notice.message || "Uygulama bildirimi."));
window.gamezone.onDownloadUpdate(update => {
  downloads.set(update.id, update);
  if (update.state === "completed" && !downloadHistory.some(item => item.id === update.id)) {
    downloadHistory.unshift({
      id: update.id,
      title: update.title,
      fileName: update.fileName,
      completedAt: new Date().toISOString()
    });
    downloadHistory = downloadHistory.slice(0, 30);
    writeLocal("gamezone:downloads", downloadHistory);
  }
  updateCounts();
  if (activeView === "downloads") renderDownloads();
});
window.gamezone.onInstalledGamesUpdate(records => {
  installedGames = new Map((Array.isArray(records) ? records : []).map(item => [item.id, item]));
  render();
});

document.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    searchInput.focus();
  }
  if (event.key === "Escape") closeModal();
});

async function init() {
  try {
    const [localPayload, config] = await Promise.all([
      window.gamezone.getGames(),
      window.gamezone.getCloudConfig()
    ]);
    localGames = (Array.isArray(localPayload) ? localPayload : localPayload?.games || []).map(normalizeLocalGame);
    cloudConfig = config || cloudConfig;
    await refreshAuth();
    await refreshInstalled();
    await refreshDownloads();
    await refreshCatalog();
  } catch (error) {
    grid.innerHTML = '<div class="empty-state"><span class="empty-icon">!</span><h3>Launcher başlatılamadı</h3><p>' +
      safeText(error.message || "Beklenmeyen bir hata oluştu.") + '</p></div>';
  }
}

setView("home");
init();