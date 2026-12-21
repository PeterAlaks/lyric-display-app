import {
  DEFAULT_OUTPUT_IDS,
  isCustomOutputRouteId,
  MAX_CUSTOM_OUTPUTS,
  normalizeCustomOutputRouteIds,
} from '../../../shared/outputRegistry.js';
import { DEFAULT_APPEARANCE_TRANSITIONS } from '../../../shared/transitionSettings.js';
import { DEFAULT_KINETIC_SETTINGS } from '../../../shared/kineticTypography.js';
import {
  DEFAULT_LYRIC_VIDEO_VISUALIZER,
  LYRIC_VIDEO_BACKGROUND_SOURCES,
} from '../../../shared/lyricVideoVisualizer.js';

const createDefaultFullscreenVisualizer = () => ({
  ...DEFAULT_LYRIC_VIDEO_VISUALIZER,
  source: LYRIC_VIDEO_BACKGROUND_SOURCES.BUTTERCHURN,
});

const settingValueEqual = (current, next) => {
  if (current === next) return true;
  if (!current || !next || typeof current !== 'object' || typeof next !== 'object') {
    return Object.is(current, next);
  }

  if (Array.isArray(current) || Array.isArray(next)) {
    if (!Array.isArray(current) || !Array.isArray(next) || current.length !== next.length) return false;
    for (let index = 0; index < current.length; index += 1) {
      if (!settingValueEqual(current[index], next[index])) return false;
    }
    return true;
  }

  const currentKeys = Object.keys(current);
  const nextKeys = Object.keys(next);
  if (currentKeys.length !== nextKeys.length) return false;
  for (const key of currentKeys) {
    if (!Object.prototype.hasOwnProperty.call(next, key) || !settingValueEqual(current[key], next[key])) {
      return false;
    }
  }
  return true;
};

const settingsChanged = (current = {}, next = {}) => {
  if (!next || typeof next !== 'object' || Array.isArray(next)) return false;
  return Object.entries(next).some(([key, value]) => !settingValueEqual(current?.[key], value));
};

const OUTPUT_RUNTIME_DEFAULTS = Object.freeze({
  autosizerActive: false,
  primaryViewportWidth: null,
  primaryViewportHeight: null,
  allInstances: null,
  instanceCount: 0,
});

const hasOutputRuntimeState = (settings = {}) => (
  Object.entries(OUTPUT_RUNTIME_DEFAULTS).some(([key, value]) => !Object.is(settings[key], value))
);

const clearOutputRuntimeState = (settings) => ({
  ...settings,
  ...OUTPUT_RUNTIME_DEFAULTS,
});

const isKnownDisplayOutput = (state, outputId) => (
  outputId === 'stage'
  || outputId === 'time'
  || outputId === 'output1'
  || outputId === 'output2'
  || (state.customOutputIds || []).includes(outputId)
);

/** The next connection-count map, or null when the count for this output is unchanged. */
const getNextOutputConnectionCounts = (state, outputId, count) => {
  if (!isKnownDisplayOutput(state, outputId)) return null;
  const instanceCount = Math.max(0, Math.floor(Number(count) || 0));
  if (state.outputConnectionCounts[outputId] === instanceCount) return null;
  if (instanceCount === 0) {
    if (!Object.hasOwn(state.outputConnectionCounts, outputId)) return null;
    const outputConnectionCounts = { ...state.outputConnectionCounts };
    delete outputConnectionCounts[outputId];
    return outputConnectionCounts;
  }
  return { ...state.outputConnectionCounts, [outputId]: instanceCount };
};

// Report times change on every heartbeat; freshness is tracked in outputPresenceSeenAt instead.
const withoutReportTimestamps = (instance) => {
  if (!instance || typeof instance !== 'object') return instance;
  const { lastUpdate: _lastUpdate, timestamp: _timestamp, ...stable } = instance;
  return stable;
};

// Presence fields change with every output heartbeat and are cleared on rehydrate, so they are
// left out of the persisted copy. The copy is cached per settings object to keep its reference
// stable while the settings themselves are unchanged.
const persistedOutputSettingsCache = new WeakMap();
const toPersistedOutputSettings = (settings) => {
  if (!settings || typeof settings !== 'object' || !hasOutputRuntimeState(settings)) return settings;
  let persisted = persistedOutputSettingsCache.get(settings);
  if (!persisted) {
    persisted = clearOutputRuntimeState(settings);
    persistedOutputSettingsCache.set(settings, persisted);
  }
  return persisted;
};

// CCLI-style song credits footer. Off by default so existing looks are unchanged.
export const SONG_CREDITS_MODES = ['off', 'first', 'last', 'first-last', 'always'];
export const SONG_CREDITS_POSITIONS = ['bottom-left', 'bottom-center', 'bottom-right', 'top-left', 'top-center', 'top-right'];
export const DEFAULT_SONG_CREDITS_SETTINGS = Object.freeze({
  songCreditsMode: 'off',
  songCreditsPosition: 'bottom-left',
  songCreditsFontSize: 22,
  songCreditsColor: '#FFFFFF',
  songCreditsOpacity: 85,
});

export const defaultOutput1Settings = {
  fontStyle: 'Bebas Neue',
  bold: false,
  italic: false,
  underline: false,
  allCaps: false,
  textAlign: 'center',
  letterSpacing: 0,
  lineSpacing: 1,
  fontSize: 48,
  translationFontSizeMode: 'bound',
  translationFontSize: 48,
  fontColor: '#FFFFFF',
  translationLineColor: '#FBBF24',
  borderColor: '#000000',
  borderSize: 0,
  dropShadowColor: '#000000',
  dropShadowOpacity: 4,
  dropShadowOffsetX: 0,
  dropShadowOffsetY: 8,
  dropShadowBlur: 10,
  backgroundColor: '#000000',
  backgroundPaint: { type: 'solid', color: '#000000' },
  backgroundOpacity: 0,
  backgroundBandVerticalPadding: 20,
  backgroundBandHeightMode: 'adaptive',
  backgroundBandCustomLines: 3,
  backgroundBandLockedToMaxLines: false,
  lyricsPosition: 'lower',
  fullScreenMode: false,
  fullScreenBackgroundType: 'color',
  fullScreenBackgroundColor: '#000000',
  fullScreenBackgroundPaint: { type: 'solid', color: '#000000' },
  fullScreenBackgroundOpacity: 10,
  fullScreenBackgroundMedia: null,
  fullScreenBackgroundMediaName: '',
  fullScreenVisualizer: createDefaultFullscreenVisualizer(),
  fullScreenVisualizerInitialized: false,
  backgroundMediaTransitionAnimation: DEFAULT_APPEARANCE_TRANSITIONS.backgroundMediaTransitionAnimation,
  backgroundMediaTransitionDuration: DEFAULT_APPEARANCE_TRANSITIONS.backgroundMediaTransitionDuration,
  fullScreenElementEnabled: false,
  fullScreenElementMedia: null,
  fullScreenElementMediaName: '',
  fullScreenElementScale: 25,
  fullScreenElementPosition: 'center',
  fullScreenElementPaddingX: 0,
  fullScreenElementPaddingY: 0,
  fullScreenElementOpacity: 2.5,
  fullScreenElementBlur: 0,
  alwaysShowBackground: false,
  fullScreenRestorePosition: null,
  fullScreenRestoreFontSize: null,
  fullScreenRestoreMaxLinesEnabled: null,
  fullScreenRestoreMaxLines: null,
  fullScreenRestoreMinFontSize: null,
  fullScreenRestoreLetterSpacing: null,
  fullScreenRestoreLineSpacing: null,
  fullScreenRestoreXMargin: null,
  fullScreenRestoreYMargin: null,
  fullScreenRestoreFontColor: null,
  fullScreenRestoreTranslationLineColor: null,
  fullScreenRestoreTranslationFontSizeMode: null,
  fullScreenRestoreTranslationFontSize: null,
  fullScreenFontSize: null,
  fullScreenMaxLinesEnabled: null,
  fullScreenMaxLines: null,
  fullScreenMinFontSize: null,
  fullScreenLetterSpacing: null,
  fullScreenLineSpacing: null,
  fullScreenXMargin: null,
  fullScreenYMargin: null,
  fullScreenFontColor: null,
  fullScreenTranslationLineColor: null,
  fullScreenTranslationFontSizeMode: null,
  fullScreenTranslationFontSize: null,
  xMargin: 3.5,
  yMargin: 2,
  maxLinesEnabled: false,
  maxLines: 3,
  minFontSize: 24,
  autosizerActive: false,
  primaryViewportWidth: null,
  primaryViewportHeight: null,
  allInstances: null,
  instanceCount: 0,
  transitionAnimation: 'none',
  transitionSpeed: 150,
  outputVisibilityTransitionAnimation: DEFAULT_APPEARANCE_TRANSITIONS.outputVisibilityTransitionAnimation,
  outputVisibilityTransitionDuration: DEFAULT_APPEARANCE_TRANSITIONS.outputVisibilityTransitionDuration,
  ...DEFAULT_SONG_CREDITS_SETTINGS,
  ...DEFAULT_KINETIC_SETTINGS,
};

/** Default settings factory for any new output */
export const createDefaultOutputSettings = (overrides = {}) => ({
  fontStyle: 'Bebas Neue',
  bold: false,
  italic: false,
  underline: false,
  allCaps: false,
  textAlign: 'center',
  letterSpacing: 0,
  lineSpacing: 1,
  fontSize: 48,
  translationFontSizeMode: 'bound',
  translationFontSize: 48,
  fontColor: '#FFFFFF',
  translationLineColor: '#FBBF24',
  borderColor: '#000000',
  borderSize: 0,
  dropShadowColor: '#000000',
  dropShadowOpacity: 4,
  dropShadowOffsetX: 0,
  dropShadowOffsetY: 8,
  dropShadowBlur: 10,
  backgroundColor: '#000000',
  backgroundPaint: { type: 'solid', color: '#000000' },
  backgroundOpacity: 0,
  backgroundBandVerticalPadding: 20,
  backgroundBandHeightMode: 'adaptive',
  backgroundBandCustomLines: 3,
  backgroundBandLockedToMaxLines: false,
  lyricsPosition: 'lower',
  fullScreenMode: false,
  fullScreenBackgroundType: 'color',
  fullScreenBackgroundColor: '#000000',
  fullScreenBackgroundPaint: { type: 'solid', color: '#000000' },
  fullScreenBackgroundOpacity: 10,
  fullScreenBackgroundMedia: null,
  fullScreenBackgroundMediaName: '',
  fullScreenVisualizer: createDefaultFullscreenVisualizer(),
  fullScreenVisualizerInitialized: false,
  backgroundMediaTransitionAnimation: DEFAULT_APPEARANCE_TRANSITIONS.backgroundMediaTransitionAnimation,
  backgroundMediaTransitionDuration: DEFAULT_APPEARANCE_TRANSITIONS.backgroundMediaTransitionDuration,
  fullScreenElementEnabled: false,
  fullScreenElementMedia: null,
  fullScreenElementMediaName: '',
  fullScreenElementScale: 25,
  fullScreenElementPosition: 'center',
  fullScreenElementPaddingX: 0,
  fullScreenElementPaddingY: 0,
  fullScreenElementOpacity: 2.5,
  fullScreenElementBlur: 0,
  alwaysShowBackground: false,
  fullScreenRestorePosition: null,
  fullScreenRestoreFontSize: null,
  fullScreenRestoreMaxLinesEnabled: null,
  fullScreenRestoreMaxLines: null,
  fullScreenRestoreMinFontSize: null,
  fullScreenRestoreLetterSpacing: null,
  fullScreenRestoreLineSpacing: null,
  fullScreenRestoreXMargin: null,
  fullScreenRestoreYMargin: null,
  fullScreenRestoreFontColor: null,
  fullScreenRestoreTranslationLineColor: null,
  fullScreenRestoreTranslationFontSizeMode: null,
  fullScreenRestoreTranslationFontSize: null,
  fullScreenFontSize: null,
  fullScreenMaxLinesEnabled: null,
  fullScreenMaxLines: null,
  fullScreenMinFontSize: null,
  fullScreenLetterSpacing: null,
  fullScreenLineSpacing: null,
  fullScreenXMargin: null,
  fullScreenYMargin: null,
  fullScreenFontColor: null,
  fullScreenTranslationLineColor: null,
  fullScreenTranslationFontSizeMode: null,
  fullScreenTranslationFontSize: null,
  xMargin: 3.5,
  yMargin: 2,
  maxLinesEnabled: false,
  maxLines: 3,
  minFontSize: 24,
  autosizerActive: false,
  primaryViewportWidth: null,
  primaryViewportHeight: null,
  allInstances: null,
  instanceCount: 0,
  transitionAnimation: 'none',
  transitionSpeed: 150,
  outputVisibilityTransitionAnimation: DEFAULT_APPEARANCE_TRANSITIONS.outputVisibilityTransitionAnimation,
  outputVisibilityTransitionDuration: DEFAULT_APPEARANCE_TRANSITIONS.outputVisibilityTransitionDuration,
  ...DEFAULT_SONG_CREDITS_SETTINGS,
  ...DEFAULT_KINETIC_SETTINGS,
  ...overrides,
});

export const defaultOutput2Settings = {
  fontStyle: 'Bebas Neue',
  bold: false,
  italic: false,
  underline: false,
  allCaps: false,
  textAlign: 'center',
  letterSpacing: 0,
  lineSpacing: 1,
  fontSize: 72,
  translationFontSizeMode: 'bound',
  translationFontSize: 72,
  fontColor: '#FFFFFF',
  translationLineColor: '#FBBF24',
  borderColor: '#000000',
  borderSize: 0,
  dropShadowColor: '#000000',
  dropShadowOpacity: 4,
  dropShadowOffsetX: 0,
  dropShadowOffsetY: 8,
  dropShadowBlur: 10,
  backgroundColor: '#000000',
  backgroundPaint: { type: 'solid', color: '#000000' },
  backgroundOpacity: 0,
  backgroundBandVerticalPadding: 30,
  backgroundBandHeightMode: 'adaptive',
  backgroundBandCustomLines: 3,
  backgroundBandLockedToMaxLines: false,
  lyricsPosition: 'lower',
  fullScreenMode: false,
  fullScreenBackgroundType: 'color',
  fullScreenBackgroundColor: '#000000',
  fullScreenBackgroundPaint: { type: 'solid', color: '#000000' },
  fullScreenBackgroundOpacity: 10,
  fullScreenBackgroundMedia: null,
  fullScreenBackgroundMediaName: '',
  fullScreenVisualizer: createDefaultFullscreenVisualizer(),
  fullScreenVisualizerInitialized: false,
  backgroundMediaTransitionAnimation: DEFAULT_APPEARANCE_TRANSITIONS.backgroundMediaTransitionAnimation,
  backgroundMediaTransitionDuration: DEFAULT_APPEARANCE_TRANSITIONS.backgroundMediaTransitionDuration,
  fullScreenElementEnabled: false,
  fullScreenElementMedia: null,
  fullScreenElementMediaName: '',
  fullScreenElementScale: 25,
  fullScreenElementPosition: 'center',
  fullScreenElementPaddingX: 0,
  fullScreenElementPaddingY: 0,
  fullScreenElementOpacity: 2.5,
  fullScreenElementBlur: 0,
  alwaysShowBackground: false,
  fullScreenRestorePosition: null,
  fullScreenRestoreFontSize: null,
  fullScreenRestoreMaxLinesEnabled: null,
  fullScreenRestoreMaxLines: null,
  fullScreenRestoreMinFontSize: null,
  fullScreenRestoreLetterSpacing: null,
  fullScreenRestoreLineSpacing: null,
  fullScreenRestoreXMargin: null,
  fullScreenRestoreYMargin: null,
  fullScreenRestoreFontColor: null,
  fullScreenRestoreTranslationLineColor: null,
  fullScreenRestoreTranslationFontSizeMode: null,
  fullScreenRestoreTranslationFontSize: null,
  fullScreenFontSize: null,
  fullScreenMaxLinesEnabled: null,
  fullScreenMaxLines: null,
  fullScreenMinFontSize: null,
  fullScreenLetterSpacing: null,
  fullScreenLineSpacing: null,
  fullScreenXMargin: null,
  fullScreenYMargin: null,
  fullScreenFontColor: null,
  fullScreenTranslationLineColor: null,
  fullScreenTranslationFontSizeMode: null,
  fullScreenTranslationFontSize: null,
  xMargin: 3.5,
  yMargin: 2,
  maxLinesEnabled: false,
  maxLines: 3,
  minFontSize: 24,
  autosizerActive: false,
  primaryViewportWidth: null,
  primaryViewportHeight: null,
  allInstances: null,
  instanceCount: 0,
  transitionAnimation: 'none',
  transitionSpeed: 150,
  outputVisibilityTransitionAnimation: DEFAULT_APPEARANCE_TRANSITIONS.outputVisibilityTransitionAnimation,
  outputVisibilityTransitionDuration: DEFAULT_APPEARANCE_TRANSITIONS.outputVisibilityTransitionDuration,
  ...DEFAULT_SONG_CREDITS_SETTINGS,
  ...DEFAULT_KINETIC_SETTINGS,
};

export const createOutputSlice = (set, get, normalizePaintSettingUpdates) => ({
  isOutputOn: true,
  output1Enabled: true,
  output2Enabled: true,
  outputConnectionCounts: {},
  outputPresenceSeenAt: {},
  customOutputIds: [],
  previewCustomOutputId: null,
  output1Settings: defaultOutput1Settings,
  output2Settings: defaultOutput2Settings,

  setIsOutputOn: (state) => set({ isOutputOn: state }),
  setOutput1Enabled: (enabled) => set({ output1Enabled: enabled }),
  setOutput2Enabled: (enabled) => set({ output2Enabled: enabled }),
  setOutputConnectionCount: (outputId, count) =>
    set((state) => {
      const outputConnectionCounts = getNextOutputConnectionCounts(state, outputId, count);
      return outputConnectionCounts ? { outputConnectionCounts } : {};
    }),
  /**
   * Applies one presence report relayed by the backend. Outputs report every few seconds, so a
   * report that changes nothing but its timestamps only refreshes `outputPresenceSeenAt` and
   * leaves the output's settings object (which the control panel renders from) untouched.
   */
  applyOutputPresence: (outputId, { instanceCount, metrics = {}, allInstances = null } = {}, now = Date.now()) =>
    set((state) => {
      if (!isKnownDisplayOutput(state, outputId)) return state;
      const normalizedCount = Number.isFinite(instanceCount) ? instanceCount : 1;
      const updates = {
        outputPresenceSeenAt: { ...state.outputPresenceSeenAt, [outputId]: now },
      };

      const outputConnectionCounts = getNextOutputConnectionCounts(state, outputId, normalizedCount);
      if (outputConnectionCounts) updates.outputConnectionCounts = outputConnectionCounts;

      const settingsKey = `${outputId}Settings`;
      if (outputId.startsWith('output') && state[settingsKey]) {
        const runtimeUpdates = {
          autosizerActive: metrics?.autosizerActive ?? false,
          primaryViewportWidth: metrics?.viewportWidth ?? null,
          primaryViewportHeight: metrics?.viewportHeight ?? null,
          allInstances: Array.isArray(allInstances) ? allInstances.map(withoutReportTimestamps) : null,
          instanceCount: normalizedCount,
        };
        if (settingsChanged(state[settingsKey], runtimeUpdates)) {
          updates[settingsKey] = { ...state[settingsKey], ...runtimeUpdates };
        }
      }
      return updates;
    }),
  resetOutputConnectionState: () =>
    set((state) => {
      const updates = { outputConnectionCounts: {}, outputPresenceSeenAt: {} };
      const outputIds = [...DEFAULT_OUTPUT_IDS, ...(state.customOutputIds || [])];
      let changed = Object.keys(state.outputConnectionCounts).length > 0
        || Object.keys(state.outputPresenceSeenAt || {}).length > 0;

      for (const outputId of outputIds) {
        const key = `${outputId}Settings`;
        if (!state[key] || !hasOutputRuntimeState(state[key])) continue;
        updates[key] = clearOutputRuntimeState(state[key]);
        changed = true;
      }

      return changed ? updates : state;
    }),
  setPreviewCustomOutputId: (outputId) =>
    set((state) => {
      if (outputId === null) return { previewCustomOutputId: null };
      if (!isCustomOutputRouteId(outputId)) return {};
      if (!state.customOutputIds.includes(outputId)) return {};
      return { previewCustomOutputId: outputId };
    }),

  updateOutputSettings: (output, newSettings) =>
    set((state) => {
      const key = `${output}Settings`;
      const currentSettings = state[key] || {};
      const normalizedSettings = normalizePaintSettingUpdates(newSettings);
      if (!settingsChanged(currentSettings, normalizedSettings)) return state;
      return {
        [key]: {
          ...currentSettings,
          ...normalizedSettings
        }
      };
    }),

  getAllOutputIds: () => {
    const state = get();
    return [...DEFAULT_OUTPUT_IDS, ...state.customOutputIds];
  },

  addCustomOutput: () => {
    const state = get();
    if (state.customOutputIds.length >= MAX_CUSTOM_OUTPUTS) return null;

    const allIds = [...DEFAULT_OUTPUT_IDS, ...state.customOutputIds];
    let nextNum = 3;
    while (allIds.includes(`output${nextNum}`)) nextNum++;
    const newId = `output${nextNum}`;

    set({
      customOutputIds: [...state.customOutputIds, newId],
      [`${newId}Settings`]: createDefaultOutputSettings({
        backgroundMediaTransitionAnimation: state.appearanceTransitions?.backgroundMediaTransitionAnimation,
        backgroundMediaTransitionDuration: state.appearanceTransitions?.backgroundMediaTransitionDuration,
        outputVisibilityTransitionAnimation: state.appearanceTransitions?.outputVisibilityTransitionAnimation,
        outputVisibilityTransitionDuration: state.appearanceTransitions?.outputVisibilityTransitionDuration,
      }),
      [`${newId}Enabled`]: true,
    });

    return newId;
  },

  removeCustomOutput: (outputId) => {
    const state = get();
    if (outputId === 'output1' || outputId === 'output2') return false;
    if (!state.customOutputIds.includes(outputId)) return false;

    const nextCustomOutputIds = state.customOutputIds.filter(id => id !== outputId);
    const updates = {
      customOutputIds: nextCustomOutputIds,
    };

    if (state.previewCustomOutputId === outputId) {
      updates.previewCustomOutputId = null;
    }

    updates[`${outputId}Settings`] = undefined;
    updates[`${outputId}Enabled`] = undefined;

    set(updates);
    return true;
  },

  setCustomOutputs: (outputIds) =>
    set((state) => {
      const normalized = normalizeCustomOutputRouteIds(outputIds);

      const updates = {
        customOutputIds: normalized,
        previewCustomOutputId: normalized.includes(state.previewCustomOutputId)
          ? state.previewCustomOutputId
          : null,
      };

      for (const existingId of state.customOutputIds || []) {
        if (!normalized.includes(existingId)) {
          updates[`${existingId}Settings`] = undefined;
          updates[`${existingId}Enabled`] = undefined;
        }
      }

      for (const id of normalized) {
        if (!state[`${id}Settings`]) {
          updates[`${id}Settings`] = createDefaultOutputSettings();
        }
        if (typeof state[`${id}Enabled`] !== 'boolean') {
          updates[`${id}Enabled`] = true;
        }
      }

      return updates;
    }),

  setOutputEnabled: (outputId, enabled) =>
    set((state) => {
      if (outputId !== 'output1' && outputId !== 'output2' && !isCustomOutputRouteId(outputId)) return {};
      if (outputId !== 'output1' && outputId !== 'output2' && !state.customOutputIds.includes(outputId)) {
        return {};
      }
      return { [`${outputId}Enabled`]: enabled };
    }),
});

export const partializeOutputState = (state) => {
  const persisted = {
    isOutputOn: state.isOutputOn,
    output1Enabled: state.output1Enabled,
    output2Enabled: state.output2Enabled,
    previewCustomOutputId: state.previewCustomOutputId,
    output1Settings: toPersistedOutputSettings(state.output1Settings),
    output2Settings: toPersistedOutputSettings(state.output2Settings),
    customOutputIds: state.customOutputIds,
  };

  for (const id of (state.customOutputIds || [])) {
    if (state[`${id}Settings`]) persisted[`${id}Settings`] = toPersistedOutputSettings(state[`${id}Settings`]);
    if (typeof state[`${id}Enabled`] === 'boolean') persisted[`${id}Enabled`] = state[`${id}Enabled`];
  }

  return persisted;
};

export const rehydrateOutputState = (state) => {
  state.customOutputIds = normalizeCustomOutputRouteIds(state.customOutputIds);
  if (state.previewCustomOutputId && !state.customOutputIds?.includes(state.previewCustomOutputId)) {
    state.previewCustomOutputId = null;
  }

  const allOutputIds = [...DEFAULT_OUTPUT_IDS, ...(state.customOutputIds || [])];
  for (const id of allOutputIds) {
    if (state[`${id}Settings`]) {
      state[`${id}Settings`] = clearOutputRuntimeState(state[`${id}Settings`]);
    }
  }
};
