const { contextBridge, ipcRenderer } = require("electron");

function subscribe(channel, callback) {
  if (typeof callback !== "function") return () => {};
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("gamezone", {
  getGames: () => ipcRenderer.invoke("get-games"),
  openExternal: url => ipcRenderer.invoke("open-external", url),
  checkUpdates: () => ipcRenderer.invoke("check-updates"),
  downloadUpdate: () => ipcRenderer.invoke("download-update"),
  installUpdate: () => ipcRenderer.invoke("install-update"),
  onUpdateStatus: callback => subscribe("update-status", callback),
  onAppNotice: callback => subscribe("app-notice", callback),

  getDownloadFolder: () => ipcRenderer.invoke("get-download-folder"),
  chooseDownloadFolder: () => ipcRenderer.invoke("choose-download-folder"),
  openDownloadFolder: () => ipcRenderer.invoke("open-download-folder"),
  startDownload: game => ipcRenderer.invoke("start-download", game),
  getDownloads: () => ipcRenderer.invoke("get-downloads"),
  pauseDownload: id => ipcRenderer.invoke("pause-download", id),
  resumeDownload: id => ipcRenderer.invoke("resume-download", id),
  cancelDownload: id => ipcRenderer.invoke("cancel-download", id),
  clearFinishedDownloads: () => ipcRenderer.invoke("clear-finished-downloads"),
  installDownload: id => ipcRenderer.invoke("install-download", id),
  getInstalledGames: () => ipcRenderer.invoke("get-installed-games"),
  selectGameExecutable: id => ipcRenderer.invoke("select-game-executable", id),
  registerInstalledGame: game => ipcRenderer.invoke("register-installed-game", game),
  launchGame: id => ipcRenderer.invoke("launch-game", id),
  onDownloadUpdate: callback => subscribe("download-update", callback),
  onInstalledGamesUpdate: callback => subscribe("installed-games-update", callback),

  getCloudConfig: () => ipcRenderer.invoke("get-cloud-config"),
  saveCloudConfig: config => ipcRenderer.invoke("save-cloud-config", config),
  getAuthState: () => ipcRenderer.invoke("auth-state"),
  signUp: credentials => ipcRenderer.invoke("auth-signup", credentials),
  signIn: credentials => ipcRenderer.invoke("auth-signin", credentials),
  signOut: () => ipcRenderer.invoke("auth-signout"),
  getCloudGames: () => ipcRenderer.invoke("get-cloud-games"),
  saveCloudGame: game => ipcRenderer.invoke("save-cloud-game", game),
  deleteCloudGame: id => ipcRenderer.invoke("delete-cloud-game", id)
});