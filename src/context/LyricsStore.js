import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { DEFAULT_SETLIST_ITEMS } from '../../shared/setlistLimits.js';
import { DEFAULT_OUTPUT_IDS } from '../../shared/outputRegistry.js';
import { buildLyricsParsingOptions } from '../../shared/lyricsParsing/preferenceOptions.js';
import { normalizeAppearanceTransitions } from '../../shared/transitionSettings.js';
import { normalizePreviewSettings } from '../../shared/previewSettings.js';
import { normalizeTimerControlSettings, normalizeTimerDisplaySettings } from '../utils/timerUtils';
import { createSolidPaint } from '../utils/paint';
import { setToastSoundOutputDevice } from '../utils/toastSounds';
import { createAppShellSlice } from './lyricsStore/appShellSlice.js';
import { createAutoplaySlice } from './lyricsStore/autoplaySlice.js';
import { createLyricsSessionSlice } from './lyricsStore/lyricsSessionSlice.js';
import {
  createOutputSlice,
  partializeOutputState,
  rehydrateOutputState
} from './lyricsStore/outputSlice.js';
import { createPreferencesSlice } from './lyricsStore/preferencesSlice.js';
import { createSetlistSlice } from './lyricsStore/setlistSlice.js';
import { createStageSlice, normalizeStageSettings } from './lyricsStore/stageSlice.js';
import { createTimerSlice } from './lyricsStore/timerSlice.js';
import {
  createCoalescedPersistStorage,
  getPersistentStorage,
  isLocalPassiveDisplayWindow,
} from '../utils/persistentStorage.js';

const lyricsStorePersistStorage = createCoalescedPersistStorage({
  getStorage: getPersistentStorage,
  canWrite: () => !isLocalPassiveDisplayWindow(),
});

const normalizePaintSettingUpdates = (settings = {}) => {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return {};
  const next = { ...settings };

  const hasBackgroundColor = Object.prototype.hasOwnProperty.call(next, 'backgroundColor');
  const hasBackgroundPaint = Object.prototype.hasOwnProperty.call(next, 'backgroundPaint');
  const hasFullscreenColor = Object.prototype.hasOwnProperty.call(next, 'fullScreenBackgroundColor');
  const hasFullscreenPaint = Object.prototype.hasOwnProperty.call(next, 'fullScreenBackgroundPaint');
  const isInheritedDefaultPaint = (paint, color) => (
    paint?.type === 'solid'
    && paint?.color === '#000000'
    && typeof color === 'string'
    && color.toUpperCase() !== '#000000'
  );

  if (hasBackgroundColor && (!hasBackgroundPaint || isInheritedDefaultPaint(next.backgroundPaint, next.backgroundColor))) {
    next.backgroundPaint = createSolidPaint(next.backgroundColor);
  }

  if (hasFullscreenColor && (!hasFullscreenPaint || isInheritedDefaultPaint(next.fullScreenBackgroundPaint, next.fullScreenBackgroundColor))) {
    next.fullScreenBackgroundPaint = createSolidPaint(next.fullScreenBackgroundColor);
  }

  return next;
};

export async function loadPreferencesIntoStore(store) {
  try {
    if (window.electronAPI?.preferences?.getParsingConfig) {
      const result = await window.electronAPI.preferences.getParsingConfig();
      if (result.success && result.config) {
        store.getState().setLyricsParsingOptions(buildLyricsParsingOptions(result.config));
      }
    }

    if (window.electronAPI?.preferences?.getAutoplayDefaults) {
      const result = await window.electronAPI.preferences.getAutoplayDefaults();
      if (result.success && result.defaults) {
        store.getState().setAutoplaySettings(result.defaults);
      }
    }

    if (window.electronAPI?.preferences?.getFileHandling) {
      const result = await window.electronAPI.preferences.getFileHandling();
      if (result.success && result.settings) {
        store.getState().updateMaxFileSize(result.settings.maxFileSize ?? 2);
        store.getState().updateMaxSetlistFiles(result.settings.maxSetlistFiles ?? DEFAULT_SETLIST_ITEMS);
      }
    }

    if (window.electronAPI?.preferences?.getCategory) {
      const result = await window.electronAPI.preferences.getCategory('appearance');
      if (result?.success && result.data) {
        const transitions = normalizeAppearanceTransitions(result.data);
        const currentState = store.getState();
        currentState.setAppearanceTransitions(transitions);
        currentState.setPreviewSettings(result.data.preview);
        currentState.updateTimerDisplaySettings({
          stateTransitionAnimation: transitions.timerStateTransitionAnimation,
          stateTransitionDuration: transitions.timerStateTransitionDuration,
        });

        const outputIds = [...DEFAULT_OUTPUT_IDS, ...(currentState.customOutputIds || [])];
        for (const outputId of outputIds) {
          currentState.updateOutputSettings(outputId, {
            backgroundMediaTransitionAnimation: transitions.backgroundMediaTransitionAnimation,
            backgroundMediaTransitionDuration: transitions.backgroundMediaTransitionDuration,
            outputVisibilityTransitionAnimation: transitions.outputVisibilityTransitionAnimation,
            outputVisibilityTransitionDuration: transitions.outputVisibilityTransitionDuration,
          });
        }

        window.dispatchEvent?.(new CustomEvent('appearance-transitions-updated', {
          detail: transitions,
        }));
      }
    }

    if (window.electronAPI?.preferences?.get) {
      const result = await window.electronAPI.preferences.get('appearance.showTooltips');
      if (result.success && typeof result.value === 'boolean') {
        store.getState().setShowTooltips(result.value);
      }
    }

    if (window.electronAPI?.preferences?.get) {
      const result = await window.electronAPI.preferences.get('appearance.showTutorialPopovers');
      if (result.success && typeof result.value === 'boolean') {
        store.getState().setShowTutorialPopovers(result.value);
      }
    }

    if (window.electronAPI?.preferences?.get) {
      const result = await window.electronAPI.preferences.get('appearance.showCanvasFloatingToolbar');
      if (result.success && typeof result.value === 'boolean') {
        store.getState().setShowCanvasFloatingToolbar(result.value);
      }
    }

    if (window.electronAPI?.preferences?.get) {
      const result = await window.electronAPI.preferences.get('general.toastSoundsMuted');
      if (result.success && typeof result.value === 'boolean') {
        store.getState().setToastSoundsMuted(result.value);
      }
    }

    if (window.electronAPI?.preferences?.get) {
      const result = await window.electronAPI.preferences.get('general.toastSoundDeviceId');
      if (result.success) {
        setToastSoundOutputDevice(typeof result.value === 'string' ? result.value : '');
      }
    }

    if (window.electronAPI?.preferences?.get) {
      const result = await window.electronAPI.preferences.get('general.skipSectionTitlesOnKeyboard');
      if (result.success && typeof result.value === 'boolean') {
        store.getState().setSkipSectionTitlesOnKeyboard(result.value);
      }
    }

    if (window.electronAPI?.preferences?.get) {
      const result = await window.electronAPI.preferences.get('general.previewLines');
      if (result.success && typeof result.value === 'boolean') {
        store.getState().setPreviewLinesEnabled(result.value);
      }
    }

    // Load formatting preferences
    if (window.electronAPI?.preferences?.get) {
      const result = await window.electronAPI.preferences.get('formatting.enableCleanupOnPaste');
      if (result.success && typeof result.value === 'boolean') {
        store.getState().setCanvasCleanupOnPaste(result.value);
      }
    }
    if (window.electronAPI?.preferences?.get) {
      const result = await window.electronAPI.preferences.get('formatting.pasteLinesPerSlide');
      if (result.success && result.value != null) {
        store.getState().setPasteLinesPerSlide(result.value);
      }
    }
    if (window.electronAPI?.preferences?.get) {
      const result = await window.electronAPI.preferences.get('formatting.capitalizeFirstLetter');
      if (result.success && typeof result.value === 'boolean') {
        store.getState().setFormattingCapitalizeFirstLetter(result.value);
      }
    }
    if (window.electronAPI?.preferences?.get) {
      const result = await window.electronAPI.preferences.get('formatting.capitalizeReligiousTerms');
      if (result.success && typeof result.value === 'boolean') {
        store.getState().setFormattingCapitalizeReligiousTerms(result.value);
      }
    }
    if (window.electronAPI?.preferences?.get) {
      const result = await window.electronAPI.preferences.get('formatting.capitalizedWords');
      if (result.success) {
        store.getState().setFormattingCapitalizedWords(result.value);
      }
    }
    if (window.electronAPI?.preferences?.get) {
      const result = await window.electronAPI.preferences.get('formatting.normalizeTypographicChars');
      if (result.success && typeof result.value === 'boolean') {
        store.getState().setFormattingNormalizeTypographicChars(result.value);
      }
    }

    if (window.electronAPI?.preferences?.get) {
      const result = await window.electronAPI.preferences.get('appearance.themeMode');
      if (result.success && typeof result.value === 'string' && ['light', 'dark', 'system'].includes(result.value)) {
        store.getState().setThemeMode(result.value);

        let effectiveDark;
        if (window.electronAPI?.syncNativeThemeSource) {
          const themeResult = await window.electronAPI.syncNativeThemeSource(result.value);
          effectiveDark = themeResult?.success ? themeResult.shouldUseDarkColors : (result.value === 'dark');
        } else {
          effectiveDark = result.value === 'system'
            ? (window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ?? false)
            : result.value === 'dark';
        }
        store.getState().setDarkMode(effectiveDark);
      }
    }
  } catch (error) {
    console.warn('[LyricsStore] Failed to load preferences:', error);
  }
}

const useLyricsStore = create(
  persist(
    (set, get) => ({
      ...createLyricsSessionSlice(set),
      ...createAppShellSlice(set),
      ...createAutoplaySlice(set),
      ...createPreferencesSlice(set),
      ...createSetlistSlice(set, get),
      ...createStageSlice(set),
      ...createTimerSlice(set, normalizePaintSettingUpdates),
      ...createOutputSlice(set, get, normalizePaintSettingUpdates),
    }),
    {
      name: 'lyrics-store',
      storage: lyricsStorePersistStorage,
      partialize: (state) => {
        const persisted = {
          lyrics: state.lyrics,
          rawLyricsContent: state.rawLyricsContent,
          selectedLine: state.selectedLine,
          lyricsFileName: state.lyricsFileName,
          lyricsSource: state.lyricsSource,
          songMetadata: state.songMetadata,
          lyricsSections: state.lyricsSections,
          lineToSection: state.lineToSection,
          stageEnabled: state.stageEnabled,
          darkMode: state.darkMode,
          themeMode: state.themeMode,
          previewSettings: state.previewSettings,
          skipSectionTitlesOnKeyboard: state.skipSectionTitlesOnKeyboard,
          hasSeenWelcome: state.hasSeenWelcome,
          stageSettings: state.stageSettings,
          timerControlSettings: state.timerControlSettings,
          timerDisplaySettings: state.timerDisplaySettings,
          autoplaySettings: state.autoplaySettings,
          lyricsTimestamps: state.lyricsTimestamps,
          lyricsEnhancedTimestamps: state.lyricsEnhancedTimestamps,
          hasSeenIntelligentAutoplayInfo: state.hasSeenIntelligentAutoplayInfo,
          ...partializeOutputState(state),
        };

        return persisted;
      },
      onRehydrateStorage: () => (state) => {
        if (state) {
          rehydrateOutputState(state);
          state.previewSettings = normalizePreviewSettings(state.previewSettings);
          state.stageSettings = normalizeStageSettings(state.stageSettings);
          state.timerDisplaySettings = normalizeTimerDisplaySettings(state.timerDisplaySettings);
          state.timerControlSettings = normalizeTimerControlSettings(state.timerControlSettings);
        }
      },
    }
  )
);

export default useLyricsStore;
