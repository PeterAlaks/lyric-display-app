import path from 'path';
import { randomUUID } from 'crypto';
import { fork } from 'child_process';
import { resolveProductionPath } from './paths.js';
import { app } from 'electron';
import { mirrorStreamToLog } from './logging.js';
import {
  DEVELOPMENT_RUNTIME_PROFILE,
  PRODUCTION_RUNTIME_PROFILE,
  RUNTIME_PROFILE_ENV,
  USER_DATA_DIR_ENV,
} from '../shared/runtimeProfile.js';
import {
  BACKEND_INSTANCE_HEADER,
  BACKEND_INSTANCE_TOKEN_ENV,
} from '../shared/backendInstance.js';
import {
  DEFAULT_BACKEND_PORT,
  normalizeBackendPort,
  resolveRuntimeBackendPort,
} from '../shared/backendPort.js';
import * as userPreferences from './userPreferences.js';
import { takeCarriedSessionId } from './obsDockRuntime.js';

let backendProcess = null;
let backendStopRequested = false;
let backendRestartTimer = null;
let lastStartOptions = {};
let backendMessageHandler = null;
let backendStatusHandler = null;
let runtimeBackendPort = null;
export const backendAppSessionId = takeCarriedSessionId() || randomUUID();

const BACKEND_TAIL_LIMIT = 64 * 1024;
const BACKEND_RESTART_WINDOW_MS = 5 * 60_000;
const BACKEND_SOFT_STARTUP_TIMEOUT_MS = 30_000;
const BACKEND_HARD_STARTUP_TIMEOUT_MS = 120_000;
const MAX_BACKEND_RESTARTS = 3;
let backendRestartAttempts = [];

export function getBackendPort() {
  if (runtimeBackendPort === null) {
    runtimeBackendPort = resolveRuntimeBackendPort({
      isPackaged: app.isPackaged,
      configuredPort: userPreferences.getPreference('advanced.serverPort'),
      environmentPort: process.env.PORT,
    });
    process.env.PORT = String(runtimeBackendPort);
  }

  return runtimeBackendPort;
}

export function getBackendPortStatus() {
  const configuredPort = normalizeBackendPort(
    userPreferences.getPreference('advanced.serverPort'),
    DEFAULT_BACKEND_PORT
  );
  const backendPort = getBackendPort();

  return {
    backendPort,
    configuredPort,
    configurable: app.isPackaged,
    pendingRestart: app.isPackaged && configuredPort !== backendPort,
  };
}

function notifyBackendStatus(payload) {
  if (typeof backendStatusHandler !== 'function') return;
  try {
    backendStatusHandler({ timestamp: Date.now(), ...payload });
  } catch (error) {
    console.warn('[Backend] Status handler failed:', error);
  }
}

function appendTail(current, chunk) {
  const next = `${current}${Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)}`;
  return next.length > BACKEND_TAIL_LIMIT ? next.slice(-BACKEND_TAIL_LIMIT) : next;
}

function serializeParsingConfig(config) {
  try {
    return JSON.stringify(config && typeof config === 'object' ? config : {});
  } catch (error) {
    console.warn('[Backend] Failed to serialize lyrics parsing configuration:', error.message);
    return '{}';
  }
}

function getRecentRestartAttempts() {
  const now = Date.now();
  backendRestartAttempts = backendRestartAttempts.filter((timestamp) => now - timestamp < BACKEND_RESTART_WINDOW_MS);
  return backendRestartAttempts;
}

function scheduleBackendRestart(reason) {
  if (backendStopRequested || backendRestartTimer) {
    return;
  }

  const attempts = getRecentRestartAttempts();
  if (attempts.length >= MAX_BACKEND_RESTARTS) {
    console.error('[Backend] Restart limit reached; backend will remain stopped until app restart', {
      reason,
      attempts: attempts.length,
      windowMs: BACKEND_RESTART_WINDOW_MS,
    });
    notifyBackendStatus({
      state: 'failed',
      reason,
      attempts: attempts.length,
      maxAttempts: MAX_BACKEND_RESTARTS,
    });
    return;
  }

  const delayMs = 2000;
  backendRestartAttempts.push(Date.now());
  console.warn('[Backend] Scheduling runtime restart after unexpected exit', {
    reason,
    delayMs,
    attempt: backendRestartAttempts.length,
    maxAttempts: MAX_BACKEND_RESTARTS,
    windowMs: BACKEND_RESTART_WINDOW_MS,
  });
  notifyBackendStatus({
    state: 'restarting',
    reason,
    attempt: backendRestartAttempts.length,
    maxAttempts: MAX_BACKEND_RESTARTS,
    delayMs,
  });

  backendRestartTimer = setTimeout(() => {
    backendRestartTimer = null;
    if (backendStopRequested || backendProcess) {
      return;
    }

    startBackend(lastStartOptions).catch((error) => {
      console.error('[Backend] Runtime restart failed:', error);
      // The process may be hung rather than gone; the next attempt needs its port.
      const failedProcess = backendProcess;
      backendProcess = null;
      try { failedProcess?.kill('SIGKILL'); } catch { }
      // A hung start can outlast the counting window, so keep a run of failures inside it.
      backendRestartAttempts = backendRestartAttempts.map(() => Date.now());
      scheduleBackendRestart(error?.message || 'restart failed');
    });
  }, delayMs);
  backendRestartTimer.unref?.();
}

async function waitForBackendHealth(instanceToken, maxAttempts = 60, intervalMs = 500) {
  let attempts = 0;

  while (attempts < maxAttempts) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2000);
      timeout.unref?.();
      let response;
      try {
        response = await fetch(`http://127.0.0.1:${getBackendPort()}/api/health/ready`, {
          method: 'GET',
          headers: {
            [BACKEND_INSTANCE_HEADER]: instanceToken,
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }

      if (
        response.ok
        && response.headers.get(BACKEND_INSTANCE_HEADER) === instanceToken
      ) {
        const data = await response.json();
        if (data.status === 'ready' && data.serverListening) {
          console.log(`Backend health check passed after ${attempts + 1} attempts`);
          return true;
        }
      }
    } catch (error) {
      console.log(`Health check attempt ${attempts + 1}/${maxAttempts}: ${error.message}`);
    }

    attempts++;
    const jitter = Math.random() * 200;
    await new Promise(resolve => setTimeout(resolve, intervalMs + jitter));
  }

  console.warn(`Backend health check failed after ${maxAttempts} attempts`);
  return false;
}

export function startBackend({
  allowLocalObsDockAuth = false,
  parsingConfig = null,
  songCreditsConfig = null,
} = {}) {
  return new Promise((resolve, reject) => {
    if (backendProcess && !backendProcess.killed) {
      if (parsingConfig) {
        syncBackendParsingConfig(parsingConfig);
      }
      if (songCreditsConfig) {
        syncBackendSongCreditsConfig(songCreditsConfig);
      }
      if (allowLocalObsDockAuth) {
        lastStartOptions = { ...lastStartOptions, allowLocalObsDockAuth: true };
        try {
          backendProcess.send({ type: 'obs-dock-local-auth', enabled: true });
        } catch (error) {
          console.warn('[Backend] Failed to enable LyricDisplay Dock local auth:', error);
        }
      }
      resolve();
      return;
    }

    lastStartOptions = { allowLocalObsDockAuth, parsingConfig, songCreditsConfig };
    backendStopRequested = false;
    if (backendRestartTimer) {
      clearTimeout(backendRestartTimer);
      backendRestartTimer = null;
    }

    const serverPath = resolveProductionPath('server', 'index.js');
    const userDataDir = app.getPath('userData');
    const backendDataDir = path.join(userDataDir, 'backend');
    const backendInstanceToken = randomUUID();
    const backendPort = getBackendPort();

    const child = fork(serverPath, [], {
      // ASAR paths are readable by Electron's Node runtime but cannot be used
      // as a real process working directory. Runtime data already lives under
      // userData, so use that real directory while keeping the server code in ASAR.
      cwd: app.isPackaged ? userDataDir : path.dirname(serverPath),
      env: {
        ...process.env,
        PORT: String(backendPort),
        NODE_ENV: app.isPackaged ? 'production' : 'development',
        [RUNTIME_PROFILE_ENV]: app.isPackaged
          ? PRODUCTION_RUNTIME_PROFILE
          : DEVELOPMENT_RUNTIME_PROFILE,
        LYRICDISPLAY_DATA_DIR: backendDataDir,
        [USER_DATA_DIR_ENV]: userDataDir,
        [BACKEND_INSTANCE_TOKEN_ENV]: backendInstanceToken,
        LYRICDISPLAY_APP_SESSION_ID: backendAppSessionId,
        LYRICDISPLAY_PARSING_CONFIG: serializeParsingConfig(parsingConfig),
        LYRICDISPLAY_CCLI_LICENSE_NUMBER: String(songCreditsConfig?.ccliLicenseNumber || ''),
        LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH: allowLocalObsDockAuth || process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH === '1' ? '1' : ''
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });

    backendProcess = child;

    let stdoutTail = '';
    let stderrTail = '';

    const backendLogContext = { process: 'backend', pid: child.pid, source: 'child-process' };
    mirrorStreamToLog(child.stdout, 'BACKEND', process.stdout, backendLogContext);
    mirrorStreamToLog(child.stderr, 'BACKEND_ERROR', process.stderr, backendLogContext);
    child.stdout?.on('data', (chunk) => {
      stdoutTail = appendTail(stdoutTail, chunk);
    });
    child.stderr?.on('data', (chunk) => {
      stderrTail = appendTail(stderrTail, chunk);
    });

    let isResolved = false;
    let startupSucceeded = false;
    let softStartupTimeout = null;
    let hardStartupTimeout = null;

    const clearStartupTimers = () => {
      if (softStartupTimeout) {
        clearTimeout(softStartupTimeout);
        softStartupTimeout = null;
      }
      if (hardStartupTimeout) {
        clearTimeout(hardStartupTimeout);
        hardStartupTimeout = null;
      }
    };

    const resolveStartup = () => {
      if (isResolved) {
        return false;
      }
      isResolved = true;
      startupSucceeded = true;
      clearStartupTimers();
      notifyBackendStatus({
        state: backendRestartAttempts.length > 0 ? 'recovered' : 'running',
        attempts: backendRestartAttempts.length,
      });
      resolve();
      return true;
    };

    const rejectStartup = (error) => {
      if (isResolved) {
        return false;
      }
      isResolved = true;
      clearStartupTimers();
      reject(error);
      return true;
    };

    softStartupTimeout = setTimeout(async () => {
      if (isResolved) return;

      console.log('Backend process soft timeout, attempting health check...');

      const isHealthy = await waitForBackendHealth(backendInstanceToken, 10, 1000);

      if (isHealthy) {
        console.log('Backend is healthy despite missing ready signal');
        resolveStartup();
      } else {
        console.warn('Backend still not ready after soft timeout; continuing to wait for ready signal');
      }
    }, BACKEND_SOFT_STARTUP_TIMEOUT_MS);

    hardStartupTimeout = setTimeout(async () => {
      if (isResolved) return;

      console.error('Backend startup hard timeout, performing final health check...');

      const isHealthy = await waitForBackendHealth(backendInstanceToken, 10, 1000);

      if (isHealthy) {
        console.log('Backend is healthy after extended startup wait');
        resolveStartup();
      } else {
        console.error('Backend failed to become ready within extended timeout');
        rejectStartup(new Error('Backend startup timeout'));
      }
    }, BACKEND_HARD_STARTUP_TIMEOUT_MS);

    child.on('error', (err) => {
      console.error('Backend process error:', err);
      if (backendProcess === child) {
        backendProcess = null;
      }
      if (!isResolved) {
        rejectStartup(err);
      } else if (startupSucceeded) {
        scheduleBackendRestart(err?.message || 'process error');
      }
    });

    child.on('exit', (code, signal) => {
      if (backendProcess === child) {
        backendProcess = null;
      }
      const unexpectedExit = !backendStopRequested && (
        startupSucceeded
        || (!isResolved && (code !== 0 || signal))
      );
      const exitContext = {
        code,
        signal,
        stopRequested: backendStopRequested,
        stdoutTail: stdoutTail.trim().slice(-4000),
        stderrTail: stderrTail.trim().slice(-4000),
      };

      if (unexpectedExit) {
        console.error('Backend process exited unexpectedly:', exitContext);
      } else {
        console.log(`Backend process exited with code ${code}, signal: ${signal}`);
      }

      if (!isResolved) {
        rejectStartup(new Error(`Backend process exited before ready with code ${code}, signal ${signal}`));
        return;
      }

      if (startupSucceeded && unexpectedExit) {
        scheduleBackendRestart(`exit code ${code}, signal ${signal}`);
      }
    });

    child.on('message', async (msg) => {
      if (backendMessageHandler) {
        try {
          const result = await backendMessageHandler(msg);
          if (msg?.requestId) {
            try {
              child.send({
                type: 'app-control-response',
                requestId: msg.requestId,
                success: result?.success !== false,
                error: result?.error || null,
                data: result?.data ?? null,
              });
            } catch (error) {
              console.warn('[Backend] Failed to send app-control response:', error);
            }
          }
        } catch (error) {
          console.warn('[Backend] Message handler failed:', error);
          if (msg?.requestId) {
            try {
              child.send({
                type: 'app-control-response',
                requestId: msg.requestId,
                success: false,
                error: error?.message || 'Main process failed to handle request',
              });
            } catch (sendError) {
              console.warn('[Backend] Failed to send app-control error response:', sendError);
            }
          }
        }
      }

      if (msg?.status === 'error' && msg?.error === 'EADDRINUSE' && !isResolved) {
        console.error(`Backend failed: Port ${msg.port} is already in use`);
        const portConflict = new Error('PORT_IN_USE');
        portConflict.code = 'PORT_IN_USE';
        portConflict.port = normalizeBackendPort(msg.port, backendPort);
        rejectStartup(portConflict);
        return;
      }

      if (msg?.status === 'ready' && !isResolved) {
        console.log('Backend reported ready, verifying health...');

        const isHealthy = await waitForBackendHealth(backendInstanceToken, 5, 200);

        if (isHealthy) {
          console.log('Backend startup completed successfully');
          resolveStartup();
        } else {
          console.warn('Backend reported ready but health check failed, retrying...');
        }
      }
    });

    setTimeout(async () => {
      if (!isResolved) {
        console.log('Attempting early health check...');
        const isHealthy = await waitForBackendHealth(backendInstanceToken, 3, 500);

        if (isHealthy) {
          console.log('Early health check succeeded');
          resolveStartup();
        }
      }
    }, 3000);
  });
}

export function syncBackendParsingConfig(config) {
  lastStartOptions = { ...lastStartOptions, parsingConfig: config };
  if (!backendProcess || backendProcess.killed) return false;

  try {
    backendProcess.send({ type: 'lyrics-parsing-config', config });
    return true;
  } catch (error) {
    console.warn('[Backend] Failed to synchronize lyrics parsing configuration:', error);
    return false;
  }
}

export function syncBackendSongCreditsConfig(config) {
  lastStartOptions = { ...lastStartOptions, songCreditsConfig: config };
  if (!backendProcess || backendProcess.killed) return false;

  try {
    backendProcess.send({ type: 'song-credits-config', config });
    return true;
  } catch (error) {
    console.warn('[Backend] Failed to synchronize song credits configuration:', error);
    return false;
  }
}

export function setBackendMessageHandler(handler) {
  backendMessageHandler = typeof handler === 'function' ? handler : null;
}

export function setBackendStatusHandler(handler) {
  backendStatusHandler = typeof handler === 'function' ? handler : null;
}

/** Let the backend save the session and exit by itself, for a restart that continues the session. */
export function stopBackendAfterSaving(limitMs = 2500) {
  backendStopRequested = true;
  const child = backendProcess;
  if (!child?.connected) return Promise.resolve();

  return new Promise((resolve) => {
    const limit = setTimeout(resolve, limitMs);
    child.once('exit', () => {
      clearTimeout(limit);
      resolve();
    });
    try {
      child.disconnect();
    } catch (error) {
      console.warn('[Backend] Could not ask the backend to finish:', error);
    }
  });
}

export function stopBackend() {
  backendStopRequested = true;
  if (backendRestartTimer) {
    clearTimeout(backendRestartTimer);
    backendRestartTimer = null;
  }

  if (backendProcess) {
    console.log('[Backend] Stopping backend process...');
    try {
      if (process.platform === 'win32') {
        console.log('[Backend] Using SIGKILL for Windows');
        backendProcess.kill('SIGKILL');
      } else {
        backendProcess.kill('SIGTERM');

        setTimeout(() => {
          if (backendProcess && !backendProcess.killed) {
            console.log('[Backend] Force killing backend process');
            backendProcess.kill('SIGKILL');
          }
        }, 2000);
      }
    } catch (error) {
      console.error('[Backend] Error stopping backend:', error);
      try {
        if (backendProcess && !backendProcess.killed) {
          backendProcess.kill('SIGKILL');
        }
      } catch (killError) {
        console.error('[Backend] Error force killing backend:', killError);
      }
    }
    backendProcess = null;
  }
}
