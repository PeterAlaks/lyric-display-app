import { dialog, ipcMain } from 'electron';
import { randomUUID } from 'node:crypto';
import { translateMessage } from '../shared/i18n.js';

const translateDialogOptions = (options = {}) => ({
  ...options,
  ...Object.fromEntries(['title', 'message', 'detail', 'buttonLabel']
    .filter((key) => typeof options[key] === 'string')
    .map((key) => [key, translateMessage(options[key])])),
  ...(options.buttons ? { buttons: options.buttons.map(translateMessage) } : {}),
  ...(options.filters ? { filters: options.filters.map((filter) => ({ ...filter, name: translateMessage(filter.name) })) } : {}),
});

const withTranslatedOptions = (method) => (...args) => (
  dialog[method](...args.slice(0, -1), translateDialogOptions(args.at(-1)))
);

/** Electron's dialogs, shown in the interface language. Callers write English, like the rest of the main process. */
export const nativeDialog = {
  showMessageBox: withTranslatedOptions('showMessageBox'),
  showOpenDialog: withTranslatedOptions('showOpenDialog'),
  showSaveDialog: withTranslatedOptions('showSaveDialog'),
  showErrorBox: (title, content) => dialog.showErrorBox(
    translateMessage(title),
    String(content).split('\n\n').map(translateMessage).join('\n\n'),
  ),
};

let getWindow = () => null;
let handlersRegistered = false;
const pending = new Map();

function getUsableWebContents(win) {
  if (!win || win.isDestroyed()) return null;
  const webContents = win.webContents;
  if (!webContents || webContents.isDestroyed()) return null;
  if (typeof webContents.isCrashed === 'function' && webContents.isCrashed()) return null;
  return webContents;
}

function runFallbackOrReject(fallback, rejectMessage) {
  if (typeof fallback === 'function') {
    return Promise.resolve()
      .then(() => fallback())
      .then((result) => normalizeModalResult(result));
  }
  return Promise.reject(new Error(rejectMessage));
}

function ensureHandlers() {
  if (handlersRegistered) return;
  ipcMain.handle('modal-bridge:resolve', (_event, payload) => {
    const { id, result } = payload || {};
    const entry = pending.get(id);
    if (!entry) {
      return { ok: false };
    }
    pending.delete(id);
    clearTimeout(entry.timeout);
    entry.resolve(result);
    return { ok: true };
  });

  ipcMain.handle('modal-bridge:reject', (_event, payload) => {
    const { id, error } = payload || {};
    const entry = pending.get(id);
    if (!entry) {
      return { ok: false };
    }
    pending.delete(id);
    clearTimeout(entry.timeout);
    entry.reject(error || new Error('Modal request rejected by renderer'));
    return { ok: true };
  });

  // A window drops requests sent before it listens, and forgets open ones when it reloads.
  ipcMain.handle('modal-bridge:ready', (event) => {
    const webContents = getUsableWebContents(getWindow?.());
    if (!webContents || event.sender !== webContents) return { ok: false };
    for (const { payload } of pending.values()) {
      webContents.send('modal-bridge:request', payload);
    }
    return { ok: true };
  });

  handlersRegistered = true;
}

export function initModalBridge(getMainWindow) {
  if (typeof getMainWindow === 'function') {
    getWindow = getMainWindow;
  }
  ensureHandlers();
}

export function requestRendererModal(config = {}, options = {}) {
  ensureHandlers();
  const win = getWindow?.();
  const fallback = options.fallback;

  if (!getUsableWebContents(win)) {
    return runFallbackOrReject(fallback, 'No active renderer available for renderer modal');
  }

  const requestId = config.id || randomUUID();
  const payload = { ...config, id: requestId };

  return new Promise((resolve, reject) => {
    const timeoutMs = options.timeout === false ? null : (options.timeout ?? 15000);
    const timeout = timeoutMs == null ? null : setTimeout(() => {
      pending.delete(requestId);
      if (typeof fallback === 'function') {
        Promise.resolve().then(() => fallback()).then(resolve).catch(reject);
      } else {
        reject(new Error('Timed out waiting for renderer modal response'));
      }
    }, timeoutMs);

    pending.set(requestId, {
      payload,
      resolve: (result) => {
        resolve(normalizeModalResult(result));
      },
      reject: (error) => {
        if (typeof fallback === 'function') {
          Promise.resolve().then(() => fallback()).then(resolve).catch(reject);
        } else {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      },
      timeout,
    });

    try {
      const webContents = getUsableWebContents(win);
      if (!webContents) {
        throw new Error('Renderer is unavailable for modal request');
      }
      webContents.send('modal-bridge:request', payload);
    } catch (err) {
      if (timeout) clearTimeout(timeout);
      pending.delete(requestId);
      if (typeof fallback === 'function') {
        Promise.resolve().then(() => fallback()).then(resolve).catch(reject);
      } else {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    }
  });
}

function normalizeModalResult(result) {

  if (typeof result === 'number') {
    return { response: result, data: result };
  }

  if (result && typeof result === 'object') {
    if (typeof result.response === 'number') {
      return { response: result.response, data: result };
    }
    if (result.dismissed) {
      return { response: -1, data: result };
    }
    if (typeof result === 'object' && 'value' in result && typeof result.value === 'number') {
      return { response: result.value, data: result };
    }
  }
  return { response: 0, data: result };
}
