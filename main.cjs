'use strict';

const { app, BrowserWindow, ipcMain, shell, dialog, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { spawn } = require('node:child_process');
const { autoUpdater } = require('electron-updater');
const extractZip = require('extract-zip');
const DownloadManager = require('./download-manager.cjs');
const LocalStore = require('./local-store.cjs');
const CloudStore = require('./cloud-store.cjs');

let win;
let downloadManager;
let localStore;
let cloudStore;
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
  ipcMain.handle('app:get-state', async () => {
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

  ipcMain.handle('app:open-external', async (_event, url) => {
    await openSafeExternal(url);
    return true;
  });

  ipcMain.handle('update:check', async () => {
    if (!app.isPackaged) return { state: 'dev' };
    await autoUpdater.checkForUpdates();
    return true;
  });
  ipcMain.handle('update:download', async () => {
    if (!app.isPackaged) throw new Error('Geliştirici modunda launcher güncellemesi kullanılamaz.');
    return autoUpdater.downloadUpdate();
  });
  ipcMain.handle('update:install', async () => {
    if (!app.isPackaged) throw new Error('Geliştirici modunda launcher güncellemesi kullanılamaz.');
    autoUpdater.quitAndInstall();
    return true;
  });

  ipcMain.handle('catalog:get-games', async () => {
    try {
      return { games: await cloudStore.listGames(), source: 'cloud' };
    } catch (error) {
      return { games: await localStore.listGames(), source: 'local', cloudError: error.message };
    }
  });

  ipcMain.handle('profile:get', async () => {
    const identity = await cloudStore.getIdentity();
    return identity.authenticated ? identity.profile : { ...localStore.profile, kind: 'guest' };
  });
  ipcMain.handle('profile:update', async (_event, input) => {
    const identity = await cloudStore.getIdentity();
    return identity.authenticated
      ? cloudStore.updateProfile(input)
      : localStore.updateProfile({ ...input, kind: 'guest' });
  });
  ipcMain.handle('favorites:get', async () => {
    const identity = await cloudStore.getIdentity();
    return identity.authenticated ? cloudStore.getFavorites() : localStore.getFavorites();
  });
  ipcMain.handle('favorites:save', async (_event, ids) => {
    const identity = await cloudStore.getIdentity();
    return identity.authenticated ? cloudStore.saveFavorites(ids) : localStore.saveFavorites(ids);
  });

  ipcMain.handle('member:register', async (_event, input) => cloudStore.registerMember(input));
  ipcMain.handle('member:login', async (_event, input) => cloudStore.signIn(
    String(input?.email || '').trim().toLowerCase(), String(input?.password || '')
  ));
  ipcMain.handle('member:logout', async () => cloudStore.signOut());

  ipcMain.handle('founder:state', async () => {
    const cloud = await cloudStore.appState();
    return {
      configured: Boolean(cloud.founderUsername),
      authenticated: Boolean(cloud.isAdmin),
      username: cloud.founderUsername
    };
  });
  ipcMain.handle('founder:login', async (_event, input) => cloudStore.signInFounder(input));
  ipcMain.handle('founder:logout', async () => cloudStore.signOut());

  ipcMain.handle('admin:save-game', async (_event, input) => cloudStore.saveGame(input));
  ipcMain.handle('admin:delete-game', async (_event, id) => cloudStore.deleteGame(id));
  ipcMain.handle('admin:list-updates', async (_event, gameId) => cloudStore.listUpdates(gameId));
  ipcMain.handle('admin:publish-update', async (_event, input) => cloudStore.publishUpdate(input));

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
  ipcMain.handle('games:uninstall', async (_event, gameId) => uninstallGame(gameId));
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
  localStore = new LocalStore({ userDataPath: dataDirectory, appPath: app.getAppPath() });
  cloudStore = new CloudStore({ dataDirectory, safeStorage });
  await Promise.all([downloadManager.initialize(), localStore.initialize(), cloudStore.initialize()]);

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
