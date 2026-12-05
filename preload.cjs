'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gamezone', {
  getAppState: () => ipcRenderer.invoke('app:get-state'),
  openExternal: url => ipcRenderer.invoke('app:open-external', url),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: input => ipcRenderer.invoke('settings:save', input),
  getPlaytime: () => ipcRenderer.invoke('playtime:get'),
  getGames: () => ipcRenderer.invoke('catalog:get-games'),
  checkUpdates: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),

  getProfile: () => ipcRenderer.invoke('profile:get'),
  updateProfile: input => ipcRenderer.invoke('profile:update', input),
  getFavorites: () => ipcRenderer.invoke('favorites:get'),
  saveFavorites: ids => ipcRenderer.invoke('favorites:save', ids),

  registerMember: input => ipcRenderer.invoke('member:register', input),
  loginMember: input => ipcRenderer.invoke('member:login', input),
  logoutMember: () => ipcRenderer.invoke('member:logout'),
  getFounderState: () => ipcRenderer.invoke('founder:state'),
  loginFounder: input => ipcRenderer.invoke('founder:login', input),
  logoutFounder: () => ipcRenderer.invoke('founder:logout'),

  saveGame: input => ipcRenderer.invoke('admin:save-game', input),
  deleteGame: id => ipcRenderer.invoke('admin:delete-game', id),
  listUpdates: gameId => ipcRenderer.invoke('admin:list-updates', gameId),
  publishUpdate: input => ipcRenderer.invoke('admin:publish-update', input),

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
  uninstallGame: gameId => ipcRenderer.invoke('games:uninstall', gameId),

  onUpdateStatus: callback => subscribe('update:status', callback),
  onDownloadsChanged: callback => subscribe('downloads:changed', callback),
  onPlaytimeChanged: callback => subscribe('playtime:changed', callback),
  onNotice: callback => subscribe('app:notice', callback)
});

function subscribe(channel, callback) {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}
