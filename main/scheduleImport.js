/**
 * Schedules sent from other apps: lyricdisplay://import-schedule links and
 * the schedule source (a URL plus access token that Timer Control checks for
 * today's schedule). The main process only receives and fetches; Timer
 * Control asks the operator before anything replaces their schedule.
 */
import { BrowserWindow, ipcMain, net } from 'electron';
import { decodeScheduleLink, normalizeScheduleSourceUrl, requestScheduleSource } from '../shared/scheduleUtils.js';
import { deleteProviderKey, getProviderKey, setProviderKey } from './providerCredentials.js';
import { getBackendPort } from './backend.js';
import { isDev } from './paths.js';
import { assertTrustedAppRenderer } from './ipc/senderValidation.js';

const SOURCE_CREDENTIAL_ID = 'schedule-source';
const PENDING_CHANNEL = 'schedule-import:pending';

let pendingImport = null;
// The latest check of the saved source (not tests of unsaved details), for the status line and the header icon.
let lastSourceCheck = null;

const summarizeCheck = (result) => ({
  at: Date.now(),
  status: result.status,
  title: result.schedule?.title || '',
  itemCount: result.schedule?.items?.length || 0,
  message: result.message || '',
});

const broadcastPending = () => {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win || win.isDestroyed()) continue;
    try { win.webContents.send(PENDING_CHANNEL); } catch { /* A closing window misses nothing: the import stays queued. */ }
  }
};

/** Queues the schedule in a link for Timer Control, opening it if needed. */
export async function receiveScheduleLink(protocolUrl) {
  try {
    const { schedule, settings } = decodeScheduleLink(protocolUrl);
    pendingImport = { schedule, settings, receivedAt: Date.now() };
    console.log(`[ScheduleImport] Received "${schedule.title}" (${schedule.items.length} items) from a link`);
  } catch (error) {
    pendingImport = { error: error?.message || 'The linked schedule could not be read', receivedAt: Date.now() };
    console.warn('[ScheduleImport] Rejected a schedule link:', pendingImport.error);
  }

  try {
    const { openTimerControlWindow } = await import('./ipc/display.js');
    await openTimerControlWindow();
  } catch (error) {
    console.warn('[ScheduleImport] Could not open Timer Control:', error);
  }
  broadcastPending();
}

const readSource = async () => {
  const stored = await getProviderKey(SOURCE_CREDENTIAL_ID);
  if (!stored) return null;
  try {
    const source = JSON.parse(stored);
    return typeof source?.url === 'string' ? { url: source.url, token: String(source.token || '') } : null;
  } catch {
    return null;
  }
};

export function registerScheduleImportHandlers() {
  const senderOptions = { development: isDev, backendPort: getBackendPort() };
  const trusted = (event, channel) => assertTrustedAppRenderer(event, channel, senderOptions);

  // One window takes each import, so it is offered once.
  ipcMain.handle('schedule-import:take', (event) => {
    trusted(event, 'schedule-import:take');
    const taken = pendingImport;
    pendingImport = null;
    return taken;
  });

  // The token never goes back to a window; only whether one is saved.
  ipcMain.handle('schedule-source:get', async (event) => {
    trusted(event, 'schedule-source:get');
    const source = await readSource();
    return { url: source?.url || '', hasToken: Boolean(source?.token), lastCheck: source ? lastSourceCheck : null };
  });

  ipcMain.handle('schedule-source:set', async (event, { url, token } = {}) => {
    trusted(event, 'schedule-source:set');
    try {
      const normalizedUrl = normalizeScheduleSourceUrl(url);
      const previous = await readSource();
      // A blank token keeps the saved one for the same address.
      const nextToken = String(token || '').trim() || (previous?.url === normalizedUrl ? previous.token : '');
      await setProviderKey(SOURCE_CREDENTIAL_ID, JSON.stringify({ url: normalizedUrl, token: nextToken }));
      lastSourceCheck = null;
      return { success: true, url: normalizedUrl, hasToken: Boolean(nextToken) };
    } catch (error) {
      return { success: false, error: error?.message || 'The schedule source could not be saved' };
    }
  });

  ipcMain.handle('schedule-source:clear', async (event) => {
    trusted(event, 'schedule-source:clear');
    await deleteProviderKey(SOURCE_CREDENTIAL_ID);
    lastSourceCheck = null;
    return { success: true };
  });

  ipcMain.handle('schedule-source:check', async (event, { url, token } = {}) => {
    trusted(event, 'schedule-source:check');
    const saved = await readSource();
    // Testing unsaved details uses them; a blank token falls back to the saved one.
    const target = url || saved?.url;
    if (!target) return { status: 'unconfigured' };
    let result;
    try {
      result = await requestScheduleSource({
        url: target,
        token: String(token || '').trim() || (saved && (!url || saved.url === normalizeScheduleSourceUrl(url)) ? saved.token : ''),
        fetchImpl: (input, init) => net.fetch(input, init),
      });
    } catch (error) {
      result = { status: 'error', message: error?.message || 'The schedule source could not be checked' };
    }
    if (!url) lastSourceCheck = summarizeCheck(result);
    return { ...result, lastCheck: url ? null : lastSourceCheck };
  });
}
