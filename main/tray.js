import { app, Menu, nativeImage, Tray } from 'electron';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { appRoot } from './paths.js';
import { createTrayOutputReader } from './obsDockRuntime.js';
import { t } from '../shared/i18n.js';

let appTray = null;
let appTrayMenu = null;
let windowsTrayHostProcess = null;
let trayHostRestartTimer = null;
let trayHostFailures = 0;
let trayStopped = false;

const getTrayText = (isHeadlessMode) => (isHeadlessMode
  ? { tooltip: t('LyricDisplay Dock Mode'), open: t('Open LyricDisplay Desktop'), quit: t('Quit LyricDisplay Dock Mode') }
  : { tooltip: 'LyricDisplay', open: t('Open LyricDisplay'), quit: t('Quit LyricDisplay') });

const MAX_TRAY_HOST_FAILURES = 3;
const TRAY_HOST_RESTART_DELAY_MS = 2000;
const TRAY_HOST_STABLE_MS = 60_000;
const TRAY_HOST_STOP_LIMIT_MS = 1000;

function getTrayIconCandidates() {
  const executableDir = path.dirname(process.execPath);
  const resourcesPath = process.resourcesPath || appRoot;
  const extension = process.platform === 'win32' ? 'ico' : 'png';

  return [
    path.join(appRoot, 'public', `favicon.${extension}`),
    path.join(resourcesPath, 'app.asar', 'public', `favicon.${extension}`),
    path.join(executableDir, 'LyricDisplay-icon.ico'),
    path.join(executableDir, 'LyricDisplay-icon.png'),
    path.join(appRoot, 'public', 'LyricDisplay-icon.png'),
    path.join(resourcesPath, 'app.asar', 'public', 'LyricDisplay-icon.png'),
  ];
}

function createTrayIcon() {
  let image = nativeImage.createEmpty();
  let selectedPath = null;

  for (const candidate of getTrayIconCandidates()) {
    image = nativeImage.createFromPath(candidate);
    if (!image.isEmpty()) {
      selectedPath = candidate;
      break;
    }
  }

  if (image.isEmpty()) {
    console.warn('[Tray] Failed to load tray icon from known paths');
  } else {
    console.log('[Tray] Loaded tray icon:', selectedPath);
  }

  if (process.platform === 'darwin' && !image.isEmpty()) {
    image.setTemplateImage(true);
  }

  if (process.platform === 'win32' && !image.isEmpty()) {
    return image.resize({ width: 16, height: 16 });
  }

  return image;
}

function logTrayEvent(eventName, isHeadlessMode, bounds) {
  console.log('[Tray] Tray event:', eventName, {
    isHeadlessMode,
    bounds: bounds && Number.isFinite(bounds.x)
    ? {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    }
    : null,
  });
}

function getWindowsTrayHostSourcePath() {
  return path.join(appRoot, 'main', 'windowsTrayHost.ps1');
}

function getWindowsTrayHostRuntimePath() {
  return path.join(app.getPath('userData'), 'windowsTrayHost.ps1');
}

function getWindowsPowerShellPath() {
  const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  const candidate = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return fs.existsSync(candidate) ? candidate : 'powershell.exe';
}

function prepareWindowsTrayHostScript() {
  const sourcePath = getWindowsTrayHostSourcePath();
  const runtimePath = getWindowsTrayHostRuntimePath();
  const script = fs.readFileSync(sourcePath, 'utf8');
  fs.mkdirSync(path.dirname(runtimePath), { recursive: true });
  fs.writeFileSync(runtimePath, script, 'utf8');
  return runtimePath;
}

function stopWindowsTrayHost() {
  clearTimeout(trayHostRestartTimer);
  trayHostRestartTimer = null;
  const child = windowsTrayHostProcess;
  windowsTrayHostProcess = null;
  if (!child || child.exitCode !== null) return Promise.resolve();

  // Closing its input lets the helper remove its icon; killing it leaves a dead icon behind.
  return new Promise((resolve) => {
    const limit = setTimeout(() => {
      try { child.kill(); } catch { }
      resolve();
    }, TRAY_HOST_STOP_LIMIT_MS);
    child.once('exit', () => {
      clearTimeout(limit);
      resolve();
    });
    try { child.stdin?.end(); } catch { }
  });
}

function handleTrayHostFailure(options, reason) {
  if (trayStopped) return;
  trayHostFailures += 1;
  console.warn('[Tray] Windows tray helper stopped', { reason, failures: trayHostFailures });

  if (trayHostFailures >= MAX_TRAY_HOST_FAILURES) {
    // PowerShell can be blocked by policy. Dock Mode has no window, so it must keep some tray icon.
    console.warn('[Tray] Using the built-in tray icon instead');
    createElectronTray(options);
    return;
  }

  clearTimeout(trayHostRestartTimer);
  trayHostRestartTimer = setTimeout(() => startWindowsTrayHost(options), TRAY_HOST_RESTART_DELAY_MS);
}

function startWindowsTrayHost(options) {
  if (trayStopped || windowsTrayHostProcess) return;
  const { isHeadlessMode, openMainWindow, quitApp } = options;

  const text = getTrayText(isHeadlessMode);

  let child;
  try {
    child = spawn(getWindowsPowerShellPath(), [
      '-NoProfile',
      '-ExecutionPolicy', 'Bypass',
      '-STA',
      '-WindowStyle', 'Hidden',
      '-File', prepareWindowsTrayHostScript(),
      '-ParentPid', String(process.pid),
      '-ExePath', process.execPath,
      '-Tooltip', text.tooltip,
      '-OpenLabel', text.open,
      '-QuitLabel', text.quit,
      '-Mode', isHeadlessMode ? 'dock' : 'desktop',
    ], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (error) {
    handleTrayHostFailure(options, error?.message || 'could not start');
    return;
  }

  windowsTrayHostProcess = child;
  let stableTimer = null;
  let ended = false;
  const handleEnd = (reason) => {
    if (ended) return;
    ended = true;
    clearTimeout(stableTimer);
    if (windowsTrayHostProcess !== child) return;
    windowsTrayHostProcess = null;
    handleTrayHostFailure(options, reason);
  };

  child.stdin?.on('error', () => { });
  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', createTrayOutputReader({
    onCommand: (command) => {
      console.log('[Tray] Tray command received:', command, { isHeadlessMode });
      if (command === 'ready') {
        stableTimer = setTimeout(() => { trayHostFailures = 0; }, TRAY_HOST_STABLE_MS);
        stableTimer.unref?.();
      } else if (command === 'open') {
        openMainWindow?.();
      } else if (command === 'quit') {
        quitApp?.();
      }
    },
    onText: (text) => console.log('[TrayHost]', text),
  }));
  child.stderr?.on('data', (chunk) => {
    const text = chunk.toString().trim();
    if (text) console.warn('[TrayHost]', text);
  });
  child.on('error', (error) => handleEnd(error?.message || 'could not start'));
  child.on('exit', (code, signal) => handleEnd(`exit code ${code}, signal ${signal}`));
  console.log('[Tray] Windows native tray host started', { pid: child.pid });
}

export function createAppTray({
  isHeadlessMode = false,
  openMainWindow,
  quitApp,
} = {}) {
  const options = { isHeadlessMode, openMainWindow, quitApp };
  trayStopped = false;
  if (process.platform === 'win32') {
    startWindowsTrayHost(options);
    return;
  }
  createElectronTray(options);
}

function createElectronTray({ isHeadlessMode, openMainWindow, quitApp }) {
  if (appTray) return;

  const text = getTrayText(isHeadlessMode);
  const icon = createTrayIcon();
  appTray = new Tray(icon);
  appTray.setToolTip(text.tooltip);

  console.log('[Tray] Creating tray', { isHeadlessMode });

  const showMainWindow = () => {
    console.log(isHeadlessMode ? '[Tray] Open LyricDisplay desktop requested' : '[Tray] Open LyricDisplay requested');
    if (typeof openMainWindow === 'function') {
      openMainWindow();
    }
  };

  const handleQuit = () => {
    console.log(isHeadlessMode ? '[Tray] Quit LyricDisplay Dock Mode requested' : '[Tray] Quit LyricDisplay requested');
    if (typeof quitApp === 'function') {
      quitApp();
      return;
    }
    app.isQuitting = true;
    app.quit();
  };

  appTrayMenu = Menu.buildFromTemplate([
    {
      label: text.open,
      click: showMainWindow,
    },
    { type: 'separator' },
    {
      label: text.quit,
      click: handleQuit,
    },
  ]);

  appTray.setContextMenu(appTrayMenu);
  console.log('[Tray] Native context menu attached');

  appTray.on('right-click', (_event, bounds) => {
    logTrayEvent('right-click', isHeadlessMode, bounds);
  });

  if (isHeadlessMode) {
    // Leaving Dock Mode restarts LyricDisplay and interrupts the displays, so it takes the menu.
    if (process.platform !== 'darwin') {
      appTray.on('click', () => appTray?.popUpContextMenu());
    }
    return;
  }

  for (const eventName of ['click', 'middle-click', 'double-click']) {
    appTray.on(eventName, (_event, bounds) => {
      logTrayEvent(eventName, isHeadlessMode, bounds);
      showMainWindow();
    });
  }
}

/** Remove the tray icon. Resolves once the Windows helper has taken its icon down. */
export function destroyAppTray() {
  trayStopped = true;
  const helperStopped = stopWindowsTrayHost();

  if (appTray) {
    try {
      appTray.setContextMenu(null);
      appTray.destroy();
    } catch {
    }
    appTray = null;
    appTrayMenu = null;
  }
  return helperStopped;
}
