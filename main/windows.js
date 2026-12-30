import { app, BrowserWindow, nativeTheme, screen, shell } from 'electron';
import path from 'path';
import { getLanguage, t, translateMessage } from '../shared/i18n.js';
import { isDev, resolveProductionPath, appRoot } from './paths.js';
import { getLogPaths, writeLog } from './logging.js';
import { requestRendererModal } from './modalBridge.js';
import { isTrustedAppRendererUrl, normalizeBrowserUrl } from './ipc/senderValidation.js';
import { getBackendPort } from './backend.js';
import { getSavedWindowZoom } from './themePreferences.js';
import {
  getWindowPreloadRole,
  getWindowProfileKey,
  getWindowSizeProfile,
  isTimeDisplayRoute,
  resolveWindowBackgroundColor,
  resolveWindowBoundsForWorkArea,
  shouldDisableBackgroundThrottling,
} from './windowSecurity.js';

const MEMORY_LOG_INTERVAL_MS = 60_000;
// A congested renderer still answers within a few seconds; a short timeout dropped exactly the
// samples that would have explained the congestion.
const RENDERER_SNAPSHOT_TIMEOUT_MS = 4_000;
const MEMORY_PRESSURE_PRIVATE_KB = 1.5 * 1024 * 1024;
const RECOVERY_WINDOW_MS = 5 * 60_000;
const MAX_RECOVERY_ATTEMPTS = 3;
const RECOVERABLE_RENDERER_REASONS = new Set(['crashed', 'killed', 'oom']);

function getUsableWebContents(win) {
  if (!win || win.isDestroyed()) return null;
  const webContents = win.webContents;
  if (!webContents || webContents.isDestroyed()) return null;
  if (typeof webContents.isCrashed === 'function' && webContents.isCrashed()) return null;
  return webContents;
}

function attachWindowStateEvents(win) {
  const sendState = () => {
    try {
      const webContents = getUsableWebContents(win);
      if (webContents) {
        webContents.send('window-state', {
          isMaximized: win.isMaximized(),
          isFullScreen: win.isFullScreen(),
          isFocused: win.isFocused()
        });
      }
    } catch { }
  };

  ['ready-to-show', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'focus', 'blur', 'resized'].forEach(evt => {
    win.on(evt, sendState);
  });

  sendState();
}

function normalizeConsoleMessage(levelOrDetails, message, line, sourceId) {
  if (levelOrDetails && typeof levelOrDetails === 'object') {
    return {
      level: levelOrDetails.level,
      message: levelOrDetails.message,
      line: levelOrDetails.lineNumber ?? levelOrDetails.line ?? 0,
      sourceId: levelOrDetails.sourceId,
    };
  }

  return {
    level: levelOrDetails,
    message,
    line: line ?? 0,
    sourceId,
  };
}

function isWarnOrErrorLevel(level) {
  if (typeof level === 'number') return level >= 2;
  const normalized = String(level || '').toLowerCase();
  return normalized === 'warn' || normalized === 'warning' || normalized === 'error';
}

function getConsoleLevelName(level) {
  if (typeof level === 'number') {
    const levelNames = ['VERBOSE', 'INFO', 'WARN', 'ERROR'];
    return levelNames[level] || `LEVEL_${level}`;
  }
  return String(level || 'INFO').toUpperCase();
}

function withTimeout(promise, timeoutMs, fallback) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), timeoutMs);
      timer.unref?.();
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function getRendererRuntimeSnapshot(webContents) {
  if (!webContents || webContents.isDestroyed()) return null;

  try {
    return await withTimeout(
      webContents.executeJavaScript(`(() => {
        const storageSize = (storage) => {
          try {
            let total = 0;
            for (let index = 0; index < storage.length; index += 1) {
              const key = storage.key(index);
              const value = storage.getItem(key);
              total += String(key || '').length + String(value || '').length;
            }
            return total;
          } catch {
            return null;
          }
        };

        const memory = performance && performance.memory ? {
          jsHeapSizeLimit: performance.memory.jsHeapSizeLimit,
          totalJSHeapSize: performance.memory.totalJSHeapSize,
          usedJSHeapSize: performance.memory.usedJSHeapSize,
        } : null;

        let runtime = null;
        try {
          runtime = typeof window.__lyricDisplayRuntimeDiagnostics === 'function'
            ? window.__lyricDisplayRuntimeDiagnostics()
            : null;
        } catch {
          runtime = null;
        }

        return {
          url: location.href,
          visibilityState: document.visibilityState,
          hidden: document.hidden,
          memory,
          localStorageBytes: storageSize(localStorage),
          sessionStorageBytes: storageSize(sessionStorage),
          runtime,
        };
      })()`, true),
      RENDERER_SNAPSHOT_TIMEOUT_MS,
      { timedOut: true }
    );
  } catch (err) {
    return { error: err?.message || String(err) };
  }
}

function shouldRecoverRenderer(route, projection, details) {
  if (!RECOVERABLE_RENDERER_REASONS.has(details?.reason)) return false;
  if (projection) return true;
  const isControlRoute = route === '/' || route.startsWith('/new-song') || route.startsWith('/timer-control') || route.startsWith('/obs-setup');
  return isControlRoute;
}

function showProjectionRecoveryAlert(win, route, details, attemptCount) {
  if (win.__projectionRecoveryAlertPending) return;
  win.__projectionRecoveryAlertPending = true;

  requestRendererModal({
    title: 'Projection output stopped',
    description: `The ${route || 'projection'} renderer crashed repeatedly and automatic recovery was paused to prevent a crash loop. The projected output may be frozen or blank.`,
    body: `Reason: ${details?.reason || 'unknown'} · Exit code: ${details?.exitCode ?? 'unknown'} · ${attemptCount} recovery attempts`,
    variant: 'error',
    dedupeKey: `projection-recovery:${route || 'unknown'}`,
    dismissible: true,
    actions: [
      { label: 'Dismiss', value: 'dismiss', variant: 'outline' },
      { label: 'Retry Projection', value: 'retry', variant: 'destructive', autoFocus: true },
    ],
  }, {
    timeout: false,
    fallback: () => ({ dismissed: true }),
  }).then((result) => {
    if (result?.data !== 'retry' || !win || win.isDestroyed()) return;
    win.__rendererRecoveryAttempts = [];
    try {
      win.reload();
    } catch (error) {
      console.error('[Window] Failed to retry projection renderer:', route, error);
    }
  }).catch((error) => {
    console.error('[Window] Failed to show projection recovery alert:', route, error);
  }).finally(() => {
    if (win && !win.isDestroyed()) {
      win.__projectionRecoveryAlertPending = false;
    }
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function recordRendererRecoveryAttempt(win) {
  const now = Date.now();
  const attempts = Array.isArray(win.__rendererRecoveryAttempts)
    ? win.__rendererRecoveryAttempts.filter((timestamp) => now - timestamp < RECOVERY_WINDOW_MS)
    : [];

  if (attempts.length >= MAX_RECOVERY_ATTEMPTS) {
    win.__rendererRecoveryAttempts = attempts;
    return { allowed: false, attempts };
  }

  attempts.push(now);
  win.__rendererRecoveryAttempts = attempts;
  return { allowed: true, attempts };
}

function showRendererRecoveryFallback(parent, route, details, attemptCount) {
  if (parent.__rendererRecoveryFallback && !parent.__rendererRecoveryFallback.isDestroyed()) {
    try {
      parent.__rendererRecoveryFallback.focus();
    } catch {
    }
    return;
  }

  const { logFilePath, logDir } = getLogPaths();
  const fallback = new BrowserWindow({
    width: 560,
    height: 360,
    minWidth: 460,
    minHeight: 300,
    title: t('LyricDisplay Recovery'),
    parent: parent && !parent.isDestroyed() ? parent : undefined,
    modal: false,
    autoHideMenuBar: true,
    backgroundColor: '#18181b',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  parent.__rendererRecoveryFallback = fallback;
  fallback.on('closed', () => {
    if (parent && !parent.isDestroyed()) {
      parent.__rendererRecoveryFallback = null;
    }
  });

  const unknown = t('unknown');
  const html = `<!doctype html>
<html lang="${getLanguage()}">
<head>
  <meta charset="utf-8">
  <title>${t('LyricDisplay Recovery')}</title>
  <style>
    body {
      margin: 0;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #111827;
      color: #f9fafb;
      line-height: 1.5;
    }
    main {
      padding: 28px;
    }
    h1 {
      margin: 0 0 12px;
      font-size: 20px;
      font-weight: 700;
    }
    p {
      margin: 0 0 12px;
      color: #d1d5db;
      font-size: 14px;
    }
    .meta {
      margin-top: 18px;
      padding: 12px;
      border: 1px solid #374151;
      background: #1f2937;
      border-radius: 8px;
      font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace;
      font-size: 12px;
      color: #e5e7eb;
      overflow-wrap: anywhere;
    }
    strong {
      color: #ffffff;
    }
  </style>
</head>
<body>
  <main>
    <h1>${t('LyricDisplay stopped auto-reloading this window')}</h1>
    <p>${t('The {0} window crashed repeatedly, so LyricDisplay stopped reloading it automatically.', [`<strong>${escapeHtml(route || unknown)}</strong>`])}</p>
    <p>${t('This can happen under severe memory or GPU pressure. If OBS, capture devices, or recording are active, reduce the load or restart LyricDisplay before continuing.')}</p>
    <p>${t('The timer and projection windows may still be running.')}</p>
    <div class="meta">
      ${t('Reason: {0}', [escapeHtml(details?.reason || unknown)])}<br>
      ${t('Exit code: {0}', [escapeHtml(details?.exitCode ?? unknown)])}<br>
      ${t('Reload attempts: {0} in {1} minutes', [escapeHtml(attemptCount), Math.round(RECOVERY_WINDOW_MS / 60000)])}<br>
      ${t('Log: {0}', [escapeHtml(logFilePath || logDir || unknown)])}
    </div>
  </main>
</body>
</html>`;

  fallback.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

function attachRendererDiagnostics(win, route, { projection = false } = {}) {
  const describeWindow = () => {
    try {
      return `${win.getTitle?.() || 'Untitled'} (${route || win.webContents.getURL?.() || 'unknown route'})`;
    } catch {
      return route || 'unknown route';
    }
  };

  win.webContents.on('render-process-gone', (_event, details) => {
    console.error('[Window] Renderer process gone:', describeWindow(), details);
    if (!shouldRecoverRenderer(route, projection, details) || win.__rendererRecoveryPending) {
      return;
    }

    const recovery = recordRendererRecoveryAttempt(win);
    if (!recovery.allowed) {
      writeLog('WINDOW_RECOVERY_LIMIT', describeWindow(), {
        route,
        details,
        attempts: recovery.attempts.length,
        windowMs: RECOVERY_WINDOW_MS,
      });
      if (projection) {
        showProjectionRecoveryAlert(win, route, details, recovery.attempts.length);
      } else {
        showRendererRecoveryFallback(win, route, details, recovery.attempts.length);
      }
      return;
    }

    win.__rendererRecoveryPending = true;
    const timer = setTimeout(() => {
      win.__rendererRecoveryPending = false;
      if (!win || win.isDestroyed()) return;
      try {
        console.warn('[Window] Reloading renderer after process exit:', describeWindow(), {
          ...details,
          attempt: recovery.attempts.length,
          maxAttempts: MAX_RECOVERY_ATTEMPTS,
          windowMs: RECOVERY_WINDOW_MS,
        });
        win.reload();
      } catch (err) {
        console.error('[Window] Failed to reload renderer after process exit:', describeWindow(), err);
      }
    }, 1000);
    timer.unref?.();
  });

  win.webContents.on('console-message', (event) => {
    const details = normalizeConsoleMessage(event);
    if (!isWarnOrErrorLevel(details.level) && !isDev) return;
    const levelName = getConsoleLevelName(details.level);
    writeLog(`RENDERER_${levelName}`, describeWindow(), `${details.sourceId || 'unknown'}:${details.line || 0}`, details.message);
  });

  win.on('unresponsive', () => {
    console.warn('[Window] Renderer became unresponsive:', describeWindow());
  });

  win.on('responsive', () => {
    console.log('[Window] Renderer became responsive:', describeWindow());
  });

  let memoryCapturePending = false;
  const memoryPressureLoggedPids = new Set();
  const logMemory = async (reason) => {
    if (memoryCapturePending) return;
    const webContents = getUsableWebContents(win);
    if (!webContents || typeof webContents.getOSProcessId !== 'function') return;
    memoryCapturePending = true;
    try {
      const pid = webContents.getOSProcessId();
      const metric = app.getAppMetrics().find((item) => item.pid === pid);
      const renderer = await getRendererRuntimeSnapshot(webContents);
      const privateBytes = metric?.memory?.privateBytes;
      if (
        Number.isFinite(privateBytes) &&
        privateBytes >= MEMORY_PRESSURE_PRIVATE_KB &&
        !memoryPressureLoggedPids.has(pid)
      ) {
        memoryPressureLoggedPids.add(pid);
        writeLog('WINDOW_MEMORY_PRESSURE', describeWindow(), {
          pid,
          privateBytes,
          thresholdPrivateBytes: MEMORY_PRESSURE_PRIVATE_KB,
          route,
          reason,
          renderer,
        });
      }
      writeLog('WINDOW_MEMORY', describeWindow(), reason, {
        pid,
        type: metric?.type || null,
        cpuPercent: metric?.cpu?.percentCPUUsage ?? null,
        memory: metric?.memory || null,
        renderer,
      });
    } catch (err) {
      if (!win.isDestroyed()) {
        writeLog('WINDOW_MEMORY_ERROR', describeWindow(), reason, err);
      }
    } finally {
      memoryCapturePending = false;
    }
  };

  win.webContents.on('did-finish-load', () => {
    logMemory('did-finish-load');
  });

  const memoryTimer = setInterval(() => {
    logMemory('interval');
  }, MEMORY_LOG_INTERVAL_MS);
  memoryTimer.unref?.();

  win.on('closed', () => {
    clearInterval(memoryTimer);
  });
}

// The main window opens on the primary display. Other control windows open on the display of
// the window that asked for them, so a timer opened from the control panel lands beside it. The
// cursor is never used: during a service it may be resting on the projector.
function resolveControlWindowWorkArea(route) {
  try {
    const anchor = route === '/' ? null : BrowserWindow.getFocusedWindow();
    if (anchor && !anchor.isDestroyed()) {
      return screen.getDisplayMatching(anchor.getBounds()).workArea;
    }
    return screen.getPrimaryDisplay().workArea;
  } catch {
    return null;
  }
}

function resolveInitialWindowBounds(route, { projection, width, height, minWidth, minHeight }) {
  const fallback = { width, height, minWidth, minHeight };
  if (projection) return fallback;
  const profile = getWindowSizeProfile(route);
  if (!profile) return fallback;
  const workArea = resolveControlWindowWorkArea(route);
  if (workArea) return resolveWindowBoundsForWorkArea(workArea, profile);
  const { width: baseWidth, height: baseHeight, minWidth: baseMinWidth, minHeight: baseMinHeight } = profile;
  return { width: baseWidth, height: baseHeight, minWidth: baseMinWidth, minHeight: baseMinHeight };
}

export function createWindow(route = '/', options = {}) {
  const {
    projection = false,
    backgroundColor,
    width: requestedWidth = 1280,
    height: requestedHeight = 760,
    minWidth: requestedMinWidth = 1000,
    minHeight: requestedMinHeight = 650,
    title = null,
    projectionFocusable = false,
    deferShow = false,
  } = options;
  const initialBounds = resolveInitialWindowBounds(route, {
    projection,
    width: requestedWidth,
    height: requestedHeight,
    minWidth: requestedMinWidth,
    minHeight: requestedMinHeight,
  });
  const isTimerControlWindow = route.startsWith('/timer-control');
  const isTimeDisplayWindow = isTimeDisplayRoute(route);
  const isObsSetupWindow = route.startsWith('/obs-setup');
  const preloadRole = getWindowPreloadRole(route);
  const isControlWindow = route === '/' || route.startsWith('/new-song') || isTimerControlWindow || isObsSetupWindow;
  const windowTitle = title || (isTimerControlWindow ? 'LyricDisplay Timer' : isObsSetupWindow ? 'LyricDisplay OBS Source Creator' : 'LyricDisplay');
  const defaultBackground = resolveWindowBackgroundColor(route, {
    projection,
    backgroundColor,
    development: isDev,
    darkMode: nativeTheme.shouldUseDarkColors,
  });

  const win = new BrowserWindow({
    ...initialBounds,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: preloadRole === 'none'
        ? undefined
        : (preloadRole === 'passive'
          ? resolveProductionPath('preloads', 'passive.cjs')
          : resolveProductionPath('preload.js')),
      backgroundThrottling: shouldDisableBackgroundThrottling(route, { projection }) ? false : true,
      spellcheck: projection || isTimeDisplayWindow ? false : true,
    },
    show: false,
    icon: path.join(appRoot, 'public', 'favicon.ico'),
    frame: projection ? false : (isControlWindow ? false : true),
    transparent: false,
    backgroundColor: defaultBackground,
    titleBarStyle: isControlWindow && process.platform === 'darwin' ? 'hiddenInset' : 'default',
    thickFrame: true,
    autoHideMenuBar: true,
    skipTaskbar: projection,
    focusable: projection ? Boolean(projectionFocusable) : true,
    movable: projection ? false : true,
    resizable: projection ? false : true,
    title: translateMessage(windowTitle),
  });

  if (isControlWindow) {
    attachWindowStateEvents(win);
  }
  attachRendererDiagnostics(win, route, { projection });

  // Every window loads from the same origin and Chromium shares zoom per origin, so each window
  // zooms on its own: zooming the control panel must never resize an output on the projector.
  // Control windows reopen at the zoom last chosen for their type.
  const zoomProfileKey = projection ? null : getWindowProfileKey(route);
  win.__zoomProfileKey = zoomProfileKey;
  try { win.webContents.setZoomMode('isolated'); } catch { }
  if (zoomProfileKey) {
    win.webContents.on('did-navigate', () => {
      const savedZoom = getSavedWindowZoom(zoomProfileKey);
      try {
        if (Math.abs(win.webContents.getZoomFactor() - savedZoom) > 0.001) {
          win.webContents.setZoomFactor(savedZoom);
        }
      } catch { }
    });
  }

  if (projection) {
    try {
      win.setMenuBarVisibility(false);
      win.setAlwaysOnTop(false);
      if (projectionFocusable) {
        win.setIgnoreMouseEvents(false);
      } else {
        win.setIgnoreMouseEvents(true, { forward: true });
      }
      win.setVisibleOnAllWorkspaces(false, { visibleOnFullScreen: true });
      win.setFullScreenable(true);
      win.setFocusable(Boolean(projectionFocusable));
    } catch { }
  }

  win.once('ready-to-show', () => {
    if (deferShow) return;

    setTimeout(() => {
      try {
        if (projection && typeof win.showInactive === 'function') {
          win.showInactive();
        } else {
          win.show();
        }
      } catch { }
    }, 100);
  });

  const senderValidationOptions = {
    development: isDev,
    backendPort: getBackendPort(),
  };

  win.webContents.on('will-navigate', (event, url) => {
    if (isTrustedAppRendererUrl(url, senderValidationOptions)) return;
    event.preventDefault();
    try { shell.openExternal(normalizeBrowserUrl(url)); } catch (error) {
      console.warn('Blocked renderer navigation:', url, error.message);
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    try { shell.openExternal(normalizeBrowserUrl(url)); } catch (e) { console.error('Failed to open external URL:', url, e); }
    return { action: 'deny' };
  });

  if (isDev && route === '/') {
    win.webContents.once('did-finish-load', () => {
      try { win.webContents.openDevTools({ mode: 'detach' }); } catch { }
    });
  }

  if (isDev) {
    win.loadURL(`http://localhost:5173${route}`);
  } else {
    const baseUrl = `http://127.0.0.1:${getBackendPort()}`;
    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
      console.error('Failed to load:', errorCode, errorDescription, validatedURL);
      setTimeout(() => {
        console.log('Retrying load...');
        try { win.loadURL(`${baseUrl}${route}`); } catch { }
      }, 1000);
    });
    win.loadURL(`${baseUrl}${route}`);
  }

  return win;
}
