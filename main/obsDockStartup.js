import { app } from 'electron';
import path from 'path';
import { pathToFileURL } from 'url';
import { appRoot, isDev } from './paths.js';
import { backendAppSessionId, getBackendPort, stopBackendAfterSaving } from './backend.js';
import { performCleanup } from './cleanup.js';
import { flushFileLogs } from './logging.js';
import { flushRendererPersistentStorage } from './rendererPersistentStorage.js';
import { destroyAppTray } from './tray.js';
import {
  carrySessionAcrossRelaunch,
  getBundledDockDirectory,
  getDockSignInStartLimitation,
  getPublishedDockDirectory,
  publishDockLauncher,
} from './obsDockRuntime.js';

const OBS_DOCK_LOGIN_ARGS = ['--headless', '--obs-dock'];
const RELAUNCH_CLEANUP_LIMIT_MS = 6000;

let relaunchInProgress = false;

/** Resolve the launcher page OBS should open, refreshing the published copy as it does. */
function getDockFile() {
  if (isDev) {
    return { filePath: path.join(appRoot, 'obs-dock.html'), query: '?mode=dev' };
  }

  const sourceDirectory = getBundledDockDirectory({ execPath: process.execPath });
  try {
    const filePath = publishDockLauncher({
      sourceDirectory,
      targetDirectory: getPublishedDockDirectory({
        execPath: process.execPath,
        userDataPath: app.getPath('userData'),
      }),
      port: getBackendPort(),
    });
    return { filePath, query: '' };
  } catch (error) {
    console.warn('[OBSDockStartup] Failed to publish the dock launcher; using the bundled page:', error);
    return { filePath: path.join(sourceDirectory, 'obs-dock.html'), query: `?port=${getBackendPort()}` };
  }
}

/** Keep the launcher page OBS already points at in step with this version and its port. */
export function refreshObsDockLauncher() {
  if (!isDev) getDockFile();
}

function getRelaunchArgs() {
  if (isDev) {
    return [appRoot, ...OBS_DOCK_LOGIN_ARGS];
  }

  return [...OBS_DOCK_LOGIN_ARGS];
}

function getDesktopRelaunchArgs(filePath) {
  const fileArgs = filePath ? [filePath] : [];
  return isDev ? [appRoot, ...fileArgs] : fileArgs;
}

function clearHeadlessEnvironment() {
  delete process.env.LYRICDISPLAY_HEADLESS;
  delete process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH;
}

export function getObsDockStartupStatus() {
  const limitation = getDockSignInStartLimitation();
  if (limitation) {
    return { success: false, supported: false, enabled: false, error: limitation, args: OBS_DOCK_LOGIN_ARGS };
  }

  try {
    const settings = app.getLoginItemSettings({
      args: OBS_DOCK_LOGIN_ARGS,
    });

    return {
      success: true,
      supported: true,
      // Windows keeps the entry but skips it when it is switched off in Task Manager.
      enabled: Boolean(settings.openAtLogin && (settings.executableWillLaunchAtLogin ?? true)),
      args: OBS_DOCK_LOGIN_ARGS,
    };
  } catch (error) {
    console.warn('[OBSDockStartup] Failed to read login item settings:', error);
    return {
      success: false,
      supported: false,
      enabled: false,
      error: error.message,
      args: OBS_DOCK_LOGIN_ARGS,
    };
  }
}

export function setObsDockStartupEnabled(enabled) {
  if (getDockSignInStartLimitation()) return getObsDockStartupStatus();

  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      args: OBS_DOCK_LOGIN_ARGS,
    });

    return getObsDockStartupStatus();
  } catch (error) {
    console.warn('[OBSDockStartup] Failed to update login item settings:', error);
    return {
      success: false,
      supported: false,
      enabled: false,
      error: error.message,
      args: OBS_DOCK_LOGIN_ARGS,
    };
  }
}

export function getObsDockSetupInfo() {
  const { filePath: dockFilePath, query } = getDockFile();

  return {
    success: true,
    isDev,
    dockFilePath,
    dockFileUrl: `${pathToFileURL(dockFilePath).href}${query}`,
    controllerUrl: isDev
      ? 'http://127.0.0.1:5173/?dock=obs&clientType=obsDock'
      : `http://127.0.0.1:${getBackendPort()}/obs-dock`,
    headlessCommand: isDev
      ? 'npm run electron-dev:headless'
      : `"${process.execPath}" ${OBS_DOCK_LOGIN_ARGS.join(' ')}`,
    relaunchArgs: getRelaunchArgs(),
  };
}

async function relaunchContinuingSession(args, { beforeRelaunch } = {}) {
  // Each app.relaunch() call starts another copy, so a second request must not queue one.
  if (relaunchInProgress) return { success: true };
  relaunchInProgress = true;

  try {
    const storageResult = flushRendererPersistentStorage();
    if (!storageResult.success) {
      relaunchInProgress = false;
      return storageResult;
    }
    carrySessionAcrossRelaunch(backendAppSessionId);
    beforeRelaunch?.();
    app.relaunch({ args });
  } catch (error) {
    relaunchInProgress = false;
    return { success: false, error: error.message };
  }

  // app.exit() skips the quit events that normally stop the backend, NDI and tray.
  app.isQuitting = true;
  try {
    await Promise.race([
      stopBackendAfterSaving().then(() => Promise.all([destroyAppTray(), performCleanup()])),
      new Promise((resolve) => setTimeout(resolve, RELAUNCH_CLEANUP_LIMIT_MS)),
    ]);
    await flushFileLogs();
  } catch (error) {
    console.warn('[OBSDockStartup] Cleanup before relaunch did not finish:', error);
  }
  app.exit(0);
  return { success: true };
}

export async function relaunchInObsDockHeadlessMode() {
  const result = await relaunchContinuingSession(getRelaunchArgs());
  if (!result.success) {
    console.warn('[OBSDockStartup] Failed to relaunch in Dock Mode:', result.error);
  }
  return result;
}

export async function relaunchInDesktopMode({ filePath = null } = {}) {
  const result = await relaunchContinuingSession(getDesktopRelaunchArgs(filePath), {
    beforeRelaunch: clearHeadlessEnvironment,
  });
  if (!result.success) {
    console.warn('[OBSDockStartup] Failed to relaunch LyricDisplay desktop mode:', result.error);
  }
  return result;
}
