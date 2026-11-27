const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktopControls', {
  toggleFullscreen: () => ipcRenderer.invoke('game:fullscreen'),
  quit: () => ipcRenderer.invoke('game:quit'),
  version: () => ipcRenderer.invoke('game:version'),
  checkUpdate: () => ipcRenderer.invoke('game:check-update'),
  openReleases: () => ipcRenderer.invoke('game:open-releases'),
});
