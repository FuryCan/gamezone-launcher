const { app, BrowserWindow, ipcMain, shell, dialog } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { autoUpdater } = require("electron-updater");

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1050, minHeight: 680,
    backgroundColor: "#090b12",
    title: "GameZone Launcher",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  win.loadFile("index.html");
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
}
app.whenReady().then(() => {
  createWindow();
  autoUpdater.autoDownload = false;
  autoUpdater.on("checking-for-update", () => win?.webContents.send("update-status", {state:"checking"}));
  autoUpdater.on("update-available", info => win?.webContents.send("update-status", {state:"available",version:info.version}));
  autoUpdater.on("update-not-available", () => win?.webContents.send("update-status", {state:"current"}));
  autoUpdater.on("download-progress", p => win?.webContents.send("update-status", {state:"downloading",percent:Math.round(p.percent)}));
  autoUpdater.on("update-downloaded", info => win?.webContents.send("update-status", {state:"downloaded",version:info.version}));
  autoUpdater.on("error", err => win?.webContents.send("update-status", {state:"error",message:err.message}));
  if (app.isPackaged) autoUpdater.checkForUpdates().catch(() => {});
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });

ipcMain.handle("open-external", async (_event, url) => {
  if (typeof url !== "string" || !/^https:\/\//i.test(url)) throw new Error("Yalnızca HTTPS bağlantıları açılabilir.");
  await shell.openExternal(url);
  return true;
});
ipcMain.handle("get-games", async () => {
  const raw = fs.readFileSync(path.join(__dirname, "games.json"), "utf8");
  return JSON.parse(raw);
});
ipcMain.handle("check-updates", async () => {
  if (!app.isPackaged) return {state:"dev"};
  await autoUpdater.checkForUpdates();
  return {state:"checking"};
});
ipcMain.handle("download-update", async () => {
  await autoUpdater.downloadUpdate();
  return {state:"downloading"};
});
ipcMain.handle("install-update", () => autoUpdater.quitAndInstall());
ipcMain.handle("choose-library-folder", async () => {
  const result = await dialog.showOpenDialog(win, {properties:["openDirectory","createDirectory"]});
  return result.canceled ? null : result.filePaths[0];
});
