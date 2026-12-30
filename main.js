import { app, BrowserWindow, Menu } from 'electron';
import { getAppDataResetResult, migrateLegacyWindowsShortcuts } from './main/appIdentity.js';
import { registerLyricVideoMediaScheme } from './main/lyricVideoMediaProtocol.js';
import { initModalBridge, requestRendererModal, nativeDialog } from './main/modalBridge.js';
import { appRoot, isDev } from './main/paths.js';
import { createWindow } from './main/windows.js';
import { checkForUpdates } from './main/updater.js';
import { registerIpcHandlers } from './main/ipc/index.js';
import { openInAppBrowser, registerInAppBrowserIpc } from './main/inAppBrowser.js';
import { makeMenuAPI } from './main/menuBridge.js';
import { setupSingleInstanceLock } from './main/singleInstance.js';
import { handleFileOpen, extractFilePathFromArgs, setPendingFile } from './main/fileHandler.js';
import { handleDisplayChange } from './main/displayDetection.js';
import { performStartupSequence } from './main/startup.js';
import { performCleanup } from './main/cleanup.js';
import { createLoadingWindow } from './main/loadingWindow.js';
import {
  backendAppSessionId,
  setBackendMessageHandler,
  setBackendStatusHandler,
  syncBackendParsingConfig,
  syncBackendSongCreditsConfig,
} from './main/backend.js';
import { setAdminKeyFromBackend } from './main/adminKey.js';
import {
  refreshObsDockLauncher,
  relaunchInDesktopMode,
  relaunchInObsDockHeadlessMode,
} from './main/obsDockStartup.js';
import { getSongLibraryFolderPath } from './main/fileNavigator.js';
import { saveSongWithoutOverwriting } from './main/lyricFiles.js';
import * as userPreferences from './main/userPreferences.js';
import { flushFileLogs, initFileLogging } from './main/logging.js';
import { createAppTray, destroyAppTray } from './main/tray.js';
import { recordSuccessfulAppLaunch } from './main/telemetry.js';
import {
  startNetworkAddressMonitor,
  stopNetworkAddressMonitor,
  updateNetworkOutputPresence,
} from './main/networkAddressMonitor.js';
import { receiveScheduleLink } from './main/scheduleImport.js';
import { SCHEDULE_IMPORT_ACTION } from './shared/scheduleUtils.js';

const APP_PROTOCOL = 'lyricdisplay';
const DEV_APP_PROTOCOL = 'lyricdisplay-dev';
const APP_PROTOCOLS = [APP_PROTOCOL, DEV_APP_PROTOCOL];

if (!isDev && process.env.FORCE_COMPATIBILITY) {
  app.commandLine.appendSwitch('--disable-gpu-sandbox');
  app.commandLine.appendSwitch('--disable-software-rasterizer');
  app.commandLine.appendSwitch('--disable-features', 'VizDisplayCompositor');
}

userPreferences.applyLanguagePreference();

const disableHwAccel = userPreferences.getPreference('advanced.disableHardwareAcceleration') ?? false;
if (disableHwAccel) {
  app.disableHardwareAcceleration();
}

let mainWindow = null;
let menuAPI = null;
let headlessProtocolRelaunchInProgress = false;
let desktopModeOfferOpen = false;
let startupInProgress = true;
let finishStartup = null;
const startupFinished = new Promise((resolve) => {
  finishStartup = () => {
    startupInProgress = false;
    resolve();
  };
});
const closeConfirmationAttached = new WeakSet();

const extractProtocolUrlFromArgs = (args = []) => (
  args.find((arg) => (
    typeof arg === 'string' &&
    APP_PROTOCOLS.some((protocol) => arg.toLowerCase().startsWith(`${protocol}://`))
  )) || null
);

const getProtocolAction = (protocolUrl) => {
  if (!protocolUrl) return null;
  try {
    const url = new URL(protocolUrl);
    return (url.hostname || url.pathname || '').replace(/^\/+/, '').toLowerCase() || null;
  } catch {
    return null;
  }
};

const initialProtocolUrl = extractProtocolUrlFromArgs(process.argv);
const isHeadlessMode = process.env.LYRICDISPLAY_HEADLESS === '1' ||
  process.argv.includes('--headless') ||
  process.argv.includes('--obs-dock') ||
  getProtocolAction(initialProtocolUrl) === 'start-headless';

const registerProtocolClient = (protocol) => {
  try {
    if (process.defaultApp && process.argv.length >= 2) {
      app.setAsDefaultProtocolClient(protocol, process.execPath, [appRoot]);
    } else {
      app.setAsDefaultProtocolClient(protocol);
    }
  } catch (error) {
    console.warn(`[Main] Failed to register ${protocol} protocol:`, error);
  }
};

if (isDev) {
  registerProtocolClient(DEV_APP_PROTOCOL);
} else {
  registerProtocolClient(APP_PROTOCOL);
}

function attachMainWindowLifecycle(win) {
  if (!win || win.isDestroyed() || closeConfirmationAttached.has(win)) {
    return;
  }

  closeConfirmationAttached.add(win);
  let isShowingCloseConfirmation = false;

  if (!isHeadlessMode) {
    win.on('close', async (event) => {

      if (app.isQuitting) {
        return;
      }

      if (isShowingCloseConfirmation) {
        event.preventDefault();
        return;
      }

      const confirmOnClose = userPreferences.getPreference('general.confirmOnClose') ?? true;

      if (!confirmOnClose) {
        app.isQuitting = true;
        try {
          const windows = BrowserWindow.getAllWindows();
          windows.forEach(otherWin => {
            if (!otherWin || otherWin.isDestroyed() || otherWin.id === win.id) return;
            try { otherWin.destroy(); } catch { }
          });
        } catch { }
        win.destroy();
        return;
      }

      event.preventDefault();
      isShowingCloseConfirmation = true;

      try {
        const choice = await requestRendererModal(
          {
            variant: 'warning',
            title: 'Confirm Close',
            size: 'sm',
            actions: [
              { label: 'Cancel', value: 0, variant: 'outline', autoFocus: true },
              { label: 'Close', value: 1, variant: 'destructive' }
            ],
            body: 'Are you sure you want to close LyricDisplay? This will discard any ongoing lyric operations or unsaved changes.',
            dismissible: true,
            allowBackdropClose: false
          },
          {
            timeout: false,
            fallback: async () => {
              const fallbackChoice = await nativeDialog.showMessageBox(win, {
                type: 'question',
                buttons: ['Cancel', 'Close'],
                defaultId: 0,
                cancelId: 0,
                title: 'Confirm Close',
                message: 'Are you sure you want to close LyricDisplay?',
                detail: 'We just want to be sure you mean this, as closing the app will discard any ongoing lyric operations or unsaved changes.'
              });
              return fallbackChoice;
            }
          }
        );

        if (choice.response === 1) {
          app.isQuitting = true;

          try {
            const windows = BrowserWindow.getAllWindows();

            windows.forEach(otherWin => {
              if (!otherWin || otherWin.isDestroyed() || otherWin.id === win.id) return;

              try {
                console.log('[Main] Closing window:', otherWin.getTitle());
                otherWin.destroy();
              } catch (err) {
                console.warn('[Main] Error closing window:', err);
              }
            });
          } catch (error) {
            console.error('[Main] Error closing windows:', error);
          }

          win.destroy();
        } else {
          isShowingCloseConfirmation = false;
        }
      } catch (error) {
        console.error('Error showing close confirmation:', error);
        isShowingCloseConfirmation = false;
      }
    });
  }

  win.on('closed', () => {
    if (mainWindow && mainWindow.id === win.id) {
      mainWindow = null;
    }
  });
}

const forceShowMainWindow = (win) => {
  if (!win || win.isDestroyed()) return false;

  try {
    if (win.isMinimized()) win.restore();
    win.setSkipTaskbar(false);
    win.show();
    if (typeof app.focus === 'function') {
      app.focus({ steal: true });
    }
    win.focus();

    if (process.platform === 'win32') {
      win.setAlwaysOnTop(true, 'screen-saver');
      win.show();
      win.focus();
      setTimeout(() => {
        try {
          if (!win.isDestroyed()) {
            win.setAlwaysOnTop(false);
            win.focus();
          }
        } catch {
        }
      }, 300);
    }

    return true;
  } catch (error) {
    console.warn('[Main] Failed to show main window:', error);
    return false;
  }
};

const openMainWindow = () => {
  if (isHeadlessMode) {
    console.warn('[Main] Refusing to create desktop window from headless Dock Mode; relaunch desktop mode instead');
    return null;
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    forceShowMainWindow(mainWindow);
    return mainWindow;
  }

  // The backend answers the dock before startup has shown its window; a second one must not open.
  if (startupInProgress) return null;

  const win = menuAPI?.createWindow ? menuAPI.createWindow('/') : createWindow('/');
  mainWindow = win;
  attachMainWindowLifecycle(win);
  win.once('ready-to-show', () => {
    forceShowMainWindow(win);
  });
  win.webContents.once('did-finish-load', () => {
    forceShowMainWindow(win);
  });
  return win;
};

const switchToDesktopMode = async (options) => {
  const result = await relaunchInDesktopMode(options);
  if (!result.success) {
    nativeDialog.showErrorBox('Could Not Open LyricDisplay', result.error || 'LyricDisplay is still running in Dock Mode.');
  }
};

// Dock Mode has no window to bring forward when LyricDisplay is opened again, so ask instead.
const offerDesktopMode = async ({ filePath = null } = {}) => {
  if (desktopModeOfferOpen) return;
  desktopModeOfferOpen = true;
  try {
    await app.whenReady();
    const choice = await nativeDialog.showMessageBox({
      type: 'question',
      title: 'LyricDisplay',
      message: 'LyricDisplay is running in Dock Mode.',
      detail: 'It is being controlled from OBS. Opening the desktop app restarts LyricDisplay, which interrupts the displays for a few seconds.',
      buttons: ['Stay in Dock Mode', 'Open Desktop App'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (choice.response === 1) await switchToDesktopMode({ filePath });
  } catch (error) {
    console.warn('[Main] Failed to offer desktop mode:', error);
  } finally {
    desktopModeOfferOpen = false;
  }
};

const confirmHeadlessRelaunchFromProtocol = async () => {
  if (isHeadlessMode || headlessProtocolRelaunchInProgress) {
    return;
  }

  headlessProtocolRelaunchInProgress = true;

  try {
    await startupFinished;
    const win = openMainWindow();
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }

    const choice = await requestRendererModal({
      title: 'Switch to Dock Mode?',
      description: 'LyricDisplay Dock requested control from OBS.',
      body: 'LyricDisplay will close the desktop window and continue running for the OBS dock. Save any unsaved work before continuing.',
      variant: 'warn',
      size: 'sm',
      actions: [
        { label: 'Cancel', value: 'cancel', variant: 'outline', autoFocus: true },
        { label: 'Switch to Dock Mode', value: 'start-headless', variant: 'destructive' },
      ],
    }, {
      timeout: false,
      fallback: async () => {
        const fallbackChoice = await nativeDialog.showMessageBox({
          type: 'warning',
          buttons: ['Cancel', 'Switch to Dock Mode'],
          defaultId: 0,
          cancelId: 0,
          title: 'Switch to Dock Mode?',
          message: 'LyricDisplay Dock requested control from OBS.',
          detail: 'LyricDisplay will close the desktop window and continue running for the OBS dock. Save any unsaved work before continuing.',
        });
        return fallbackChoice.response === 1 ? 'start-headless' : 'cancel';
      },
    });

    if (choice?.data === 'start-headless') {
      const result = await relaunchInObsDockHeadlessMode();
      if (!result.success) {
        nativeDialog.showErrorBox('Dock Mode Could Not Start', result.error || 'LyricDisplay could not switch to Dock Mode.');
      }
      return;
    }
  } catch (error) {
    console.warn('[Main] Failed to handle LyricDisplay Dock headless protocol request:', error);
  } finally {
    headlessProtocolRelaunchInProgress = false;
  }
};

const handleProtocolLaunch = (protocolUrl) => {
  const action = getProtocolAction(protocolUrl);
  if (!action) return false;

  if (action === 'start-headless') {
    console.log('[Main] Headless start requested by protocol');
    if (!isHeadlessMode) {
      confirmHeadlessRelaunchFromProtocol();
    }
    return true;
  }

  if (action === SCHEDULE_IMPORT_ACTION) {
    // A schedule sent from another app (e.g. a church dashboard). Timer Control asks before loading it.
    if (isHeadlessMode) {
      console.warn('[Main] Schedule links open in the desktop app, not in headless mode');
      return true;
    }
    if (app.isReady()) {
      void receiveScheduleLink(protocolUrl);
    } else {
      app.once('ready', () => { void receiveScheduleLink(protocolUrl); });
    }
    return true;
  }

  if (action === 'open' || action === 'app' || action === 'main' || action === 'obs-dock') {
    if (isHeadlessMode) {
      void offerDesktopMode();
    } else if (app.isReady()) {
      openMainWindow();
    } else {
      app.once('ready', openMainWindow);
    }
    return true;
  }

  return false;
};

const hasLock = setupSingleInstanceLock((commandLine) => {
  if (handleProtocolLaunch(extractProtocolUrlFromArgs(commandLine))) {
    return;
  }

  const secondInstanceRequestsDockMode = commandLine.includes('--headless') || commandLine.includes('--obs-dock');
  if (secondInstanceRequestsDockMode) {
    if (!isHeadlessMode) {
      confirmHeadlessRelaunchFromProtocol();
    }
    return;
  }

  if (isHeadlessMode) {
    void offerDesktopMode({ filePath: extractFilePathFromArgs(commandLine) || null });
    return;
  }

  if (commandLine.length >= 2) {
    const filePath = extractFilePathFromArgs(commandLine);
    if (filePath) {
      console.log('[Main] Second instance opened with file:', filePath);
      if (mainWindow && !mainWindow.isDestroyed()) {
        handleFileOpen(filePath, mainWindow);
      }
    }
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

if (!hasLock) {
  process.exit(0);
}

initFileLogging({ sessionId: backendAppSessionId });
registerLyricVideoMediaScheme();

if (process.platform === 'win32' && process.argv.length >= 2) {
  const filePath = extractFilePathFromArgs(process.argv);
  if (filePath) {
    setPendingFile(filePath);
    console.log('[Main] App launched with file (Windows):', filePath);
  }
}

const getMainWindow = () => mainWindow;
initModalBridge(getMainWindow);

menuAPI = makeMenuAPI({
  getMainWindow,
  createWindow: (route) => {
    const win = createWindow(route);
    if (route === '/') mainWindow = win;
    return win;
  },
  checkForUpdates,
  showInAppModal: requestRendererModal,
});

registerIpcHandlers({
  getMainWindow,
  openInAppBrowser,
  updateDarkModeMenu: menuAPI.updateDarkModeMenu,
  updateUndoRedoState: menuAPI.updateUndoRedoState,
  checkForUpdates,
  requestRendererModal,
  syncBackendParsingConfig,
  syncBackendSongCreditsConfig,
  prepareForAppDataReset: performCleanup,
});
registerInAppBrowserIpc();

setBackendMessageHandler(async (message) => {
  if (message?.type === 'security-admin-key') {
    return { success: setAdminKeyFromBackend(message.adminKey) };
  }

  if (message?.type === 'output-presence') {
    return { success: updateNetworkOutputPresence(message) };
  }

  if (message?.type === 'storage-write-failed') {
    requestRendererModal({
      title: 'Storage is full',
      description: message.error || 'LyricDisplay cannot save changes because the drive containing its data folder is full.',
      body: 'The current session can continue in memory, but new changes may be lost when the app closes. Free some disk space, then make another change to retry saving.',
      variant: 'error',
      dedupeKey: 'user-data-storage-full',
      dismissible: true,
      actions: [{ label: 'Dismiss', value: 'dismiss', variant: 'outline' }],
    }, {
      fallback: () => nativeDialog.showMessageBox({
        type: 'error',
        title: 'Storage is full',
        message: message.error || 'LyricDisplay cannot save changes because the drive is full.',
        detail: 'Free some disk space before closing LyricDisplay to avoid losing current-session changes.',
      }),
    }).catch((error) => {
      console.error('[Storage] Failed to show storage capacity alert:', error);
    });
    return { success: true };
  }

  if (message?.type === 'switch-to-desktop-mode') {
    if (isHeadlessMode) {
      console.log('[Main] Desktop mode relaunch requested from Dock Mode');
      setTimeout(() => { void switchToDesktopMode(); }, 1000);
      return { success: true };
    }

    const win = openMainWindow();
    forceShowMainWindow(win);
    return {
      success: startupInProgress || Boolean(win && !win.isDestroyed()),
    };
  }

  if (message?.type === 'switch-to-dock-mode') {
    confirmHeadlessRelaunchFromProtocol();
  }

  if (message?.type === 'save-dock-song') {
    const saved = await saveSongWithoutOverwriting({
      ...message.song,
      directoryPath: getSongLibraryFolderPath(),
    });
    return { success: true, data: { fileName: saved.fileName } };
  }

  if (message?.type === 'quit-app') {
    console.log('[Main] Quit requested from app control');
    setTimeout(() => {
      app.isQuitting = true;
      app.quit();
    }, 250);
    return { success: true };
  }
});

setBackendStatusHandler((status) => {
  if (status?.state !== 'failed') return;

  if (isHeadlessMode) {
    nativeDialog.showMessageBox({
      type: 'error',
      title: 'LyricDisplay Dock Mode',
      message: 'LyricDisplay stopped working and could not recover.',
      detail: 'The OBS dock and lyric displays are disconnected until LyricDisplay restarts.',
      buttons: ['Restart Dock Mode', 'Quit'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    }).then(async ({ response }) => {
      if (response === 0 && (await relaunchInObsDockHeadlessMode()).success) return;
      app.isQuitting = true;
      app.quit();
    }).catch((error) => {
      console.error('[Backend] Failed to show the Dock Mode recovery prompt:', error);
    });
    return;
  }

  requestRendererModal({
    title: 'Backend service stopped',
    description: 'LyricDisplay could not recover its local backend after repeated attempts. Browser Sources and control synchronization may now be stale.',
    body: `Reason: ${status.reason || 'unknown'} · Attempts: ${status.attempts || 0}/${status.maxAttempts || 0}`,
    variant: 'error',
    dedupeKey: 'backend-restart-exhausted',
    dismissible: true,
    actions: [
      { label: 'Dismiss', value: 'dismiss', variant: 'outline' },
      { label: 'Restart LyricDisplay', value: 'restart', variant: 'destructive', autoFocus: true },
    ],
  }, {
    timeout: false,
    fallback: () => ({ dismissed: true }),
  }).then((result) => {
    if (result?.data !== 'restart') return;
    app.relaunch();
    app.isQuitting = true;
    app.quit();
  }).catch((error) => {
    console.error('[Backend] Failed to show restart exhaustion alert:', error);
  });
});

app.whenReady().then(async () => {
  const appDataResetResult = getAppDataResetResult();
  if (appDataResetResult?.requested && appDataResetResult.error) {
    await nativeDialog.showMessageBox({
      type: 'error',
      title: 'LyricDisplay Reset Failed',
      message: 'LyricDisplay could not clear its user-data folder.',
      detail: appDataResetResult.error,
    });
  }

  try { Menu.setApplicationMenu(null); } catch { }
  if (!isHeadlessMode) {
    createLoadingWindow();
  }

  mainWindow = await performStartupSequence({
    menuAPI,
    requestRendererModal,
    handleDisplayChange: (changeType, display) =>
      handleDisplayChange(changeType, display, requestRendererModal),
    headless: isHeadlessMode
  });
  finishStartup();

  if (!app.isQuitting) refreshObsDockLauncher();

  if (mainWindow) {
    attachMainWindowLifecycle(mainWindow);
    startNetworkAddressMonitor({ requestRendererModal });
  }

  const migratedShortcuts = migrateLegacyWindowsShortcuts();
  if (migratedShortcuts.length > 0) {
    console.log('[AppIdentity] Updated legacy Windows shortcut identity:', migratedShortcuts);
  }

  if (app.isPackaged && (mainWindow || isHeadlessMode) && !app.isQuitting) {
    void recordSuccessfulAppLaunch({
      enabled: userPreferences.getPreference('advanced.shareAnonymousUsageData') ?? false,
    });
  }

  if (isHeadlessMode || userPreferences.getPreference('general.minimizeToTray')) {
    createAppTray({
      isHeadlessMode,
      openMainWindow: isHeadlessMode ? () => { void switchToDesktopMode(); } : openMainWindow,
      quitApp: () => {
        app.isQuitting = true;
        app.quit();
      },
    });
  }

  if (initialProtocolUrl && getProtocolAction(initialProtocolUrl) !== 'start-headless') {
    handleProtocolLaunch(initialProtocolUrl);
  }

  app.on('activate', function () {
    if (isHeadlessMode) {
      void offerDesktopMode();
    } else if (BrowserWindow.getAllWindows().length === 0) {
      openMainWindow();
    }
  });
});

app.on('open-url', (event, url) => {
  event.preventDefault();
  handleProtocolLaunch(url);
});

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  console.log('[Main] macOS open-file event:', filePath);

  if (isHeadlessMode) {
    void offerDesktopMode({ filePath });
  } else if (mainWindow && !mainWindow.isDestroyed()) {
    handleFileOpen(filePath, mainWindow);
  } else {
    setPendingFile(filePath);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !isHeadlessMode) {
    performCleanup();
    app.quit();
  }
});

let quitLogsFlushed = false;
app.on('before-quit', (event) => {
  app.isQuitting = true;
  if (!quitLogsFlushed) {
    event.preventDefault();
    performCleanup();
    void Promise.all([destroyAppTray(), flushFileLogs()]).finally(() => {
      quitLogsFlushed = true;
      app.quit();
    });
  }
});

app.on('will-quit', () => {
  stopNetworkAddressMonitor();
  destroyAppTray();
  performCleanup();
});
