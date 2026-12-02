const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("gamezone", {
  getGames: () => ipcRenderer.invoke("get-games"),
  openExternal: url => ipcRenderer.invoke("open-external", url),
  checkUpdates: () => ipcRenderer.invoke("check-updates"),
  downloadUpdate: () => ipcRenderer.invoke("download-update"),
  installUpdate: () => ipcRenderer.invoke("install-update"),
  chooseLibraryFolder: () => ipcRenderer.invoke("choose-library-folder"),
  onUpdateStatus: callback => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("update-status", listener);
    return () => ipcRenderer.removeListener("update-status", listener);
  }
});
