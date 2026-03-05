// Preload script — runs in renderer context with access to Node APIs
// Currently just a passthrough; add contextBridge APIs here if needed
const { contextBridge } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  version: process.env.npm_package_version || '1.0.0',
})
