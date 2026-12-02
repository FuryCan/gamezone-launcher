'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gamezone', {
  getAppState: () => ipcRenderer.invoke('app:get-state'),
  openExternal: url => ipcRenderer.invoke('app:open-external', url),
  getGames: () => ipcRenderer.invoke('catalog:get-games'),

  configureBackend: config => ipcRenderer.invoke('backend:configure', config),
  signUp: input => ipcRenderer.invoke('backend:signup', input),
  signIn: input => ipcRenderer.invoke('backend:signin', input),
  signOut: () => ipcRenderer.invoke('backend:signout'),
  getBackendState: () => ipcRenderer.invoke('backend:state'),
  saveGame: input => ipcRenderer.invoke('backend:save-game', input),
  deleteGame: id => ipcRenderer.invoke('backend:delete-game', id),
  listUpdates: gameId => ipcRenderer.invoke('backend:list-updates', gameId),
  publishUpdate: input => ipcRenderer.invoke('backend:publish-update', input),

  listDownloads: () => ipcRenderer.invoke('downloads:list'),
  addDownload: input => ipcRenderer.invoke('downloads:add', input),
  pauseDownload: id => ipcRenderer.invoke('downloads:pause', id),
  resumeDownload: id => ipcRenderer.invoke('downloads:resume', id),
  cancelDownload: id => ipcRenderer.invoke('downloads:cancel', id),
  clearFinishedDownloads: () => ipcRenderer.invoke('downloads:clear-finished'),
  openDownloadFolder: id => ipcRenderer.invoke('downloads:open-folder', id),
  installDownload: id => ipcRenderer.invoke('downloads:install', id),
  chooseDownloadFolder: () => ipcRenderer.invoke('downloads:choose-folder'),

  chooseGameExecutable: gameId => ipcRenderer.invoke('games:choose-executable', gameId),
  getInstalledGames: () => ipcRenderer.invoke('games:get-installed'),
  launchGame: gameId => ipcRenderer.invoke('games:launch', gameId),

  onUpdateStatus: callback => subscribe('update:status', callback),
  onDownloadsChanged: callback => subscribe('downloads:changed', callback),
  onNotice: callback => subscribe('app:notice', callback)
});

function subscribe(channel, callback) {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}
