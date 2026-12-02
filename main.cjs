const { app, BrowserWindow, ipcMain, shell, dialog } = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");
const { autoUpdater } = require("electron-updater");

let win;

async function openSafeExternal(value) {
  if (typeof value !== "string") throw new Error("Geçersiz bağlantı.");

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("Bağlantı biçimi geçersiz.");
  }

  if (parsed.protocol !== "https:" || !parsed.hostname) {
    throw new Error("Yalnızca güvenli HTTPS bağlantıları açılabilir.");
  }
  await shell.openExternal(parsed.toString());
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 920,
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
    openSafeExternal(url).catch(error => {
      win?.webContents.send("app-notice", { type: "error", message: error.message });
    });
    return { action: "deny" };
  });
  win.on("closed", () => { win = null; });
}

app.whenReady().then(() => {
  app.setAppUserModelId("com.gamezone.launcher");
  createWindow();

  autoUpdater.autoDownload = false;
  autoUpdater.on("checking-for-update", () => {
    win?.webContents.send("update-status", { state: "checking" });
  });
  autoUpdater.on("update-available", info => {
    win?.webContents.send("update-status", { state: "available", version: info.version });
  });
  autoUpdater.on("update-not-available", () => {
    win?.webContents.send("update-status", { state: "current" });
  });
  autoUpdater.on("download-progress", progress => {
    win?.webContents.send("update-status", {
      state: "downloading",
      percent: Math.round(progress.percent)
    });
  });
  autoUpdater.on("update-downloaded", info => {
    win?.webContents.send("update-status", { state: "downloaded", version: info.version });
  });
  autoUpdater.on("error", error => {
    win?.webContents.send("update-status", { state: "error", message: error.message });
  });

  if (app.isPackaged) {
    autoUpdater.checkForUpdates().catch(error => {
      win?.webContents.send("update-status", { state: "error", message: error.message });
    });
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("open-external", async (_event, url) => {
  await openSafeExternal(url);
  return true;
});

ipcMain.handle("get-games", async () => {
  const filePath = path.join(app.getAppPath(), "games.json");
  const parsed = JSON.parse(await fs.readFile(filePath, "utf8"));
  const games = Array.isArray(parsed) ? parsed : parsed?.games;
  if (!Array.isArray(games)) throw new Error("games.json içinde oyun listesi bulunamadı.");
  return games;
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
ipcMain.handle("choose-library-folder", async () => {
  const result = await dialog.showOpenDialog(win, {
    properties: ["openDirectory", "createDirectory"]
  });
  return result.canceled ? null : result.filePaths[0];
});