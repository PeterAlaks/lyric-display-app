const { contextBridge, ipcRenderer } = require('electron');

const getBrowserStorage = () => {
  try {
    return window.localStorage || null;
  } catch {
    return null;
  }
};

const readBrowserStorageEntries = () => {
  const storage = getBrowserStorage();
  if (!storage) return [];

  const entries = [];
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (typeof key !== 'string' || !key) continue;
      const value = storage.getItem(key);
      if (typeof value === 'string') entries.push([key, value]);
    }
  } catch {
    return [];
  }
  return entries;
};

const currentRendererPort = Number(window.location.port || process.env.PORT);
const nativeStorageEntries = new Map();
let nativeStorageAvailable = false;
let browserStorageMirrorReady = false;

try {
  const result = ipcRenderer.sendSync('renderer-storage:initialize', {
    currentPort: currentRendererPort,
    legacyEntries: readBrowserStorageEntries(),
  });
  if (result?.success && Array.isArray(result.entries)) {
    for (const [key, value] of result.entries) {
      if (typeof key === 'string' && typeof value === 'string') {
        nativeStorageEntries.set(key, value);
      }
    }
    nativeStorageAvailable = true;

    const storage = getBrowserStorage();
    if (storage) {
      if (result.source === 'native') storage.clear();
      for (const [key, value] of nativeStorageEntries) storage.setItem(key, value);
      browserStorageMirrorReady = true;
    }
  }
} catch (error) {
  console.error('[RendererStorage] Native persistence initialization failed:', error);
}

const sendStorageMutation = (mutation) => {
  if (!nativeStorageAvailable) return;
  ipcRenderer.send('renderer-storage:mutate', {
    currentPort: currentRendererPort,
    ...mutation,
  });
};

const persistentStorage = {
  getItem: (rawKey) => {
    const key = String(rawKey);
    const storage = getBrowserStorage();
    if (!nativeStorageAvailable) return storage?.getItem(key) ?? null;

    if (browserStorageMirrorReady && storage) {
      const browserValue = storage.getItem(key);
      const nativeValue = nativeStorageEntries.get(key) ?? null;
      if (browserValue !== nativeValue) {
        if (browserValue === null) {
          nativeStorageEntries.delete(key);
          sendStorageMutation({ type: 'remove', key });
        } else {
          nativeStorageEntries.set(key, browserValue);
          sendStorageMutation({ type: 'set', key, value: browserValue });
        }
      }
      return browserValue;
    }

    return nativeStorageEntries.get(key) ?? null;
  },
  setItem: (rawKey, rawValue) => {
    const key = String(rawKey);
    const value = String(rawValue);
    try { getBrowserStorage()?.setItem(key, value); } catch { }
    if (!nativeStorageAvailable) return;
    nativeStorageEntries.set(key, value);
    sendStorageMutation({ type: 'set', key, value });
  },
  removeItem: (rawKey) => {
    const key = String(rawKey);
    try { getBrowserStorage()?.removeItem(key); } catch { }
    if (!nativeStorageAvailable) return;
    nativeStorageEntries.delete(key);
    sendStorageMutation({ type: 'remove', key });
  },
};

contextBridge.exposeInMainWorld('electronAPI', {
  language: process.env.LYRICDISPLAY_LANGUAGE || 'en',
  systemLanguage: process.env.LYRICDISPLAY_SYSTEM_LANGUAGE || 'en',
  persistentStorage: {
    getItem: (key) => persistentStorage.getItem(key),
    setItem: (key, value) => persistentStorage.setItem(key, value),
    removeItem: (key) => persistentStorage.removeItem(key),
  },
  tokenStore: {
    get: (payload) => ipcRenderer.invoke('token-store:get', payload),
    set: (payload) => ipcRenderer.invoke('token-store:set', payload),
    clear: (payload) => ipcRenderer.invoke('token-store:clear', payload)
  },
  toggleDarkMode: () => ipcRenderer.invoke('toggle-dark-mode'),
  getDarkMode: () => ipcRenderer.invoke('get-dark-mode'),
  setDarkMode: (isDark) => ipcRenderer.invoke('set-dark-mode', isDark),
  syncNativeDarkMode: (isDark) => ipcRenderer.invoke('sync-native-dark-mode', isDark),
  syncNativeThemeSource: (themeSource) => ipcRenderer.invoke('sync-native-theme-source', themeSource),
  loadLyricsFile: () => ipcRenderer.invoke('load-lyrics-file'),
  parseLyricsFile: (payload) => ipcRenderer.invoke('parse-lyrics-file', payload),
  fileNavigator: {
    getState: (options) => ipcRenderer.invoke('file-navigator:get-state', options),
    getSaveDestinations: (preferredDirectory) => ipcRenderer.invoke('file-navigator:save-destinations', preferredDirectory),
    addRoot: () => ipcRenderer.invoke('file-navigator:add-root'),
    createLyricsFolder: () => ipcRenderer.invoke('file-navigator:create-lyrics-folder'),
    removeRoot: (rootPath) => ipcRenderer.invoke('file-navigator:remove-root', rootPath),
    reindex: () => ipcRenderer.invoke('file-navigator:reindex'),
    convertTextSongs: () => ipcRenderer.invoke('file-navigator:convert-text-songs'),
    search: (payload) => ipcRenderer.invoke('file-navigator:search', payload),
    browse: (directoryPath) => ipcRenderer.invoke('file-navigator:browse', directoryPath),
    prepareSave: (payload) => ipcRenderer.invoke('file-navigator:prepare-save', payload),
    preview: (filePath) => ipcRenderer.invoke('file-navigator:preview', filePath),
    open: (filePath) => ipcRenderer.invoke('file-navigator:open', filePath),
    openMany: (filePaths) => ipcRenderer.invoke('file-navigator:open-many', filePaths),
    reveal: (filePath) => ipcRenderer.invoke('file-navigator:reveal', filePath),
    onChange: (callback) => {
      const channel = 'file-navigator:update';
      const listener = (_event, payload) => callback?.(payload);
      ipcRenderer.on(channel, listener);
      return () => ipcRenderer.removeListener(channel, listener);
    }
  },
  lyricVideo: {
    selectAudio: () => ipcRenderer.invoke('lyric-video:select-audio'),
    restoreAudio: (payload) => ipcRenderer.invoke('lyric-video:restore-audio', payload),
    revokeMedia: (sourceUrl) => ipcRenderer.invoke('lyric-video:revoke-media', sourceUrl),
    getExportReadiness: (payload) => ipcRenderer.invoke('lyric-video:get-export-readiness', payload),
    selectFfmpeg: () => ipcRenderer.invoke('lyric-video:select-ffmpeg'),
    exportVideo: (payload) => ipcRenderer.invoke('lyric-video:export-video', payload),
    cancelExport: () => ipcRenderer.invoke('lyric-video:cancel-export'),
    onExportProgress: (callback) => {
      const channel = 'lyric-video:export-progress';
      const listener = (_event, progress) => callback?.(progress);
      ipcRenderer.on(channel, listener);
      return () => ipcRenderer.removeListener(channel, listener);
    }
  },
  getJoinCode: () => ipcRenderer.invoke('get-join-code'),
  getDesktopJWT: (payload) => ipcRenderer.invoke('get-desktop-jwt', payload),
  getConnectionDiagnostics: () => ipcRenderer.invoke('get-connection-diagnostics'),
  security: {
    getJwtStatus: () => ipcRenderer.invoke('security:get-jwt-status'),
    rotateJwtAndRestart: () => ipcRenderer.invoke('security:rotate-jwt-and-restart')
  },
  newLyricsFile: () => ipcRenderer.invoke('new-lyrics-file'),
  getLocalIP: () => ipcRenderer.invoke('get-local-ip'),
  getSystemFonts: () => ipcRenderer.invoke('fonts:list'),
  getPlatform: () => process.platform,
  getAppVersion: () => ipcRenderer.invoke('app:get-version'),
  getRuntimeInfo: () => ipcRenderer.invoke('app:get-runtime-info'),
  getLogPaths: () => ipcRenderer.invoke('app:get-log-paths'),
  clearSystemLogs: () => ipcRenderer.invoke('app:logs:clear'),
  resetAppData: () => ipcRenderer.invoke('app:data:reset-and-relaunch'),
  signalStartupReady: (payload) => ipcRenderer.send('app:renderer-ready', payload),
  obsDockStartup: {
    get: () => ipcRenderer.invoke('app:obs-dock-startup:get'),
    set: (enabled) => ipcRenderer.invoke('app:obs-dock-startup:set', { enabled }),
  },
  obsDock: {
    getInfo: () => ipcRenderer.invoke('app:obs-dock:get-info'),
    startHeadlessNow: () => ipcRenderer.invoke('app:obs-dock:start-headless-now'),
  },
  restartApp: () => ipcRenderer.invoke('app:relaunch'),
  windowControls: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
    toggleFullscreen: () => ipcRenderer.invoke('window:toggle-fullscreen'),
    close: () => ipcRenderer.invoke('window:close'),
    reload: () => ipcRenderer.invoke('window:reload'),
    toggleDevTools: () => ipcRenderer.invoke('window:devtools'),
    setZoom: (direction) => ipcRenderer.invoke('window:zoom', direction),
    getState: () => ipcRenderer.invoke('window:get-state'),
  },
  onWindowState: (callback) => {
    const channel = 'window-state';
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, (_event, state) => callback?.(state));
    return () => ipcRenderer.removeAllListeners(channel);
  },
  onTriggerFileLoad: (callback) => {
    ipcRenderer.removeAllListeners('trigger-file-load');
    ipcRenderer.on('trigger-file-load', callback);
  },

  onNavigateToNewSong: (callback) => {
    ipcRenderer.removeAllListeners('navigate-to-new-song');
    ipcRenderer.on('navigate-to-new-song', callback);
  },

  onDarkModeToggle: (callback) => ipcRenderer.on('toggle-dark-mode', callback),
  onThemeUpdated: (callback) => {
    const channel = 'theme-updated';
    const listener = (_event, payload) => callback?.(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },

  showSaveDialog: (options) => ipcRenderer.invoke('show-save-dialog', options),
  writeFile: (filePath, content, options) => ipcRenderer.invoke('write-file', filePath, content, options),

  onAdminKeyAvailable: (callback) => {
    const channel = 'admin-key:available';
    const handler = (_event, payload) => callback?.(payload);
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  },

  openInAppBrowser: (url) => ipcRenderer.invoke('open-in-app-browser', url),
  addRecentFile: (filePath) => ipcRenderer.invoke('add-recent-file', filePath),
  recents: {
    list: () => ipcRenderer.invoke('recents:list'),
    clear: () => ipcRenderer.invoke('recents:clear'),
    open: (filePath) => ipcRenderer.invoke('recents:open', filePath),
    onChange: (callback) => {
      const channel = 'recents:update';
      ipcRenderer.removeAllListeners(channel);
      ipcRenderer.on(channel, (_event, list) => callback?.(list));
      return () => ipcRenderer.removeAllListeners(channel);
    }
  },
  openOutputWindow: (outputNumber) => ipcRenderer.invoke('open-output-window', outputNumber),
  onOpenLyricsFromPath: (callback) => {
    const channel = 'open-lyrics-from-path';
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, (_e, payload) => callback(payload));
    return () => ipcRenderer.removeAllListeners(channel);
  },

  checkForUpdates: (showNoUpdateDialog) => ipcRenderer.invoke('updater:check', showNoUpdateDialog),
  getUpdaterState: () => ipcRenderer.invoke('updater:get-state'),
  onUpdateAvailable: (callback) => {
    const channel = 'updater:update-available';
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, (_e, info) => callback(info));
    return () => ipcRenderer.removeAllListeners(channel);
  },
  onUpdateDownloaded: (callback) => {
    const channel = 'updater:update-downloaded';
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, (_e) => callback());
    return () => ipcRenderer.removeAllListeners(channel);
  },
  onUpdateError: (callback) => {
    const channel = 'updater:update-error';
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, (_e, msg) => callback(msg));
    return () => ipcRenderer.removeAllListeners(channel);
  },
  onUpdaterState: (callback) => {
    const channel = 'updater:state-changed';
    const listener = (_e, state) => callback?.(state);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  onUpdateDownloadProgress: (callback) => {
    const channel = 'updater:download-progress';
    const listener = (_e, progress) => callback?.(progress);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  requestUpdateDownload: () => ipcRenderer.invoke('updater:download'),
  requestInstallAndRestart: () => ipcRenderer.invoke('updater:install'),
  hideUpdateProgressWindow: () => ipcRenderer.invoke('updater:hide-progress'),
  setUpdateSessionActive: (active) => ipcRenderer.invoke('updater:set-session-active', Boolean(active)),

  onOpenShortcutsHelp: (callback) => {
    const channel = 'open-shortcuts-help';
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, callback);
    return () => ipcRenderer.removeAllListeners(channel);
  },
  onOpenQRCodeDialog: (callback) => {
    const channel = 'open-qr-dialog';
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, callback);
    return () => ipcRenderer.removeAllListeners(channel);
  },
  onOpenEasyWorshipImport: (callback) => {
    const channel = 'open-easyworship-import';
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, callback);
    return () => ipcRenderer.removeAllListeners(channel);
  },
  onOpenPresentationImport: (callback) => {
    const channel = 'open-presentation-import';
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, callback);
    return () => ipcRenderer.removeAllListeners(channel);
  },
  onOpenSupportDevModal: (callback) => {
    const channel = 'open-support-dev-modal';
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, callback);
    return () => ipcRenderer.removeAllListeners(channel);
  },
  onMenuUndo: (callback) => {
    const channel = 'menu-undo';
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, callback);
    return () => ipcRenderer.removeAllListeners(channel);
  },
  onMenuRedo: (callback) => {
    const channel = 'menu-redo';
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, callback);
    return () => ipcRenderer.removeAllListeners(channel);
  },
  notifyUndoRedoState: (canUndo, canRedo) => ipcRenderer.send('undo-redo-state', { canUndo, canRedo }),
  onOpenLyricsFromPathError: (callback) => {
    const channel = 'open-lyrics-from-path-error';
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, (_e, payload) => callback(payload));
    return () => ipcRenderer.removeAllListeners(channel);
  },
  onOpenSetlistFromPath: (callback) => {
    const channel = 'open-setlist-from-path';
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, (_e, payload) => callback(payload));
    return () => ipcRenderer.removeAllListeners(channel);
  },
  onOpenScheduleFromPath: (callback) => {
    const channel = 'open-schedule-from-path';
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, (_e, payload) => callback(payload));
    return () => ipcRenderer.removeAllListeners(channel);
  },
  onOpenScheduleFromPathError: (callback) => {
    const channel = 'open-schedule-from-path-error';
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, (_e, payload) => callback(payload));
    return () => ipcRenderer.removeAllListeners(channel);
  },

  removeAllListeners: (channel) => {
    ipcRenderer.removeAllListeners(channel);
  },

  onModalRequest: (callback) => {
    const channel = 'modal-bridge:request';
    ipcRenderer.removeAllListeners(channel);
    const handler = (_event, payload) => callback?.(payload);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  },
  notifyModalBridgeReady: () => ipcRenderer.invoke('modal-bridge:ready'),
  resolveModalRequest: (id, result) => ipcRenderer.invoke('modal-bridge:resolve', { id, result }),
  rejectModalRequest: (id, error) => ipcRenderer.invoke('modal-bridge:reject', { id, error: error?.message || error || 'cancelled' }),
  lyrics: {
    listProviders: () => ipcRenderer.invoke('lyrics:providers:list'),
    getProviderKey: (providerId) => ipcRenderer.invoke('lyrics:providers:key:get', { providerId }),
    saveProviderKey: (providerId, key) => ipcRenderer.invoke('lyrics:providers:key:set', { providerId, key }),
    deleteProviderKey: (providerId) => ipcRenderer.invoke('lyrics:providers:key:delete', { providerId }),
    search: (payload) => ipcRenderer.invoke('lyrics:search', payload),
    cancelSearch: (requestId) => ipcRenderer.invoke('lyrics:search:cancel', { requestId }),
    fetch: (payload) => ipcRenderer.invoke('lyrics:fetch', payload),
    onPartialResults: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('lyrics:search:partial', listener);
      return () => ipcRenderer.removeListener('lyrics:search:partial', listener);
    }
  },
  easyWorship: {
    validatePath: (path, version) => ipcRenderer.invoke('easyworship:validate-path', { path, version }),
    browseForPath: () => ipcRenderer.invoke('easyworship:browse-path'),
    browseForDestination: () => ipcRenderer.invoke('easyworship:browse-destination'),
    importSong: (params) => ipcRenderer.invoke('easyworship:import-song', params),
    openFolder: (path) => ipcRenderer.invoke('easyworship:open-folder', { path }),
    getUserHome: () => ipcRenderer.invoke('easyworship:get-user-home')
  },
  presentation: {
    validatePath: (path) => ipcRenderer.invoke('presentation:validate-path', { path }),
    browseForPath: () => ipcRenderer.invoke('presentation:browse-path'),
    browseForDestination: () => ipcRenderer.invoke('presentation:browse-destination'),
    importFile: (params) => ipcRenderer.invoke('presentation:import-file', params),
    openFolder: (path) => ipcRenderer.invoke('presentation:open-folder', { path }),
    getUserHome: () => ipcRenderer.invoke('presentation:get-user-home')
  },
  display: {
    getProjectionState: () => ipcRenderer.invoke('display:get-projection-state'),
    onProjectionStateChanged: (callback) => {
      const channel = 'display:projection-state-changed';
      const handler = (_event, payload) => callback?.(payload);
      ipcRenderer.on(channel, handler);
      return () => ipcRenderer.removeListener(channel, handler);
    },
    projectOutput: (payload) => ipcRenderer.invoke('display:project-output', payload),
    stopProjection: (payload) => ipcRenderer.invoke('display:stop-projection', payload),
    openOutputWindow: (outputKey) => ipcRenderer.invoke('display:open-output-window', { outputKey }),
    openTimerControlWindow: () => ipcRenderer.invoke('display:open-timer-control-window'),
    openObsSourceCreatorWindow: () => ipcRenderer.invoke('display:open-obs-source-creator-window'),
    getAll: () => ipcRenderer.invoke('display:get-all'),
    getPrimary: () => ipcRenderer.invoke('display:get-primary'),
    getById: (displayId) => ipcRenderer.invoke('display:get-by-id', { displayId }),
  },
  scheduleImport: {
    take: () => ipcRenderer.invoke('schedule-import:take'),
    onPending: (callback) => {
      const channel = 'schedule-import:pending';
      const handler = () => callback?.();
      ipcRenderer.on(channel, handler);
      return () => ipcRenderer.removeListener(channel, handler);
    },
    getSource: () => ipcRenderer.invoke('schedule-source:get'),
    setSource: (payload) => ipcRenderer.invoke('schedule-source:set', payload),
    clearSource: () => ipcRenderer.invoke('schedule-source:clear'),
    checkSource: (payload) => ipcRenderer.invoke('schedule-source:check', payload),
  },
  setlist: {
    save: (setlistData, defaultName) => ipcRenderer.invoke('setlist:save', { setlistData, defaultName }),
    load: () => ipcRenderer.invoke('setlist:load'),
    loadFromPath: (filePath) => ipcRenderer.invoke('setlist:load-from-path', { filePath }),
    getUserHome: () => ipcRenderer.invoke('setlist:get-user-home'),
    browseFiles: () => ipcRenderer.invoke('setlist:browse-files'),
    export: (setlistData, options) => ipcRenderer.invoke('setlist:export', { setlistData, options })
  },
  templates: {
    load: (type) => ipcRenderer.invoke('templates:load', { type }),
    save: (type, template) => ipcRenderer.invoke('templates:save', { type, template }),
    delete: (type, templateId) => ipcRenderer.invoke('templates:delete', { type, templateId }),
    update: (type, templateId, updates) => ipcRenderer.invoke('templates:update', { type, templateId, updates }),
    nameExists: (type, name, excludeId) => ipcRenderer.invoke('templates:name-exists', { type, name, excludeId })
  },

  // External Control (MIDI/OSC)
  externalControl: {
    getStatus: () => ipcRenderer.invoke('external-control:get-status'),
    updateState: (state) => ipcRenderer.invoke('external-control:update-state', state),
    onAction: (callback) => {
      const channel = 'external-control:action';
      ipcRenderer.removeAllListeners(channel);
      ipcRenderer.on(channel, (_event, action) => callback?.(action));
      return () => ipcRenderer.removeAllListeners(channel);
    }
  },

  midi: {
    initialize: () => ipcRenderer.invoke('midi:initialize'),
    getStatus: () => ipcRenderer.invoke('midi:get-status'),
    refreshPorts: () => ipcRenderer.invoke('midi:refresh-ports'),
    selectPort: (portIndex) => ipcRenderer.invoke('midi:select-port', { portIndex }),
    enable: () => ipcRenderer.invoke('midi:enable'),
    disable: () => ipcRenderer.invoke('midi:disable'),
    setMapping: (type, key, mapping) => ipcRenderer.invoke('midi:set-mapping', { type, key, mapping }),
    removeMapping: (type, key) => ipcRenderer.invoke('midi:remove-mapping', { type, key }),
    resetMappings: () => ipcRenderer.invoke('midi:reset-mappings'),
    startLearn: (timeout) => ipcRenderer.invoke('midi:start-learn', { timeout })
  },

  osc: {
    initialize: () => ipcRenderer.invoke('osc:initialize'),
    getStatus: () => ipcRenderer.invoke('osc:get-status'),
    enable: () => ipcRenderer.invoke('osc:enable'),
    disable: () => ipcRenderer.invoke('osc:disable'),
    setPort: (port) => ipcRenderer.invoke('osc:set-port', { port }),
    setFeedbackPort: (port) => ipcRenderer.invoke('osc:set-feedback-port', { port }),
    setAddressPrefix: (prefix) => ipcRenderer.invoke('osc:set-address-prefix', { prefix }),
    setFeedbackEnabled: (enabled) => ipcRenderer.invoke('osc:set-feedback-enabled', { enabled }),
    setRemoteAccessEnabled: (enabled) => ipcRenderer.invoke('osc:set-remote-access', { enabled }),
    setAllowedSources: (sources) => ipcRenderer.invoke('osc:set-allowed-sources', { sources }),
    setRateLimit: (rateLimit) => ipcRenderer.invoke('osc:set-rate-limit', { rateLimit }),
    setDuplicateWindow: (duplicateWindowMs) => ipcRenderer.invoke('osc:set-duplicate-window', { duplicateWindowMs }),
    getSupportedAddresses: () => ipcRenderer.invoke('osc:get-supported-addresses'),
    sendFeedback: (address, args) => ipcRenderer.invoke('osc:send-feedback', { address, args })
  },

  // NDI
  ndi: {
    checkInstalled: () => ipcRenderer.invoke('ndi:check-installed'),
    download: () => ipcRenderer.invoke('ndi:download'),
    installFromZip: () => ipcRenderer.invoke('ndi:install-from-zip'),
    updateCompanion: () => ipcRenderer.invoke('ndi:update-companion'),
    checkForUpdate: () => ipcRenderer.invoke('ndi:check-for-update'),
    onDownloadProgress: (callback) => {
      const channel = 'ndi:download-progress';
      const listener = (_event, progress) => callback(progress);
      ipcRenderer.on(channel, listener);
      return () => ipcRenderer.removeListener(channel, listener);
    },
    onDownloadComplete: (callback) => {
      const channel = 'ndi:download-complete';
      const listener = (_event, result) => callback(result);
      ipcRenderer.on(channel, listener);
      return () => ipcRenderer.removeListener(channel, listener);
    },
    onDownloadFailed: (callback) => {
      const channel = 'ndi:download-failed';
      const listener = (_event, result) => callback(result);
      ipcRenderer.on(channel, listener);
      return () => ipcRenderer.removeListener(channel, listener);
    },
    uninstall: () => ipcRenderer.invoke('ndi:uninstall'),
    launchCompanion: () => ipcRenderer.invoke('ndi:launch-companion'),
    stopCompanion: () => ipcRenderer.invoke('ndi:stop-companion'),
    getCompanionStatus: () => ipcRenderer.invoke('ndi:get-companion-status'),
    setAutoLaunch: (enabled) => ipcRenderer.invoke('ndi:set-auto-launch', { enabled }),
    getOutputSettings: (outputKey) => ipcRenderer.invoke('ndi:get-output-settings', { outputKey }),
    setOutputEnabled: (outputKey, enabled) => ipcRenderer.invoke('ndi:set-output-enabled', { outputKey, enabled }),
    setSourceName: (outputKey, name) => ipcRenderer.invoke('ndi:set-source-name', { outputKey, name }),
    setResolution: (outputKey, resolution) => ipcRenderer.invoke('ndi:set-resolution', { outputKey, resolution }),
    setCustomResolution: (outputKey, width, height) => ipcRenderer.invoke('ndi:set-custom-resolution', { outputKey, width, height }),
    setFramerate: (outputKey, framerate) => ipcRenderer.invoke('ndi:set-framerate', { outputKey, framerate }),
    registerOutputs: (outputs) => ipcRenderer.invoke('ndi:register-outputs', { outputs }),
    onCompanionStatus: (callback) => {
      const channel = 'ndi:companion-status';
      const listener = (_event, status) => callback(status);
      ipcRenderer.on(channel, listener);
      return () => ipcRenderer.removeListener(channel, listener);
    },
    onUpdateAvailable: (callback) => {
      const channel = 'ndi:update-available';
      const listener = (_event, info) => callback(info);
      ipcRenderer.on(channel, listener);
      return () => ipcRenderer.removeListener(channel, listener);
    },
    onCompanionTelemetry: (callback) => {
      const channel = 'ndi:companion-telemetry';
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on(channel, listener);
      return () => ipcRenderer.removeListener(channel, listener);
    },
    getPendingUpdateInfo: () => ipcRenderer.invoke('ndi:get-pending-update-info'),
    clearPendingUpdateInfo: () => ipcRenderer.invoke('ndi:clear-pending-update-info'),
    cancelDownload: () => ipcRenderer.invoke('ndi:cancel-download'),
  },

  // User Preferences
  preferences: {
    getAll: () => ipcRenderer.invoke('preferences:get-all'),
    getCategory: (category) => ipcRenderer.invoke('preferences:get-category', { category }),
    get: (path) => ipcRenderer.invoke('preferences:get', { path }),
    set: (path, value) => ipcRenderer.invoke('preferences:set', { path, value }),
    saveAll: (preferences) => ipcRenderer.invoke('preferences:save-all', { preferences }),
    resetCategory: (category) => ipcRenderer.invoke('preferences:reset-category', { category }),
    resetAll: () => ipcRenderer.invoke('preferences:reset-all'),
    getParsingConfig: () => ipcRenderer.invoke('preferences:get-parsing-config'),
    getAutoplayDefaults: () => ipcRenderer.invoke('preferences:get-autoplay-defaults'),
    getAdvancedSettings: () => ipcRenderer.invoke('preferences:get-advanced-settings'),
    getFileHandling: () => ipcRenderer.invoke('preferences:get-file-handling'),
    onUpdated: (callback) => {
      const channel = 'preferences:updated';
      const listener = (_event, payload) => callback?.(payload);
      ipcRenderer.on(channel, listener);
      return () => ipcRenderer.removeListener(channel, listener);
    }
  }
});

contextBridge.exposeInMainWorld('electronStore', {
  getDarkMode: () => {
    try {
      const store = JSON.parse(persistentStorage.getItem('lyrics-store'));
      const darkMode = store?.state?.darkMode;
      return typeof darkMode === 'boolean' ? darkMode : true;
    } catch {
      return true;
    }
  }
});
