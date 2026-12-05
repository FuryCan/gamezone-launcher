'use strict';

const { app, BrowserWindow, ipcMain, shell, dialog, safeStorage, session, Tray, Menu, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);
const { autoUpdater } = require('electron-updater');
const extractZip = require('extract-zip');
const DownloadManager = require('./download-manager.cjs');
const LocalStore = require('./local-store.cjs');
const CloudStore = require('./cloud-store.cjs');

let win;
let tray = null;
let isQuitting = false;
let downloadManager;
let localStore;
let cloudStore;
let installedGamesPath;
let downloadFolderSettingsPath;
let settingsPath;
let playtimePath;
let settings = { maxConcurrentDownloads: 3, backgroundLowPower: true, minimizeToTray: false };
let playtimeData = { games: {} };
const playtimeChildren = new Map();
let playtimeTimer = null;

async function readJson(filePath, fallback) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

async function writeJson(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporary = filePath + '.tmp';
  await fs.writeFile(temporary, JSON.stringify(value, null, 2), 'utf8');
  await fs.rename(temporary, filePath);
}

async function openSafeExternal(value) {
  let url;
  try {
    url = new URL(String(value || ''));
  } catch {
    throw new Error('Geçersiz bağlantı.');
  }
  if (url.protocol !== 'https:' || !url.hostname) {
    throw new Error('Yalnızca HTTPS bağlantıları açılabilir.');
  }
  await shell.openExternal(url.toString());
}

function sendToWindow(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function showMainWindow() {
  if (!win || win.isDestroyed()) {
    createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
}

function syncTray() {
  if (!settings.minimizeToTray) {
    if (tray) tray.destroy();
    tray = null;
    return;
  }
  if (tray) return;

  const iconPath = path.join(__dirname, 'assets', 'gamezone.ico');
  const icon = nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) throw new Error('Sistem tepsisi simgesi yüklenemedi.');

  tray = new Tray(icon);
  tray.setToolTip('GameZone Launcher');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'GameZone Launcher\'ı aç', click: showMainWindow },
    { type: 'separator' },
    {
      label: 'Çıkış',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]));
  tray.on('double-click', showMainWindow);
  tray.on('click', showMainWindow);
}

async function focusGameWindow(pid) {
  const targetPid = Number(pid);
  if (process.platform !== 'win32' || !Number.isSafeInteger(targetPid) || targetPid <= 0) return false;

  // AppActivate waits for the GUI window; the numeric PID is the only interpolated value.
  const script = [
    '$targetPid = ' + targetPid,
    '$shell = New-Object -ComObject WScript.Shell',
    'for ($attempt = 0; $attempt -lt 20; $attempt++) {',
    '  if ($shell.AppActivate($targetPid)) { exit 0 }',
    '  Start-Sleep -Milliseconds 250',
    '}',
    'exit 1'
  ].join('\n');

  try {
    await execFileAsync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script
    ], { windowsHide: true, timeout: 7000, maxBuffer: 1024 * 1024 });
    return true;
  } catch {
    return false;
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1020,
    minHeight: 700,
    backgroundColor: '#090b12',
    title: 'GameZone Launcher',
    icon: path.join(__dirname, 'assets', 'gamezone.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: !app.isPackaged
    }
  });

  win.loadFile('index.html');
  win.webContents.setBackgroundThrottling(false);
  const refreshBackgroundPolicy = () => updateBackgroundThrottle();
  win.on('blur', refreshBackgroundPolicy);
  win.on('focus', refreshBackgroundPolicy);
  win.on('minimize', () => {
    refreshBackgroundPolicy();
    if (settings.minimizeToTray && win && !win.isDestroyed()) win.hide();
  });
  win.on('restore', refreshBackgroundPolicy);
  win.on('close', event => {
    if (settings.minimizeToTray && !isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  updateBackgroundThrottle();
  win.webContents.setWindowOpenHandler(({ url }) => {
    openSafeExternal(url).catch(error => sendToWindow('app:notice', {
      type: 'error',
      message: error.message
    }));
    return { action: 'deny' };
  });
  win.on('closed', () => { win = null; });
}

async function chooseExecutable(gameId, defaultPath) {
  const result = await dialog.showOpenDialog(win, {
    title: 'Oyunun çalıştırılabilir dosyasını seç',
    defaultPath,
    properties: ['openFile'],
    filters: [{ name: 'Windows uygulaması', extensions: ['exe'] }]
  });
  if (result.canceled || !result.filePaths[0]) return null;

  const selected = path.resolve(result.filePaths[0]);
  if (path.extname(selected).toLowerCase() !== '.exe') {
    throw new Error('Yalnızca .exe dosyası seçilebilir.');
  }
  const stat = await fs.stat(selected);
  if (!stat.isFile()) throw new Error('Seçilen dosya geçerli değil.');

  const installed = await readJson(installedGamesPath, {});
  const previous = installed[String(gameId)];
  installed[String(gameId)] = {
    executable: selected,
    directory: defaultPath ? path.resolve(defaultPath) : (typeof previous === 'object' ? previous.directory || null : null),
    markerId: typeof previous === 'object' ? previous.markerId || null : null,
    installedAt: typeof previous === 'object' ? previous.installedAt || new Date().toISOString() : new Date().toISOString()
  };
  await writeJson(installedGamesPath, installed);
  return selected;
}

async function installDownload(downloadId) {
  const job = await downloadManager.completedFile(downloadId);
  const extension = path.extname(job.filePath).toLowerCase();

  if (job.packageType === 'installer' || extension === '.exe' || extension === '.msi') {
    const confirmation = await dialog.showMessageBox(win, {
      type: 'warning',
      title: 'Harici yükleyici çalıştırılacak',
      message: 'İndirilen kurulum dosyasını çalıştırmak istiyor musun?',
      detail: 'Yalnızca kaynağına güvendiğin dosyaları çalıştır. GameZone bu yükleyicinin içeriğini doğrulayamaz.',
      buttons: ['Çalıştır', 'İptal'],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    });
    if (confirmation.response !== 0) return { type: 'cancelled' };
    const openError = await shell.openPath(job.filePath);
    if (openError) throw new Error(openError);
    return { type: 'installer-opened', filePath: job.filePath };
  }

  if (extension !== '.zip') {
    await shell.showItemInFolder(job.filePath);
    return {
      type: 'manual',
      filePath: job.filePath,
      message: 'Bu arşiv türü otomatik çıkarılamıyor; dosya klasörde açıldı.'
    };
  }

  const folderResult = await dialog.showOpenDialog(win, {
    title: 'Oyunun kurulacağı klasörü seç',
    defaultPath: path.join(job.directory, path.parse(job.fileName).name),
    properties: ['openDirectory', 'createDirectory']
  });
  if (folderResult.canceled || !folderResult.filePaths[0]) return { type: 'cancelled' };

  const parentDirectory = path.resolve(folderResult.filePaths[0]);
  const folderStem = path.parse(job.fileName).name.replace(/[<>:"/\\|?*]/g, ' ').trim() || 'Game';
  const destination = path.join(parentDirectory, folderStem + ' (GameZone)');
  if (!destination.startsWith(parentDirectory + path.sep)) throw new Error('Geçersiz oyun kurulum klasörü.');
  await fs.mkdir(destination, { recursive: false });
  const markerId = require('node:crypto').randomUUID();
  await writeJson(path.join(destination, '.gamezone-install.json'), {
    markerId, gameId: job.gameId, fileName: job.fileName, installedAt: new Date().toISOString()
  });
  try {
    await extractZip(job.filePath, { dir: destination });
  } catch (error) {
    await fs.rm(destination, { recursive: true, force: true }).catch(() => {});
    throw error;
  }

  let executable = null;
  if (job.gameId) {
    const installed = await readJson(installedGamesPath, {});
    installed[String(job.gameId)] = {
      executable: null, directory: destination, markerId, installedAt: new Date().toISOString()
    };
    await writeJson(installedGamesPath, installed);
    executable = await chooseExecutable(job.gameId, destination);
  }
  return {
    type: 'extracted',
    directory: destination,
    executable,
    message: executable
      ? 'Oyun çıkarıldı ve başlatma dosyası kaydedildi.'
      : 'Oyun çıkarıldı. Oyunu başlatmak için .exe dosyasını seçebilirsin.'
  };
}

async function uninstallGame(gameId) {
  const installed = await readJson(installedGamesPath, {});
  const entry = installed[String(gameId)];
  if (!entry) throw new Error('Bu oyun kurulu görünmüyor.');
  const record = typeof entry === 'string' ? { executable: entry } : entry;
  const directory = record.directory ? path.resolve(record.directory) : null;
  let detail = 'Eski kurulumlarda dosyalar korunacak; yalnızca GameZone başlatma kaydı kaldırılacak.';

  if (directory && record.markerId) {
    const marker = await readJson(path.join(directory, '.gamezone-install.json'), null);
    if (!marker || marker.markerId !== record.markerId || String(marker.gameId) !== String(gameId)) {
      throw new Error('Kurulum klasörü doğrulanamadı; dosyaların silinmesini önlemek için kaldırma engellendi.');
    }
    const protectedPaths = [app.getPath('home'), app.getPath('downloads'), app.getPath('userData'), app.getAppPath()]
      .filter(Boolean).map(value => path.resolve(value));
    const isWithin = (parent, child) => {
      const relative = path.relative(parent, child);
      return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
    };
    if (directory === path.parse(directory).root ||
        protectedPaths.some(value => directory === value || isWithin(directory, value))) {
      throw new Error('Güvenlik nedeniyle bu kurulum klasörü otomatik silinemez.');
    }
    const info = await fs.lstat(directory).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
    if (info?.isSymbolicLink() || (info && !info.isDirectory())) throw new Error('Kurulum klasörü güvenli değil.');
    detail = 'GameZone tarafından oluşturulan kurulum klasörü ve içindeki dosyalar kalıcı olarak silinecek:\n' + directory;
  }

  const confirmation = await dialog.showMessageBox(win, {
    type: 'warning', title: 'Oyunu kaldır',
    message: 'Bu oyunu kurulu oyunlarından kaldırmak istiyor musun?',
    detail, buttons: ['Oyunu kaldır', 'İptal'], defaultId: 1, cancelId: 1, noLink: true
  });
  if (confirmation.response !== 0) return false;
  if (directory && record.markerId) await fs.rm(directory, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
  delete installed[String(gameId)];
  await writeJson(installedGamesPath, installed);
  return true;
}

function updateBackgroundThrottle() {
  if (!win || win.isDestroyed() || !win.webContents) return;
  const isBackground = win.isMinimized() || !win.isFocused();
  win.webContents.setBackgroundThrottling(Boolean(settings.backgroundLowPower && isBackground));
}

async function saveSettings(input) {
  const maxConcurrentDownloads = Number(input?.maxConcurrentDownloads);
  if (!Number.isInteger(maxConcurrentDownloads) || maxConcurrentDownloads < 1 || maxConcurrentDownloads > 6) {
    throw new Error('Eşzamanlı indirme sayısı 1 ile 6 arasında olmalı.');
  }
  const previousSettings = settings;
  settings = {
    maxConcurrentDownloads,
    backgroundLowPower: input?.backgroundLowPower !== false,
    minimizeToTray: Boolean(input?.minimizeToTray)
  };
  try {
    syncTray();
    if (downloadManager) downloadManager.setMaxConcurrentDownloads(settings.maxConcurrentDownloads);
    await writeJson(settingsPath, settings);
    updateBackgroundThrottle();
    return { ...settings };
  } catch (error) {
    settings = previousSettings;
    try { syncTray(); } catch (trayError) {
      console.error('GameZone tray state restore failed:', trayError);
    }
    throw error;
  }
}

function playtimeSnapshot() {
  const now = Date.now();
  const result = {};
  for (const [gameId, record] of Object.entries(playtimeData.games || {})) {
    const activeMs = record.active
      ? Math.max(0, now - Number(record.active.lastSeenAt || now))
      : 0;
    result[gameId] = {
      totalMs: Math.max(0, Number(record.totalMs) || 0) + activeMs,
      active: Boolean(record.active)
    };
  }
  return result;
}

async function persistPlaytime() {
  await writeJson(playtimePath, playtimeData);
  sendToWindow('playtime:changed', playtimeSnapshot());
}

async function isTrackedProcessRunning(pid, executable) {
  const numericPid = Number(pid);
  if (!Number.isSafeInteger(numericPid) || numericPid <= 0) return false;
  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync('tasklist.exe', [
        '/FI', 'PID eq ' + numericPid, '/FO', 'CSV', '/NH'
      ], { windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024 });
      const expected = path.basename(String(executable || '')).toLowerCase();
      return String(stdout || '').split(/\r?\n/).some(line => {
        const match = /^"([^"]+)","(\d+)"/.exec(line.trim());
        return Boolean(match && Number(match[2]) === numericPid &&
          (!expected || match[1].toLowerCase() === expected));
      });
    } catch {
      return false;
    }
  }
  try {
    process.kill(numericPid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

async function restorePlaytimeSessions() {
  playtimeData = await readJson(playtimePath, { games: {} });
  if (!playtimeData || typeof playtimeData !== 'object' || !playtimeData.games || typeof playtimeData.games !== 'object') {
    playtimeData = { games: {} };
  }
  let changed = false;
  for (const record of Object.values(playtimeData.games)) {
    if (!record || typeof record !== 'object') continue;
    record.totalMs = Math.max(0, Number(record.totalMs) || 0);
    if (!record.active) continue;
    const alive = await isTrackedProcessRunning(record.active.pid, record.active.executable);
    if (alive) {
      const now = Date.now();
      record.totalMs += Math.max(0, now - Number(record.active.lastSeenAt || now));
      record.active.lastSeenAt = now;
    } else {
      record.active = null;
    }
    changed = true;
  }
  if (changed) await persistPlaytime();
  playtimeTimer = setInterval(() => {
    checkpointPlaytime().catch(error => console.error('Playtime checkpoint failed:', error));
  }, 10000);
  playtimeTimer.unref?.();
}

async function checkpointPlaytime() {
  const now = Date.now();
  let changed = false;
  for (const [gameId, record] of Object.entries(playtimeData.games || {})) {
    const active = record?.active;
    if (!active) continue;
    const child = playtimeChildren.get(gameId);
    const alive = child
      ? child.exitCode === null && child.signalCode === null
      : await isTrackedProcessRunning(active.pid, active.executable);
    const delta = Math.max(0, now - Number(active.lastSeenAt || now));
    record.totalMs = Math.max(0, Number(record.totalMs) || 0) + delta;
    if (alive) active.lastSeenAt = now;
    else {
      record.active = null;
      playtimeChildren.delete(gameId);
    }
    changed = changed || delta > 0 || !alive;
  }
  if (changed) await persistPlaytime();
}

async function startPlaytimeSession(gameId, executable, child) {
  if (!gameId || !child?.pid) return;
  const record = playtimeData.games[gameId] || { totalMs: 0, active: null };
  const now = Date.now();
  record.active = { pid: child.pid, executable, startedAt: now, lastSeenAt: now };
  playtimeData.games[gameId] = record;
  playtimeChildren.set(gameId, child);
  child.once('exit', () => {
    finalizePlaytimeSession(gameId, child.pid).catch(error => console.error('Playtime finalization failed:', error));
  });
  await persistPlaytime();
}

async function finalizePlaytimeSession(gameId, pid) {
  const record = playtimeData.games[gameId];
  if (!record?.active || Number(record.active.pid) !== Number(pid)) return;
  const now = Date.now();
  record.totalMs = Math.max(0, Number(record.totalMs) || 0) +
    Math.max(0, now - Number(record.active.lastSeenAt || now));
  record.active = null;
  playtimeChildren.delete(gameId);
  await persistPlaytime();
}

async function launchGame(gameId) {
  const installed = await readJson(installedGamesPath, {});
  const entry = installed[String(gameId)];
  const executable = typeof entry === 'string' ? entry : entry?.executable;
  if (!executable) throw new Error('Bu oyun için başlatma dosyası seçilmemiş.');

  const resolved = path.resolve(executable);
  if (path.extname(resolved).toLowerCase() !== '.exe') {
    throw new Error('Kayıtlı başlatma yolu geçerli bir .exe dosyası değil.');
  }
  const stat = await fs.stat(resolved);
  if (!stat.isFile()) throw new Error('Oyun dosyası bulunamadı. Kurulum klasörünü kontrol et.');

  const child = spawn(resolved, [], {
    cwd: path.dirname(resolved),
    detached: false,
    stdio: 'ignore',
    windowsHide: false
  });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('spawn', resolve);
  });
  await startPlaytimeSession(String(gameId), resolved, child);
  child.unref();

  if (process.platform === 'win32') {
    focusGameWindow(child.pid).then(focused => {
      if (!focused && win && !win.isDestroyed() && win.isFocused()) {
        // If the executable delegates to another game process, get the launcher out of its way.
        win.minimize();
      }
    }).catch(error => console.warn('Game window focus failed:', error.message));
  }
  return true;
}

function registerTrustedHandler(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!win || win.isDestroyed() || event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame) {
      throw new Error('Güvenilmeyen renderer IPC isteği engellendi.');
    }
    let senderUrl;
    try { senderUrl = new URL(event.senderFrame.url); } catch {
      throw new Error('IPC kaynağı doğrulanamadı.');
    }
    if (senderUrl.protocol !== 'file:' || !senderUrl.pathname.toLowerCase().endsWith('/index.html')) {
      throw new Error('IPC yalnızca GameZone ana arayüzünden çağrılabilir.');
    }
    return handler(event, ...args);
  });
}

function registerIpc() {
  registerTrustedHandler('app:get-state', async () => {
    const cloud = await cloudStore.appState();
    return {
      version: app.getVersion(),
      local: {
        profile: cloud.authenticated ? cloud.profile : { ...localStore.profile, kind: 'guest' },
        founder: {
          configured: Boolean(cloud.founderUsername),
          authenticated: Boolean(cloud.isAdmin),
          username: cloud.founderUsername
        }
      },
      cloud: {
        connected: cloud.connected,
        authenticated: cloud.authenticated,
        isAdmin: cloud.isAdmin
      },
      downloadFolder: downloadManager.defaultDirectory
    };
  });

  registerTrustedHandler('app:open-external', async (_event, url) => {
    await openSafeExternal(url);
    return true;
  });
  registerTrustedHandler('settings:get', async () => ({ ...settings }));
  registerTrustedHandler('settings:save', async (_event, input) => saveSettings(input));
  registerTrustedHandler('playtime:get', async () => playtimeSnapshot());

  registerTrustedHandler('update:check', async () => {
    if (!app.isPackaged) return { state: 'dev' };
    await autoUpdater.checkForUpdates();
    return true;
  });
  registerTrustedHandler('update:download', async () => {
    if (!app.isPackaged) throw new Error('Geliştirici modunda launcher güncellemesi kullanılamaz.');
    return autoUpdater.downloadUpdate();
  });
  registerTrustedHandler('update:install', async () => {
    if (!app.isPackaged) throw new Error('Geliştirici modunda launcher güncellemesi kullanılamaz.');
    autoUpdater.quitAndInstall();
    return true;
  });

  registerTrustedHandler('catalog:get-games', async () => {
    try {
      return { games: await cloudStore.listGames(), source: 'cloud' };
    } catch (error) {
      return { games: await localStore.listGames(), source: 'local', cloudError: error.message };
    }
  });

  registerTrustedHandler('profile:get', async () => {
    const identity = await cloudStore.getIdentity();
    return identity.authenticated ? identity.profile : { ...localStore.profile, kind: 'guest' };
  });
  registerTrustedHandler('profile:update', async (_event, input) => {
    const identity = await cloudStore.getIdentity();
    return identity.authenticated
      ? cloudStore.updateProfile(input)
      : localStore.updateProfile({ ...input, kind: 'guest' });
  });
  registerTrustedHandler('favorites:get', async () => {
    const identity = await cloudStore.getIdentity();
    return identity.authenticated ? cloudStore.getFavorites() : localStore.getFavorites();
  });
  registerTrustedHandler('favorites:save', async (_event, ids) => {
    const identity = await cloudStore.getIdentity();
    return identity.authenticated ? cloudStore.saveFavorites(ids) : localStore.saveFavorites(ids);
  });

  registerTrustedHandler('member:register', async (_event, input) => cloudStore.registerMember(input));
  registerTrustedHandler('member:login', async (_event, input) => cloudStore.signIn(
    String(input?.email || '').trim().toLowerCase(), String(input?.password || '')
  ));
  registerTrustedHandler('member:logout', async () => cloudStore.signOut());

  registerTrustedHandler('founder:state', async () => {
    const cloud = await cloudStore.appState();
    return {
      configured: Boolean(cloud.founderUsername),
      authenticated: Boolean(cloud.isAdmin),
      username: cloud.founderUsername
    };
  });
  registerTrustedHandler('founder:login', async (_event, input) => cloudStore.signInFounder(input));
  registerTrustedHandler('founder:logout', async () => cloudStore.signOut());

  registerTrustedHandler('admin:save-game', async (_event, input) => cloudStore.saveGame(input));
  registerTrustedHandler('admin:delete-game', async (_event, id) => cloudStore.deleteGame(id));
  registerTrustedHandler('admin:list-updates', async (_event, gameId) => cloudStore.listUpdates(gameId));
  registerTrustedHandler('admin:publish-update', async (_event, input) => cloudStore.publishUpdate(input));

  registerTrustedHandler('downloads:list', async () => downloadManager.list());
  registerTrustedHandler('downloads:add', async (_event, input) => downloadManager.add(input));
  registerTrustedHandler('downloads:pause', async (_event, id) => downloadManager.pause(id));
  registerTrustedHandler('downloads:resume', async (_event, id) => downloadManager.resume(id));
  registerTrustedHandler('downloads:cancel', async (_event, id) => downloadManager.cancel(id));
  registerTrustedHandler('downloads:clear-finished', async () => downloadManager.clearFinished());
  registerTrustedHandler('downloads:open-folder', async (_event, id) => {
    const job = await downloadManager.completedFile(id);
    await shell.showItemInFolder(job.filePath);
    return true;
  });
  registerTrustedHandler('downloads:install', async (_event, id) => installDownload(id));
  registerTrustedHandler('downloads:choose-folder', async () => {
    const result = await dialog.showOpenDialog(win, {
      title: 'Oyun indirme klasörünü seç',
      defaultPath: downloadManager.defaultDirectory,
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths[0]) return null;
    downloadManager.defaultDirectory = path.resolve(result.filePaths[0]);
    await fs.mkdir(downloadManager.defaultDirectory, { recursive: true });
    await writeJson(downloadFolderSettingsPath, { directory: downloadManager.defaultDirectory });
    return downloadManager.defaultDirectory;
  });

  registerTrustedHandler('games:choose-executable', async (_event, gameId) => {
    const selected = await chooseExecutable(gameId);
    return selected;
  });
  registerTrustedHandler('games:get-installed', async () => readJson(installedGamesPath, {}));
  registerTrustedHandler('games:launch', async (_event, gameId) => launchGame(gameId));
  registerTrustedHandler('games:uninstall', async (_event, gameId) => uninstallGame(gameId));
}

app.whenReady().then(async () => {
  app.setAppUserModelId('com.gamezone.launcher');
  const dataDirectory = app.getPath('userData');
  installedGamesPath = path.join(dataDirectory, 'installed-games.json');
  downloadFolderSettingsPath = path.join(dataDirectory, 'download-folder.json');
  settingsPath = path.join(dataDirectory, 'launcher-settings.json');
  playtimePath = path.join(dataDirectory, 'game-playtime.json');
  const loadedSettings = await readJson(settingsPath, {});
  settings = {
    maxConcurrentDownloads: Number.isInteger(Number(loadedSettings.maxConcurrentDownloads)) &&
      Number(loadedSettings.maxConcurrentDownloads) >= 1 && Number(loadedSettings.maxConcurrentDownloads) <= 6
        ? Number(loadedSettings.maxConcurrentDownloads) : 3,
    backgroundLowPower: loadedSettings.backgroundLowPower !== false,
    minimizeToTray: Boolean(loadedSettings.minimizeToTray)
  };

  const folderSettings = await readJson(downloadFolderSettingsPath, {});
  const defaultDirectory = folderSettings.directory || path.join(app.getPath('downloads'), 'GameZone');
  downloadManager = new DownloadManager({
    dataDirectory,
    defaultDirectory,
    onChange: snapshot => sendToWindow('downloads:changed', snapshot)
  });
  downloadManager.maxConcurrentDownloads = settings.maxConcurrentDownloads;
  localStore = new LocalStore({ userDataPath: dataDirectory, appPath: app.getAppPath() });
  cloudStore = new CloudStore({ dataDirectory, safeStorage });
  await Promise.all([downloadManager.initialize(), localStore.initialize(), cloudStore.initialize()]);
  await restorePlaytimeSessions();

  registerIpc();
  createWindow();
  syncTray();

  autoUpdater.autoDownload = false;
  autoUpdater.on('checking-for-update', () => sendToWindow('update:status', { state: 'checking' }));
  autoUpdater.on('update-available', info => {
    sendToWindow('update:status', { state: 'available', version: info.version });
  });
  autoUpdater.on('update-not-available', () => sendToWindow('update:status', { state: 'current' }));
  autoUpdater.on('download-progress', progress => {
    sendToWindow('update:status', { state: 'downloading', percent: Math.round(progress.percent) });
  });
  autoUpdater.on('update-downloaded', info => {
    sendToWindow('update:status', { state: 'downloaded', version: info.version });
  });
  autoUpdater.on('error', error => {
    console.warn('GameZone update check failed:', error);
    sendToWindow('update:status', { state: 'error', message: error.message });
  });

  if (app.isPackaged) {
    autoUpdater.checkForUpdates().catch(error => {
      console.warn('GameZone startup update check failed:', error);
      sendToWindow('update:status', { state: 'error', message: error.message });
    });
  }

  app.on('activate', showMainWindow);
}).catch(error => {
  console.error('GameZone startup failed:', error);
  app.quit();
});

app.on('before-quit', () => {
  isQuitting = true;
  if (tray) {
    tray.destroy();
    tray = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !(settings.minimizeToTray && !isQuitting)) app.quit();
});
