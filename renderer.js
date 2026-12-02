const grid = document.getElementById("game-grid");
const filtersElement = document.getElementById("filters");
const searchInput = document.getElementById("search");
const banner = document.getElementById("update-banner");
const modal = document.getElementById("game-modal");
const modalContent = document.getElementById("modal-content");
const toast = document.getElementById("toast");

let allGames = [];
let activeView = "home";
let activeCategory = "Tümü";
let toastTimer;
let activeModalGameId = null;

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
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}

function writeLocal(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    showToast("Yerel kayıt alanına erişilemedi.");
  }
}

let favoriteIds = new Set(
  readLocal("gamezone:favorites", []).filter(value => typeof value === "string")
);
let historyItems = readLocal("gamezone:history", []);
if (!Array.isArray(historyItems)) historyItems = [];

function normalizeGames(payload) {
  const records = Array.isArray(payload) ? payload : payload?.games;
  if (!Array.isArray(records)) throw new Error("Oyun kataloğu beklenen biçimde değil.");

  return records
    .filter(game => game && typeof game === "object" && game.id && game.title)
    .map(game => ({
      id: String(game.id),
      title: String(game.title),
      category: String(game.category || "Diğer"),
      description: String(game.description || "Bu oyun için henüz açıklama eklenmedi."),
      version: String(game.version || "Bilinmiyor"),
      cover: safeUrl(game.cover),
      downloadUrl: safeUrl(game.downloadUrl),
      size: String(game.size || "Belirtilmedi"),
      status: String(game.status || "available")
    }));
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 2600);
}

function updateFavoriteCount() {
  document.getElementById("favorite-count").textContent = String(favoriteIds.size);
}

function setView(view) {
  activeView = view;
  activeCategory = "Tümü";
  document.querySelectorAll(".nav[data-view]").forEach(button => {
    button.classList.toggle("active", button.dataset.view === view);
  });

  const config = {
    home: ["Oyun dünyana hoş geldin.", "Kütüphaneni keşfet, favorilerini düzenle.", "KEŞFET", "Öne çıkan oyunlar"],
    library: ["Oyun Kütüphanesi", "Kataloğundaki tüm oyunları tek yerde görüntüle.", "KÜTÜPHANE", "Tüm oyunlar"],
    favorites: ["Favorilerin", "Daha sonra dönmek istediğin oyunlar.", "KİŞİSEL LİSTE", "Favori oyunların"],
    downloads: ["İndirme Geçmişi", "Daha önce açtığın oyun indirme sayfaları.", "SON ETKİNLİKLER", "Açılan indirme sayfaları"]
  }[view];

  if (!config) return;
  document.getElementById("page-title").textContent = config[0];
  document.getElementById("page-subtitle").textContent = config[1];
  document.getElementById("section-eyebrow").textContent = config[2];
  document.getElementById("section-title").textContent = config[3];
  document.getElementById("hero").classList.toggle("hidden", view !== "home");
  document.getElementById("history-note").classList.toggle("hidden", view !== "downloads");
  render();
}

function renderFilters() {
  const categories = ["Tümü", ...new Set(allGames.map(game => game.category).filter(Boolean))];
  if (!categories.includes(activeCategory)) activeCategory = "Tümü";
  filtersElement.innerHTML = categories.map(category =>
    '<button type="button" class="filter' + (category === activeCategory ? " active" : "") +
    '" data-category="' + safeText(category) + '">' + safeText(category) + "</button>"
  ).join("");
  filtersElement.classList.toggle("hidden", activeView === "downloads" || categories.length <= 1);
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

function gameCard(game) {
  const cover = game.cover
    ? '<img src="' + safeText(game.cover) + '" alt="" loading="lazy">'
    : '<div class="cover-placeholder"><span>GZ</span><i>✦</i></div>';
  const isFavorite = favoriteIds.has(game.id);
  const downloadButton = game.downloadUrl
    ? '<button type="button" class="button-download" data-action="download" data-id="' + safeText(game.id) + '">İndirme sayfası <span>↗</span></button>'
    : '<button type="button" class="button-download" disabled>Bağlantı eklenmedi</button>';

  return '<article class="game-card"><div class="game-cover">' + cover +
    '<span class="cover-category">' + safeText(game.category) + '</span>' +
    '<button type="button" class="favorite-button' + (isFavorite ? " selected" : "") +
    '" data-action="favorite" data-id="' + safeText(game.id) + '" aria-label="' +
    (isFavorite ? "Favorilerden çıkar" : "Favorilere ekle") + '">' + (isFavorite ? "★" : "☆") + '</button></div>' +
    '<div class="game-info"><div class="game-title-row"><h3>' + safeText(game.title) + '</h3>' +
    '<span class="game-version">v' + safeText(game.version) + '</span></div>' +
    '<p>' + safeText(game.description) + '</p>' +
    '<div class="game-meta"><span>Dosya boyutu</span><b>' + safeText(game.size) + '</b></div>' +
    '<div class="game-actions">' + downloadButton +
    '<button type="button" class="button-detail" data-action="details" data-id="' + safeText(game.id) + '">Detay</button>' +
    '</div></div></article>';
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Tarih bilinmiyor";
  return date.toLocaleString("tr-TR", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"
  });
}

function renderHistory() {
  const query = searchInput.value.trim().toLocaleLowerCase("tr");
  const matches = historyItems.map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => (entry.title + " " + (entry.category || ""))
      .toLocaleLowerCase("tr").includes(query));

  if (!matches.length) {
    grid.innerHTML = '<div class="empty-state"><span class="empty-icon">↗</span><h3>Henüz geçmiş kaydı yok</h3><p>Bir oyunun indirme sayfasını açtığında burada görünecek.</p></div>';
    document.getElementById("results-count").textContent = "0 kayıt";
    return;
  }

  grid.innerHTML = matches.map(({ entry, index }) =>
    '<article class="history-card"><div class="history-symbol">↗</div>' +
    '<div class="history-copy"><h3>' + safeText(entry.title) + '</h3>' +
    '<p>' + safeText(entry.category || "Oyun") + ' · v' + safeText(entry.version || "—") + '</p>' +
    '<small>' + safeText(formatDate(entry.openedAt)) + '</small></div>' +
    '<button type="button" class="button-download" data-action="history-open" data-index="' + index + '">Tekrar aç <span>↗</span></button></article>'
  ).join("");
  document.getElementById("results-count").textContent = matches.length + " kayıt";
}

function render() {
  updateFavoriteCount();
  renderFilters();
  if (activeView === "downloads") {
    renderHistory();
    return;
  }

  const games = getVisibleGames();
  document.getElementById("results-count").textContent = games.length + " oyun";
  if (!games.length) {
    const message = activeView === "favorites"
      ? "Henüz favori oyunun yok. Oyun kartlarındaki yıldız simgesine tıklayarak ekleyebilirsin."
      : allGames.length
        ? "Aramana uygun oyun bulunamadı. Filtreleri değiştirmeyi dene."
        : "Oyun kataloğu henüz boş. games.json dosyasına oyun eklediğinde burada görünecek.";
    grid.innerHTML = '<div class="empty-state"><span class="empty-icon">⌕</span><h3>Burada şimdilik bir şey yok</h3><p>' +
      safeText(message) + '</p></div>';
    return;
  }
  grid.innerHTML = games.map(gameCard).join("");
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
  if (!modal.classList.contains("hidden") && activeModalGameId === game.id) openDetails(game);
}

async function openExternalAndRecord(entry) {
  const url = safeUrl(entry.url || entry.downloadUrl);
  if (!url) {
    showToast("Bu oyun için geçerli bir HTTPS bağlantısı eklenmemiş.");
    return;
  }

  try {
    await window.gamezone.openExternal(url);
    historyItems.unshift({
      id: String(entry.id || ""),
      title: String(entry.title || "Oyun"),
      category: String(entry.category || "Oyun"),
      version: String(entry.version || "—"),
      url,
      openedAt: new Date().toISOString()
    });
    historyItems = historyItems.slice(0, 40);
    writeLocal("gamezone:history", historyItems);
    showToast("İndirme sayfası tarayıcıda açıldı.");
    if (activeView === "downloads") render();
  } catch (error) {
    showToast("Bağlantı açılamadı: " + (error?.message || "Bilinmeyen hata"));
  }
}

function openGameDownload(game) {
  return openExternalAndRecord({
    id: game.id, title: game.title, category: game.category,
    version: game.version, url: game.downloadUrl
  });
}

function openDetails(game) {
  activeModalGameId = game.id;
  const cover = game.cover
    ? '<img class="modal-cover-image" src="' + safeText(game.cover) + '" alt="">'
    : '<div class="modal-cover-placeholder">GZ</div>';

  modalContent.innerHTML =
    '<div class="modal-cover">' + cover + '<span>' + safeText(game.category) + '</span></div>' +
    '<div class="modal-body"><span class="eyebrow">OYUN DETAYI</span><h2 id="modal-title">' + safeText(game.title) + '</h2>' +
    '<p class="modal-description">' + safeText(game.description) + '</p>' +
    '<div class="detail-grid"><div><small>SÜRÜM</small><b>' + safeText(game.version) + '</b></div>' +
    '<div><small>DOSYA BOYUTU</small><b>' + safeText(game.size) + '</b></div>' +
    '<div><small>KATEGORİ</small><b>' + safeText(game.category) + '</b></div></div>' +
    '<div class="modal-actions"><button type="button" class="primary" data-action="download" data-id="' + safeText(game.id) + '"' +
    (game.downloadUrl ? "" : " disabled") + '>İndirme sayfasına git <b>↗</b></button>' +
    '<button type="button" class="button-detail" data-action="favorite" data-id="' + safeText(game.id) + '">' +
    (favoriteIds.has(game.id) ? "★ Favorilerde" : "☆ Favorilere ekle") + '</button></div></div>';

  modal.classList.remove("hidden");
  modal.setAttribute("aria-hidden", "false");
}

function closeModal() {
  modal.classList.add("hidden");
  modal.setAttribute("aria-hidden", "true");
  activeModalGameId = null;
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
  const action = actionButton.dataset.action;

  if (action === "close-modal") {
    closeModal();
    return;
  }
  if (action === "history-open") {
    const entry = historyItems[Number(actionButton.dataset.index)];
    if (entry) await openExternalAndRecord(entry);
    return;
  }

  const game = allGames.find(item => item.id === actionButton.dataset.id);
  if (!game) return;
  if (action === "favorite") toggleFavorite(game);
  else if (action === "details") openDetails(game);
  else if (action === "download") await openGameDownload(game);
});

searchInput.addEventListener("input", render);
document.getElementById("browse-games").addEventListener("click", () => setView("library"));

document.getElementById("update-check").addEventListener("click", async () => {
  try {
    await window.gamezone.checkUpdates();
  } catch (error) {
    showToast("Güncelleme kontrol edilemedi: " + (error?.message || "Bilinmeyen hata"));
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
  if (status.state === "checking") {
    setUpdateBanner("Launcher güncellemeleri kontrol ediliyor…");
  } else if (status.state === "available") {
    setUpdateBanner("Yeni sürüm " + status.version + " bulundu.", "Güncellemeyi indir", () => {
      window.gamezone.downloadUpdate().catch(error => showToast(error.message));
    });
  } else if (status.state === "downloading") {
    setUpdateBanner("Güncelleme indiriliyor: %" + status.percent);
  } else if (status.state === "downloaded") {
    setUpdateBanner("Güncelleme hazır. Kurulum için uygulama yeniden başlatılmalı.", "Şimdi yeniden başlat", () => {
      window.gamezone.installUpdate();
    });
  } else if (status.state === "current") {
    setUpdateBanner("Launcher güncel. Yeni bir sürüm bulunamadı.");
  } else if (status.state === "dev") {
    setUpdateBanner("Geliştirici modunda otomatik güncelleme devre dışıdır.");
  } else if (status.state === "error") {
    setUpdateBanner("Güncelleme kontrolü başarısız: " + (status.message || "Bilinmeyen hata"));
  }
}

if (window.gamezone?.onUpdateStatus) window.gamezone.onUpdateStatus(updateStatus);
if (window.gamezone?.onAppNotice) {
  window.gamezone.onAppNotice(notice => showToast(notice.message || "Bir uygulama bildirimi var."));
}

document.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    searchInput.focus();
  }
  if (event.key === "Escape") closeModal();
});

async function init() {
  try {
    const payload = await window.gamezone.getGames();
    allGames = normalizeGames(payload);
    render();
  } catch (error) {
    grid.innerHTML = '<div class="empty-state"><span class="empty-icon">!</span><h3>Katalog yüklenemedi</h3><p>' +
      safeText(error?.message || "games.json dosyasını kontrol et.") + '</p></div>';
  }
}

setView("home");
init();