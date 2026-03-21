// Preload script — runs in renderer context with access to Node APIs
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  version: process.env.npm_package_version || '1.0.0',
  // Persist API keys to a local file (survives reinstalls)
  saveKeys: (keys) => ipcRenderer.invoke('save-keys', keys),
  loadKeys: ()     => ipcRenderer.invoke('load-keys'),
})
