'use strict';

const { app, BrowserWindow, ipcMain, shell, dialog, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { spawn } = require('node:child_process');
const { autoUpdater } = require('electron-updater');
const extractZip = require('extract-zip');
const DownloadManager = require('./download-manager.cjs');
const BackendService = require('./backend.cjs');

let win;
let downloadManager;
let backend;
let installedGamesPath;
let downloadFolderSettingsPath;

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

function createWindow() {
  win = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1020,
    minHeight: 700,
    backgroundColor: '#090b12',
    title: 'GameZone Launcher',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.loadFile('index.html');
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
  installed[String(gameId)] = selected;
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

  const destination = path.resolve(folderResult.filePaths[0]);
  await fs.mkdir(destination, { recursive: true });
  await extractZip(job.filePath, { dir: destination });

  let executable = null;
  if (job.gameId) {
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

async function launchGame(gameId) {
  const installed = await readJson(installedGamesPath, {});
  const executable = installed[String(gameId)];
  if (!executable) throw new Error('Bu oyun için başlatma dosyası seçilmemiş.');

  const resolved = path.resolve(executable);
  if (path.extname(resolved).toLowerCase() !== '.exe') {
    throw new Error('Kayıtlı başlatma yolu geçerli bir .exe dosyası değil.');
  }
  const stat = await fs.stat(resolved);
  if (!stat.isFile()) throw new Error('Oyun dosyası bulunamadı. Kurulum klasörünü kontrol et.');

  await new Promise((resolve, reject) => {
    const child = spawn(resolved, [], {
      cwd: path.dirname(resolved),
      detached: true,
      stdio: 'ignore',
      windowsHide: false
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
  return true;
}

function registerIpc() {
  ipcMain.handle('app:get-state', async () => ({
    version: app.getVersion(),
    backend: await backend.getState(),
    downloadFolder: downloadManager.defaultDirectory
  }));

  ipcMain.handle('app:open-external', async (_event, url) => {
    await openSafeExternal(url);
    return true;
  });

  ipcMain.handle('catalog:get-games', async () => {
    if (backend.isConfigured) {
      try {
        const games = await backend.listGames();
        return { games, source: 'supabase', warning: null };
      } catch (error) {
        const fallback = await readJson(path.join(app.getAppPath(), 'games.json'), { games: [] });
        return {
          games: Array.isArray(fallback) ? fallback : (fallback.games || []),
          source: 'local',
          warning: 'Çevrimiçi katalog açılamadı: ' + error.message
        };
      }
    }
    const fallback = await readJson(path.join(app.getAppPath(), 'games.json'), { games: [] });
    return {
      games: Array.isArray(fallback) ? fallback : (fallback.games || []),
      source: 'local',
      warning: null
    };
  });

  ipcMain.handle('backend:configure', async (_event, config) => backend.configure(config));
  ipcMain.handle('backend:signup', async (_event, input) => backend.signUp(input));
  ipcMain.handle('backend:signin', async (_event, input) => backend.signIn(input));
  ipcMain.handle('backend:signout', async () => backend.signOut());
  ipcMain.handle('backend:state', async () => backend.getState());
  ipcMain.handle('backend:save-game', async (_event, input) => backend.saveGame(input));
  ipcMain.handle('backend:delete-game', async (_event, id) => backend.deleteGame(id));
  ipcMain.handle('backend:list-updates', async (_event, gameId) => backend.listUpdates(gameId));
  ipcMain.handle('backend:publish-update', async (_event, input) => backend.publishUpdate(input));

  ipcMain.handle('downloads:list', async () => downloadManager.list());
  ipcMain.handle('downloads:add', async (_event, input) => downloadManager.add(input));
  ipcMain.handle('downloads:pause', async (_event, id) => downloadManager.pause(id));
  ipcMain.handle('downloads:resume', async (_event, id) => downloadManager.resume(id));
  ipcMain.handle('downloads:cancel', async (_event, id) => downloadManager.cancel(id));
  ipcMain.handle('downloads:clear-finished', async () => downloadManager.clearFinished());
  ipcMain.handle('downloads:open-folder', async (_event, id) => {
    const job = await downloadManager.completedFile(id);
    await shell.showItemInFolder(job.filePath);
    return true;
  });
  ipcMain.handle('downloads:install', async (_event, id) => installDownload(id));
  ipcMain.handle('downloads:choose-folder', async () => {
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

  ipcMain.handle('games:choose-executable', async (_event, gameId) => {
    const selected = await chooseExecutable(gameId);
    return selected;
  });
  ipcMain.handle('games:get-installed', async () => readJson(installedGamesPath, {}));
  ipcMain.handle('games:launch', async (_event, gameId) => launchGame(gameId));
}

app.whenReady().then(async () => {
  app.setAppUserModelId('com.gamezone.launcher');
  const dataDirectory = app.getPath('userData');
  installedGamesPath = path.join(dataDirectory, 'installed-games.json');
  downloadFolderSettingsPath = path.join(dataDirectory, 'download-folder.json');

  const folderSettings = await readJson(downloadFolderSettingsPath, {});
  const defaultDirectory = folderSettings.directory || path.join(app.getPath('downloads'), 'GameZone');
  downloadManager = new DownloadManager({
    dataDirectory,
    defaultDirectory,
    onChange: snapshot => sendToWindow('downloads:changed', snapshot)
  });
  backend = new BackendService({ app, safeStorage });
  await Promise.all([downloadManager.initialize(), backend.initialize()]);

  registerIpc();
  createWindow();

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
    sendToWindow('update:status', { state: 'error', message: error.message });
  });

  if (app.isPackaged) {
    autoUpdater.checkForUpdates().catch(error => {
      sendToWindow('update:status', { state: 'error', message: error.message });
    });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch(error => {
  console.error('GameZone startup failed:', error);
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
