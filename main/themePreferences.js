import Store from 'electron-store';
import './appIdentity.js';
import { normalizeWindowZoomFactor } from './windowSecurity.js';

const themeStore = new Store({
  name: 'preferences',
  defaults: {
    darkMode: null,
    themeMode: null
  }
});

export function getSavedDarkMode() {
  try {
    const value = themeStore.get('darkMode');
    return typeof value === 'boolean' ? value : null;
  } catch (error) {
    console.warn('[Theme] Failed to read saved dark mode:', error);
    return null;
  }
}

export function saveDarkModePreference(isDark) {
  try {
    themeStore.set('darkMode', !!isDark);
  } catch (error) {
    console.warn('[Theme] Failed to persist dark mode:', error);
  }
}

export function getSavedThemeMode() {
  try {
    const value = themeStore.get('themeMode');
    return ['light', 'dark', 'system'].includes(value) ? value : null;
  } catch (error) {
    console.warn('[Theme] Failed to read saved theme mode:', error);
    return null;
  }
}

export function saveThemeModePreference(mode) {
  try {
    themeStore.set('themeMode', mode);
  } catch (error) {
    console.warn('[Theme] Failed to persist theme mode:', error);
  }
}

// View > Zoom is remembered per control window type (see getWindowProfileKey).
export function getSavedWindowZoom(profileKey) {
  if (!profileKey) return 1;
  try {
    return normalizeWindowZoomFactor(themeStore.get(`windowZoom.${profileKey}`, 1));
  } catch (error) {
    console.warn('[Theme] Failed to read saved window zoom:', error);
    return 1;
  }
}

export function saveWindowZoomPreference(profileKey, factor) {
  if (!profileKey) return;
  try {
    themeStore.set(`windowZoom.${profileKey}`, normalizeWindowZoomFactor(factor));
  } catch (error) {
    console.warn('[Theme] Failed to persist window zoom:', error);
  }
}
