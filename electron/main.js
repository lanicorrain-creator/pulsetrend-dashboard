const { app, BrowserWindow, shell, Menu, powerSaveBlocker, ipcMain } = require('electron')
const path = require('path')
const fs   = require('fs')
const isDev = process.env.NODE_ENV === 'development'

// Prevent OS from suspending or throttling the app when in background.
// Without this, App Nap (macOS) / background throttling can kill the bot overnight.
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')

// Cap V8 heap so GC kicks in aggressively before Windows runs out of memory.
// Without this, continuous kline fetching grows the heap until the process is OOM-killed.
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=512')

// Windows: disable GPU features that can cause memory leaks and OOM crashes overnight.
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('disable-gpu')
  app.commandLine.appendSwitch('disable-software-rasterizer')
  app.commandLine.appendSwitch('disable-gpu-compositing')
}

// Linux GPU stability fixes — prevents blank screen / renderer crash on Xubuntu
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('disable-gpu-sandbox')
  app.commandLine.appendSwitch('disable-software-rasterizer')
  app.commandLine.appendSwitch('disable-gpu-compositing')
  app.commandLine.appendSwitch('no-sandbox')
}

let mainWindow
let userQuit = false  // set to true when user explicitly quits

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0a0a0a',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
    // icon: path.join(__dirname, '../public/icon.png'),  // add icon.png to /public to enable
    show: false,
  })

  // Load the app
  if (isDev) {
    mainWindow.loadURL('http://localhost:5173')
  } else {
    mainWindow.loadFile(path.join(__dirname, '../desktop-dist/index.html'))
  }

  // Show window once ready (prevents white flash)
  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
  })

  // Open external links in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) {
      shell.openExternal(url)
      return { action: 'deny' }
    }
    return { action: 'allow' }
  })

  // Periodically clear renderer cache + force GC to prevent memory bloat overnight.
  // The app fetches large kline arrays every 60s — without periodic GC, V8 accumulates
  // memory that it doesn't release proactively. Clear every 15 minutes.
  const gcInterval = setInterval(() => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.session.clearCache().catch(() => {})
      // Force V8 garbage collection in the renderer process
      mainWindow.webContents.executeJavaScript('if(window.gc) window.gc()').catch(() => {})
    }
  }, 15 * 60 * 1000)

  // Clicking the X button = user wants to quit
  mainWindow.on('close', () => { userQuit = true })

  mainWindow.on('closed', () => {
    clearInterval(gcInterval)
    mainWindow = null
  })

  // Auto-recover if the renderer process crashes (Windows/Linux antivirus, OOM, GPU crash, etc.)
  mainWindow.webContents.on('render-process-gone', (event, details) => {
    if (details.reason !== 'clean-exit') {
      console.error('Renderer crashed:', details.reason, '— recreating window...')
      setTimeout(() => {
        if (mainWindow) {
          mainWindow.destroy()
          mainWindow = null
        }
        createWindow()
      }, 1500)
    }
  })

  mainWindow.webContents.on('unresponsive', () => {
    console.error('Window unresponsive — forcing reload...')
    setTimeout(() => {
      if (mainWindow) mainWindow.reload()
    }, 3000)
  })
}

// Minimal menu — just enough for copy/paste and reload
function createMenu() {
  const template = [
    {
      label: 'PulseTrend',
      submenu: [
        {
          label: 'Quit',
          accelerator: process.platform === 'darwin' ? 'Cmd+Q' : 'Ctrl+Q',
          click: () => { userQuit = true; app.quit() },
        },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// Catch unhandled errors in main process — prevents silent crash
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception in main process:', err)
})

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection in main process:', reason)
})

// ── Persistent API key storage ──────────────────────────────────────────────
// Keys are saved to a JSON file in the user's app data directory.
// This survives crashes, reinstalls, and profile corruption — unlike localStorage alone.
function getKeysPath() {
  return path.join(app.getPath('userData'), 'keys.json')
}

ipcMain.handle('save-keys', (_event, keys) => {
  try {
    fs.writeFileSync(getKeysPath(), JSON.stringify(keys, null, 2), 'utf8')
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e.message }
  }
})

ipcMain.handle('load-keys', () => {
  try {
    const p = getKeysPath()
    if (!fs.existsSync(p)) return {}
    return JSON.parse(fs.readFileSync(p, 'utf8'))
  } catch (e) {
    return {}
  }
})

app.whenReady().then(() => {
  // Keep the app alive — prevents macOS from suspending the process overnight
  powerSaveBlocker.start('prevent-app-suspension')

  createMenu()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  // If user explicitly quit (menu / Ctrl+Q), exit normally.
  if (userQuit) { app.quit(); return }

  // On macOS and Windows: auto-recover if the window closed unexpectedly
  // (crash, OOM, GPU kill). Bots resume from their saved state files.
  if (process.platform === 'darwin' || process.platform === 'win32') {
    setTimeout(() => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow()
      }
    }, 2000)
  } else {
    app.quit()
  }
})
