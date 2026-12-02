const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("gamezone", {
  getGames: () => ipcRenderer.invoke("get-games"),
  openExternal: url => ipcRenderer.invoke("open-external", url),
  checkUpdates: () => ipcRenderer.invoke("check-updates"),
  downloadUpdate: () => ipcRenderer.invoke("download-update"),
  installUpdate: () => ipcRenderer.invoke("install-update"),
  chooseLibraryFolder: () => ipcRenderer.invoke("choose-library-folder"),
  onUpdateStatus: callback => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("update-status", listener);
    return () => ipcRenderer.removeListener("update-status", listener);
  },
  onAppNotice: callback => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, notice) => callback(notice);
    ipcRenderer.on("app-notice", listener);
    return () => ipcRenderer.removeListener("app-notice", listener);
  }
});