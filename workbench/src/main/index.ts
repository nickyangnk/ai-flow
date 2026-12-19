import { app, BrowserWindow, safeStorage } from 'electron'
import { join } from 'node:path'
import { WorkflowEngine } from './engine/workflow-engine'
import { registerIpcHandlers } from './ipc-handlers'
import { LocalStateStore } from './services/db-store'
import { killAllPtySessions } from './services/pty-service'

let mainWindow: BrowserWindow | null = null

// Keep the same profile when moving between electron-vite and the packaged product.
if (app.isPackaged && !app.commandLine.hasSwitch('user-data-dir')) {
  app.setPath('userData', join(app.getPath('appData'), 'orcaflow-workbench'))
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    title: 'OrcaFlow — AI 时代产品研发工作台',
    backgroundColor: '#0d1117',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  const revealWindow = (): void => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (!mainWindow.isVisible()) {
      mainWindow.show()
    }
    mainWindow.focus()
  }

  mainWindow.once('ready-to-show', revealWindow)
  mainWindow.webContents.once('did-finish-load', revealWindow)
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error(`[OrcaFlow] Failed to load ${url}: ${code} ${desc}`)
    revealWindow()
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  // Fallback in case Windows STARTUPINFO hid the initial show
  setTimeout(revealWindow, 1500)

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

app
  .whenReady()
  .then(() => {
    const store = new LocalStateStore(app.getPath('userData'), safeStorage)
    const engine = new WorkflowEngine(store, {
      onStateChanged: (next) => {
        mainWindow?.webContents.send('engine:stateChanged', next)
      },
      onRunLog: (evt) => {
        mainWindow?.webContents.send('engine:runLog', evt)
      },
      onGuiLeaseChanged: (status) => {
        mainWindow?.webContents.send('engine:guiLeaseChanged', status)
      }
    })
    engine.recoverRunsOnBoot()
    registerIpcHandlers(store, engine, () => mainWindow)
    createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
  .catch((err) => {
    console.error('[OrcaFlow] Startup error:', err)
  })

app.on('before-quit', () => {
  killAllPtySessions()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
