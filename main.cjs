const {
  app, BrowserWindow, ipcMain, shell, dialog, safeStorage
} = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");
const { createWriteStream } = require("node:fs");
const { pipeline } = require("node:stream/promises");
const { Readable, Transform } = require("node:stream");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { autoUpdater } = require("electron-updater");

let win;
let settings = { downloadFolder: "", cloud: { url: "", publishableKey: "" } };
let authSession = null;
const downloadJobs = new Map();
const installedGames = new Map();
let activeDownloads = 0;
const MAX_PARALLEL_DOWNLOADS = 2;

const userDataPath = () => app.getPath("userData");
const settingsPath = () => path.join(userDataPath(), "settings.json");
const authPath = () => path.join(userDataPath(), "auth.bin");
const installedPath = () => path.join(userDataPath(), "installed-games.json");

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function safeGameId(value) {
  const normalized = String(value || "").trim().replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 64);
  return normalized || randomUUID();
}

function safeFileName(value) {
  let name = path.basename(String(value || "game-download").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_"));
  name = name.replace(/[. ]+$/g, "").trim().slice(0, 150);
  if (!name || name === "." || name === "..") name = "game-download";
  return name;
}

function validateHttpsUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value || ""));
  } catch {
    throw new Error("Bağlantı adresi geçersiz.");
  }
  if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) {
    throw new Error("Yalnızca kullanıcı bilgisi içermeyen HTTPS bağlantıları kullanılabilir.");
  }
  return parsed;
}

function parseError(data, fallback) {
  return data?.msg || data?.message || data?.error_description || data?.error || fallback;
}

async function ensureFolder(directory) {
  await fs.mkdir(directory, { recursive: true });
  return directory;
}

async function saveSettings() {
  await ensureFolder(userDataPath());
  await fs.writeFile(settingsPath(), JSON.stringify(settings, null, 2), "utf8");
}

async function loadSettings() {
  await ensureFolder(userDataPath());
  try {
    const loaded = JSON.parse(await fs.readFile(settingsPath(), "utf8"));
    if (typeof loaded.downloadFolder === "string") settings.downloadFolder = loaded.downloadFolder;
    if (loaded.cloud && typeof loaded.cloud === "object") {
      settings.cloud = {
        url: String(loaded.cloud.url || ""),
        publishableKey: String(loaded.cloud.publishableKey || "")
      };
    }
  } catch (error) {
    if (error.code !== "ENOENT") send("app-notice", { type: "warning", message: "Ayarlar dosyası okunamadı; varsayılan ayarlar kullanılacak." });
  }

  if (!settings.downloadFolder) settings.downloadFolder = path.join(app.getPath("downloads"), "GameZone");
  await ensureFolder(settings.downloadFolder);
}

async function loadInstalledGames() {
  try {
    const records = JSON.parse(await fs.readFile(installedPath(), "utf8"));
    if (Array.isArray(records)) {
      for (const record of records) {
        if (record && record.id && record.installDir) installedGames.set(record.id, record);
      }
    }
  } catch (error) {
    if (error.code !== "ENOENT") send("app-notice", { type: "warning", message: "Kurulu oyun listesi okunamadı." });
  }
}

async function saveInstalledGames() {
  await fs.writeFile(installedPath(), JSON.stringify([...installedGames.values()], null, 2), "utf8");
}

async function saveAuthSession() {
  if (!authSession) {
    await fs.rm(authPath(), { force: true });
    return;
  }

  if (!safeStorage.isEncryptionAvailable()) return;
  const encrypted = safeStorage.encryptString(JSON.stringify(authSession));
  await fs.writeFile(authPath(), encrypted);
}

async function loadAuthSession() {
  if (!safeStorage.isEncryptionAvailable()) return;
  try {
    const encrypted = await fs.readFile(authPath());
    authSession = JSON.parse(safeStorage.decryptString(encrypted));
  } catch (error) {
    if (error.code !== "ENOENT") {
      authSession = null;
      await fs.rm(authPath(), { force: true }).catch(() => {});
    }
  }
}

function getCloudConfigOrThrow() {
  const url = validateHttpsUrl(settings.cloud.url);
  const key = String(settings.cloud.publishableKey || "").trim();
  if (!key || key.toLowerCase().includes("service_role") || key.startsWith("sb_secret_")) {
    throw new Error("Supabase publishable/anon anahtarı ayarlanmamış. Secret veya service_role anahtarı masaüstü uygulamasında kullanılamaz.");
  }

  if (key.startsWith("sb_publishable_")) return { baseUrl: url.origin, key };

  const parts = key.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      if (payload.role === "anon") return { baseUrl: url.origin, key };
    } catch {}
  }
  throw new Error("Anahtar geçerli bir sb_publishable_ veya legacy anon anahtarı değil.");
}

async function cloudRequest(apiPath, options = {}) {
  const cloud = getCloudConfigOrThrow();
  const url = new URL(apiPath.replace(/^\/+/, ""), cloud.baseUrl + "/");
  const headers = {
    apikey: cloud.key,
    Accept: "application/json",
    ...(options.headers || {})
  };
  if (options.token) headers.Authorization = "Bearer " + options.token;
  else if (options.useAnonAuthorization !== false && !cloud.key.startsWith("sb_publishable_")) {
    headers.Authorization = "Bearer " + cloud.key;
  }
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  const response = await fetch(url, {
    method: options.method || "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: AbortSignal.timeout(20000)
  });

  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = { message: text.slice(0, 500) }; }
  }

  if (!response.ok) {
    throw new Error(parseError(data, "Bulut servisi HTTP " + response.status + " hatası döndürdü."));
  }
  return data;
}

async function refreshSession() {
  if (!authSession?.refresh_token) return null;
  const result = await cloudRequest("auth/v1/token?grant_type=refresh_token", {
    method: "POST",
    useAnonAuthorization: false,
    body: { refresh_token: authSession.refresh_token }
  });
  if (!result?.access_token || !result?.refresh_token) throw new Error("Oturum yenilenemedi. Yeniden giriş yap.");
  authSession = {
    access_token: result.access_token,
    refresh_token: result.refresh_token,
    expires_at: Date.now() + Number(result.expires_in || 3600) * 1000,
    user: result.user || authSession.user || null
  };
  await saveAuthSession();
  return authSession;
}

async function getValidSession() {
  if (!authSession?.access_token) return null;
  if (Number(authSession.expires_at || 0) < Date.now() + 60000) {
    await refreshSession();
  }
  return authSession;
}

async function getAuthState() {
  const session = await getValidSession();
  if (!session) return { configured: Boolean(settings.cloud.url && settings.cloud.publishableKey), user: null, role: "guest" };

  try {
    const user = await cloudRequest("auth/v1/user", { token: session.access_token, useAnonAuthorization: false });
    const roles = await cloudRequest("rest/v1/user_roles?select=role&user_id=eq." + encodeURIComponent(user.id), {
      token: session.access_token
    });
    const role = Array.isArray(roles) && roles.some(item => item.role === "admin") ? "admin" : "user";
    authSession.user = user;
    return { configured: true, user: { id: user.id, email: user.email }, role };
  } catch (error) {
    if (/expired|invalid.*token|jwt/i.test(error.message)) {
      authSession = null;
      await saveAuthSession();
      return { configured: true, user: null, role: "guest", error: "Oturumun sona erdi. Yeniden giriş yap." };
    }
    throw error;
  }
}

async function requireAdmin() {
  const state = await getAuthState();
  if (!state.user || state.role !== "admin") throw new Error("Bu işlem için yönetici yetkisi gerekiyor.");
  return authSession.access_token;
}

function emitDownload(task) {
  send("download-update", {
    id: task.id,
    gameId: task.gameId,
    title: task.title,
    version: task.version || "1.0.0",
    installType: task.installType || "zip",
    fileName: task.fileName,
    state: task.state,
    bytesReceived: task.bytesReceived || 0,
    totalBytes: task.totalBytes || 0,
    percent: task.totalBytes ? Math.min(100, Math.floor((task.bytesReceived / task.totalBytes) * 100)) : 0,
    error: task.error || ""
  });
}

async function chooseUniquePath(directory, fileName) {
  const parsed = path.parse(fileName);
  let candidate = path.join(directory, fileName);
  let index = 1;
  while (true) {
    try {
      await fs.access(candidate);
      candidate = path.join(directory, parsed.name + " (" + index++ + ")" + parsed.ext);
    } catch (error) {
      if (error.code === "ENOENT") return candidate;
      throw error;
    }
  }
}

async function fetchWithRedirects(initialUrl, headers, signal) {
  let currentUrl = initialUrl;
  for (let count = 0; count <= 5; count++) {
    validateHttpsUrl(currentUrl);
    const response = await fetch(currentUrl, { headers, redirect: "manual", signal });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (!location) throw new Error("İndirme sunucusu geçersiz yönlendirme döndürdü.");
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    return response;
  }
  throw new Error("İndirme bağlantısı çok fazla yönlendirme yaptı.");
}

async function runDownload(task) {
  try {
    await ensureFolder(settings.downloadFolder);
    const stat = await fs.stat(task.tempPath).catch(error => error.code === "ENOENT" ? null : Promise.reject(error));
    let offset = stat?.size || 0;
    task.bytesReceived = offset;
    task.error = "";
    task.state = "downloading";
    emitDownload(task);

    const controller = new AbortController();
    task.controller = controller;
    const response = await fetchWithRedirects(
      task.url,
      offset ? { Range: "bytes=" + offset + "-" } : {},
      controller.signal
    );

    if (response.status === 416 && offset > 0) {
      const range = response.headers.get("content-range") || "";
      const match = range.match(/\*\/(\d+)$/);
      await response.body?.cancel().catch(() => {});
      if (!match || Number(match[1]) !== offset) {
        throw new Error("Sunucu devam ettirilen indirmeyi doğrulayamadı. İndirmeyi iptal edip yeniden başlat.");
      }
      task.totalBytes = offset;
    } else {
      if (response.status !== 200 && response.status !== 206) {
        await response.body?.cancel().catch(() => {});
        throw new Error("İndirme sunucusu HTTP " + response.status + " döndürdü.");
      }

      const contentType = (response.headers.get("content-type") || "").toLowerCase();
      if (contentType.includes("text/html")) {
        await response.body?.cancel().catch(() => {});
        throw new Error("Bu bağlantı doğrudan dosya indirmiyor; web sayfası açıyor. games.json içine doğrudan dosya bağlantısı ekle.");
      }
      if (!response.body) throw new Error("İndirme sunucusu boş yanıt döndürdü.");

      const contentRange = response.headers.get("content-range") || "";
      const rangeMatch = contentRange.match(/\/(\d+)$/);
      const length = Number(response.headers.get("content-length") || 0);

      if (offset > 0 && response.status === 206) {
        const startMatch = contentRange.match(/^bytes\s+(\d+)-/i);
        if (startMatch && Number(startMatch[1]) !== offset) {
          await response.body.cancel().catch(() => {});
          throw new Error("Sunucu devam ettirilen indirme için geçersiz byte aralığı döndürdü.");
        }
        task.totalBytes = rangeMatch ? Number(rangeMatch[1]) : offset + length;
      } else {
        offset = 0;
        task.bytesReceived = 0;
        task.totalBytes = length || (rangeMatch ? Number(rangeMatch[1]) : 0);
      }

      const meter = new Transform({
        transform(chunk, encoding, callback) {
          task.bytesReceived += chunk.length;
          emitDownload(task);
          callback(null, chunk);
        }
      });

      await pipeline(
        Readable.fromWeb(response.body),
        meter,
        createWriteStream(task.tempPath, { flags: offset > 0 && response.status === 206 ? "a" : "w" }),
        { signal: controller.signal }
      );
    }

    if (task.state === "paused" || task.state === "cancelled") return;

    const finalStat = await fs.stat(task.tempPath);
    if (task.totalBytes && finalStat.size < task.totalBytes) {
      throw new Error("İndirme beklenenden erken bitti. Devam ettirmeyi deneyebilirsin.");
    }

    await fs.rename(task.tempPath, task.destination);
    task.bytesReceived = finalStat.size;
    task.totalBytes = task.totalBytes || finalStat.size;
    task.state = "completed";
    task.completedAt = new Date().toISOString();
    emitDownload(task);
  } catch (error) {
    if (task.state === "paused" || task.state === "cancelled" || error.name === "AbortError") {
      if (task.state !== "cancelled") task.state = "paused";
      emitDownload(task);
      return;
    }
    task.state = "error";
    task.error = error.message || "İndirme sırasında bilinmeyen hata oluştu.";
    emitDownload(task);
  } finally {
    task.controller = null;
  }
}

function pumpDownloadQueue() {
  if (activeDownloads >= MAX_PARALLEL_DOWNLOADS) return;
  const next = [...downloadJobs.values()].find(task => task.state === "queued" && !task.running);
  if (!next) return;
  next.running = true;
  activeDownloads++;
  runDownload(next).finally(() => {
    next.running = false;
    activeDownloads--;
    if (next.state === "cancelled") downloadJobs.delete(next.id);
    pumpDownloadQueue();
  });
  if (activeDownloads < MAX_PARALLEL_DOWNLOADS) pumpDownloadQueue();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1460,
    height: 940,
    minWidth: 980,
    minHeight: 680,
    backgroundColor: "#090b12",
    title: "GameZone Launcher",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.loadFile("index.html");
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = validateHttpsUrl(url);
      shell.openExternal(parsed.toString()).catch(error => {
        send("app-notice", { type: "error", message: error.message });
      });
    } catch (error) {
      send("app-notice", { type: "error", message: error.message });
    }
    return { action: "deny" };
  });
  win.on("closed", () => { win = null; });
}

app.whenReady().then(async () => {
  app.setAppUserModelId("com.gamezone.launcher");
  await loadSettings();
  await loadAuthSession();
  await loadInstalledGames();
  createWindow();

  autoUpdater.autoDownload = false;
  autoUpdater.on("checking-for-update", () => send("update-status", { state: "checking" }));
  autoUpdater.on("update-available", info => send("update-status", { state: "available", version: info.version }));
  autoUpdater.on("update-not-available", () => send("update-status", { state: "current" }));
  autoUpdater.on("download-progress", progress => send("update-status", { state: "downloading", percent: Math.round(progress.percent) }));
  autoUpdater.on("update-downloaded", info => send("update-status", { state: "downloaded", version: info.version }));
  autoUpdater.on("error", error => send("update-status", { state: "error", message: error.message }));

  if (app.isPackaged) {
    autoUpdater.checkForUpdates().catch(error => send("update-status", { state: "error", message: error.message }));
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  for (const task of downloadJobs.values()) {
    if (task.state === "downloading") {
      task.state = "paused";
      task.controller?.abort();
    }
  }
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("get-games", async () => {
  const raw = JSON.parse(await fs.readFile(path.join(app.getAppPath(), "games.json"), "utf8"));
  const games = Array.isArray(raw) ? raw : raw?.games;
  if (!Array.isArray(games)) throw new Error("games.json içinde oyun listesi bulunamadı.");
  return games;
});

ipcMain.handle("open-external", async (_event, value) => {
  await shell.openExternal(validateHttpsUrl(value).toString());
  return true;
});

ipcMain.handle("get-download-folder", () => settings.downloadFolder);

ipcMain.handle("choose-download-folder", async () => {
  const result = await dialog.showOpenDialog(win, {
    defaultPath: settings.downloadFolder,
    properties: ["openDirectory", "createDirectory"]
  });
  if (result.canceled || !result.filePaths[0]) return settings.downloadFolder;
  settings.downloadFolder = result.filePaths[0];
  await ensureFolder(settings.downloadFolder);
  await saveSettings();
  return settings.downloadFolder;
});

ipcMain.handle("open-download-folder", async () => {
  await ensureFolder(settings.downloadFolder);
  const error = await shell.openPath(settings.downloadFolder);
  if (error) throw new Error(error);
  return true;
});

ipcMain.handle("start-download", async (_event, input) => {
  const url = validateHttpsUrl(input?.downloadUrl).toString();
  const gameId = safeGameId(input?.gameId);
  const title = String(input?.title || "Oyun").slice(0, 120);
  let guessedName = input?.fileName;
  if (!guessedName) {
    try { guessedName = decodeURIComponent(path.posix.basename(new URL(url).pathname)); } catch {}
  }
  const fileName = safeFileName(guessedName || title + ".zip");
  await ensureFolder(settings.downloadFolder);
  const destination = await chooseUniquePath(settings.downloadFolder, fileName);
  const task = {
    id: randomUUID(),
    gameId,
    title,
    version: String(input?.version || "1.0.0").slice(0, 40),
    installType: ["zip", "installer", "portable"].includes(input?.installType) ? input.installType : "zip",
    url,
    fileName: path.basename(destination),
    destination,
    tempPath: destination + ".part",
    bytesReceived: 0,
    totalBytes: 0,
    state: "queued",
    error: ""
  };
  downloadJobs.set(task.id, task);
  emitDownload(task);
  pumpDownloadQueue();
  return { id: task.id, state: task.state, fileName: task.fileName };
});

ipcMain.handle("get-downloads", () => [...downloadJobs.values()].map(task => ({
  id: task.id,
  gameId: task.gameId,
  title: task.title,
  fileName: task.fileName,
  state: task.state,
  bytesReceived: task.bytesReceived || 0,
  totalBytes: task.totalBytes || 0,
  percent: task.totalBytes ? Math.min(100, Math.floor((task.bytesReceived / task.totalBytes) * 100)) : 0,
  error: task.error || ""
})));

ipcMain.handle("pause-download", (_event, id) => {
  const task = downloadJobs.get(String(id));
  if (!task || !["queued", "downloading"].includes(task.state)) return false;
  task.state = "paused";
  task.controller?.abort();
  emitDownload(task);
  return true;
});

ipcMain.handle("resume-download", (_event, id) => {
  const task = downloadJobs.get(String(id));
  if (!task || !["paused", "error"].includes(task.state)) return false;
  task.state = "queued";
  task.error = "";
  emitDownload(task);
  pumpDownloadQueue();
  return true;
});

ipcMain.handle("cancel-download", async (_event, id) => {
  const task = downloadJobs.get(String(id));
  if (!task) return false;
  task.state = "cancelled";
  task.controller?.abort();
  await fs.rm(task.tempPath, { force: true }).catch(() => {});
  emitDownload(task);
  if (task.state !== "downloading") downloadJobs.delete(task.id);
  return true;
});

ipcMain.handle("clear-finished-downloads", () => {
  for (const [id, task] of downloadJobs) {
    if (["completed", "cancelled"].includes(task.state)) downloadJobs.delete(id);
  }
  return true;
});

function quotePowerShell(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

async function extractZip(zipPath, targetPath) {
  if (process.platform !== "win32") throw new Error("ZIP kurulumu bu sürümde Windows üzerinde desteklenir.");
  await ensureFolder(targetPath);
  const command = "$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath " +
    quotePowerShell(zipPath) + " -DestinationPath " + quotePowerShell(targetPath) + " -Force";
  await new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", command
    ], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", chunk => { stderr += chunk.toString(); });
    child.once("error", reject);
    child.once("close", code => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || "ZIP dosyası açılamadı."));
    });
  });
}

function isInsideDirectory(directory, candidate) {
  const relative = path.relative(path.resolve(directory), path.resolve(candidate));
  return relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative));
}

ipcMain.handle("install-download", async (_event, id) => {
  const task = downloadJobs.get(String(id));
  if (!task || task.state !== "completed") throw new Error("Önce indirme işlemini tamamlamalısın.");

  const extension = path.extname(task.fileName).toLowerCase();
  if (extension === ".exe" && task.installType === "portable") {
    const record = {
      id: task.gameId,
      title: task.title,
      version: task.version || "1.0.0",
      installDir: path.dirname(task.destination),
      launchPath: path.basename(task.destination),
      installedAt: new Date().toISOString()
    };
    installedGames.set(task.gameId, record);
    await saveInstalledGames();
    send("installed-games-update", [...installedGames.values()]);
    return { state: "installed", message: "Taşınabilir oyun kütüphaneye eklendi." };
  }
  if (extension === ".exe") {
    const child = spawn(task.destination, [], { detached: true, stdio: "ignore", windowsHide: false });
    child.unref();
    return { state: "installer-opened", message: "Kurulum dosyası açıldı. Kurulum tamamlanınca oyunu kurulu oyunlara ekle." };
  }
  if (extension !== ".zip") throw new Error("Otomatik çıkarma yalnızca ZIP arşivlerini destekliyor.");

  const gameDirName = safeFileName(task.gameId);
  const versionDir = safeFileName(task.version || "current");
  const target = path.join(settings.downloadFolder, "Games", gameDirName, versionDir);
  await extractZip(task.destination, target);
  const record = {
    id: task.gameId,
    title: task.title,
    version: task.version || "1.0.0",
    installDir: target,
    launchPath: "",
    installedAt: new Date().toISOString()
  };
  installedGames.set(task.gameId, record);
  await saveInstalledGames();
  send("installed-games-update", [...installedGames.values()]);
  return { state: "installed", installDir: target, message: "Oyun arşivi çıkarıldı. Oyunu başlatmak için çalıştırılabilir dosyayı seç." };
});

ipcMain.handle("select-game-executable", async (_event, gameId) => {
  const record = installedGames.get(String(gameId));
  if (!record) throw new Error("Önce oyunu ZIP arşivinden kurmalısın.");
  const result = await dialog.showOpenDialog(win, {
    defaultPath: record.installDir,
    properties: ["openFile"],
    filters: [{ name: "Windows uygulaması", extensions: ["exe"] }]
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const selected = path.resolve(result.filePaths[0]);
  if (!isInsideDirectory(record.installDir, selected)) {
    throw new Error("Seçilen EXE dosyası oyunun kurulum klasörünün içinde olmalı.");
  }
  record.launchPath = path.relative(record.installDir, selected);
  await saveInstalledGames();
  send("installed-games-update", [...installedGames.values()]);
  return record;
});

ipcMain.handle("launch-game", async (_event, gameId) => {
  const record = installedGames.get(String(gameId));
  if (!record) throw new Error("Bu oyun GameZone kütüphanesine kurulmamış.");
  if (!record.launchPath) {
    throw new Error("Önce oyunun klasöründen çalıştırılabilir EXE dosyasını seç.");
  }
  const executable = path.resolve(record.installDir, record.launchPath);
  if (!isInsideDirectory(record.installDir, executable)) throw new Error("Kayıtlı oyun yolu güvenli değil.");
  await fs.access(executable);
  const child = spawn(executable, [], { cwd: record.installDir, detached: true, stdio: "ignore" });
  child.unref();
  return true;
});


ipcMain.handle("register-installed-game", async (_event, input) => {
  const id = String(input?.gameId || "");
  const title = String(input?.title || "Oyun").slice(0, 120);
  const folderResult = await dialog.showOpenDialog(win, {
    properties: ["openDirectory", "createDirectory"]
  });
  if (folderResult.canceled || !folderResult.filePaths[0]) return null;

  const installDir = path.resolve(folderResult.filePaths[0]);
  const exeResult = await dialog.showOpenDialog(win, {
    defaultPath: installDir,
    properties: ["openFile"],
    filters: [{ name: "Windows uygulaması", extensions: ["exe"] }]
  });
  if (exeResult.canceled || !exeResult.filePaths[0]) return null;

  const executable = path.resolve(exeResult.filePaths[0]);
  if (!isInsideDirectory(installDir, executable)) {
    throw new Error("Seçilen EXE dosyası seçtiğin oyun klasörünün içinde olmalı.");
  }

  const record = {
    id,
    title,
    version: String(input?.version || "1.0.0"),
    installDir,
    launchPath: path.relative(installDir, executable),
    installedAt: new Date().toISOString()
  };
  installedGames.set(id, record);
  await saveInstalledGames();
  send("installed-games-update", [...installedGames.values()]);
  return record;
});

ipcMain.handle("get-installed-games", () => [...installedGames.values()]);

ipcMain.handle("get-cloud-config", () => ({
  url: settings.cloud.url,
  publishableKey: settings.cloud.publishableKey,
  configured: Boolean(settings.cloud.url && settings.cloud.publishableKey)
}));

ipcMain.handle("save-cloud-config", async (_event, input) => {
  const url = validateHttpsUrl(input?.url);
  const key = String(input?.publishableKey || "").trim();
  if (!key || key.startsWith("sb_secret_") || key.toLowerCase().includes("service_role")) {
    throw new Error("Sadece publishable veya legacy anon anahtarı gir. Secret/service_role anahtarını kullanma.");
  }
  const allowedKey = key.startsWith("sb_publishable_") || (() => {
    const parts = key.split(".");
    if (parts.length !== 3) return false;
    try { return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")).role === "anon"; }
    catch { return false; }
  })();
  if (!allowedKey) throw new Error("Anahtar sb_publishable_ biçiminde veya legacy anon JWT olmalı.");

  settings.cloud = { url: url.origin, publishableKey: key };
  authSession = null;
  await saveSettings();
  await saveAuthSession();
  return { configured: true, url: settings.cloud.url };
});

ipcMain.handle("auth-state", () => getAuthState());

ipcMain.handle("auth-signup", async (_event, input) => {
  const email = String(input?.email || "").trim().toLowerCase();
  const password = String(input?.password || "");
  const displayName = String(input?.displayName || "").trim().slice(0, 60);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Geçerli bir e-posta adresi gir.");
  if (password.length < 8) throw new Error("Şifre en az 8 karakter olmalı.");

  const result = await cloudRequest("auth/v1/signup", {
    method: "POST",
    useAnonAuthorization: false,
    body: { email, password, data: { display_name: displayName } }
  });
  if (result?.access_token && result?.refresh_token) {
    authSession = {
      access_token: result.access_token,
      refresh_token: result.refresh_token,
      expires_at: Date.now() + Number(result.expires_in || 3600) * 1000,
      user: result.user || null
    };
    await saveAuthSession();
  }
  return {
    needsEmailConfirmation: !result?.access_token,
    message: result?.access_token ? "Hesabın oluşturuldu." : "E-posta doğrulama bağlantısı gönderildi. Gelen kutunu kontrol et."
  };
});

ipcMain.handle("auth-signin", async (_event, input) => {
  const email = String(input?.email || "").trim().toLowerCase();
  const password = String(input?.password || "");
  if (!email || !password) throw new Error("E-posta ve şifre gerekli.");

  const result = await cloudRequest("auth/v1/token?grant_type=password", {
    method: "POST",
    useAnonAuthorization: false,
    body: { email, password }
  });
  if (!result?.access_token || !result?.refresh_token) throw new Error("Giriş yanıtı geçersiz.");
  authSession = {
    access_token: result.access_token,
    refresh_token: result.refresh_token,
    expires_at: Date.now() + Number(result.expires_in || 3600) * 1000,
    user: result.user || null
  };
  await saveAuthSession();
  return getAuthState();
});

ipcMain.handle("auth-signout", async () => {
  try {
    const session = await getValidSession();
    if (session) {
      await cloudRequest("auth/v1/logout", {
        method: "POST",
        token: session.access_token,
        useAnonAuthorization: false
      });
    }
  } finally {
    authSession = null;
    await saveAuthSession();
  }
  return true;
});

ipcMain.handle("get-cloud-games", async () => {
  const state = await getAuthState();
  const filter = state.role === "admin" ? "" : "&is_published=eq.true";
  return cloudRequest("rest/v1/games?select=*&order=created_at.desc" + filter, {
    token: authSession?.access_token
  });
});

ipcMain.handle("save-cloud-game", async (_event, input) => {
  const token = await requireAdmin();
  const id = safeGameId(input?.id || input?.title);
  const record = {
    id,
    title: String(input?.title || "").trim().slice(0, 120),
    category: String(input?.category || "Diğer").trim().slice(0, 50),
    description: String(input?.description || "").trim().slice(0, 2000),
    version: String(input?.version || "1.0.0").trim().slice(0, 40),
    cover_url: input?.cover ? validateHttpsUrl(input.cover).toString() : null,
    download_url: input?.downloadUrl ? validateHttpsUrl(input.downloadUrl).toString() : null,
    file_name: String(input?.fileName || "").trim().slice(0, 150) || null,
    file_size: String(input?.size || "").trim().slice(0, 40) || null,
    install_type: ["zip", "installer", "portable"].includes(input?.installType) ? input.installType : "zip",
    launch_path: String(input?.launchPath || "").trim().slice(0, 260) || null,
    is_published: Boolean(input?.isPublished)
  };
  if (!record.title) throw new Error("Oyun adı gerekli.");
  const result = await cloudRequest("rest/v1/games?on_conflict=id", {
    method: "POST",
    token,
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    body: record
  });
  return Array.isArray(result) ? result[0] : result;
});

ipcMain.handle("delete-cloud-game", async (_event, id) => {
  const token = await requireAdmin();
  await cloudRequest("rest/v1/games?id=eq." + encodeURIComponent(String(id)), {
    method: "DELETE",
    token,
    headers: { Prefer: "return=minimal" }
  });
  return true;
});

ipcMain.handle("check-updates", async () => {
  if (!app.isPackaged) return { state: "dev" };
  await autoUpdater.checkForUpdates();
  return { state: "checking" };
});
ipcMain.handle("download-update", async () => {
  await autoUpdater.downloadUpdate();
  return { state: "downloading" };
});
ipcMain.handle("install-update", () => autoUpdater.quitAndInstall());
