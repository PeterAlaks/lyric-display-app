export function getWindowPreloadRole(route = '/') {
  const normalized = String(route || '/');
  const routePath = normalized.split('?')[0].replace(/\/+$/, '') || '/';
  if (routePath === '/lyric-video-export-frame') return 'none';
  if (
    /^\/output\d+$/.test(routePath)
    || routePath === '/stage'
    || routePath === '/time'
    || routePath === '/preview'
    || routePath === '/lyric-video-live-output'
  ) {
    return 'passive';
  }
  return 'control';
}

export function isTimeDisplayRoute(route = '/') {
  const normalized = String(route || '/');
  const routePath = normalized.split('?')[0].replace(/\/+$/, '') || '/';
  return routePath === '/time';
}

export function resolveWindowBackgroundColor(route = '/', {
  projection = false,
  backgroundColor,
  development = false,
  darkMode = false,
} = {}) {
  if (projection) return '#000000';
  if (typeof backgroundColor === 'string' && backgroundColor.trim()) return backgroundColor;

  // Output preview windows render transparent web content over the native
  // BrowserWindow surface. Keep that surface black from window creation so it
  // cannot expose Electron's light default before or behind the output page.
  if (getWindowPreloadRole(route) === 'passive') return '#000000';

  // Match the control UI so a dark window never flashes light before it paints.
  if (darkMode) return '#18181b';
  return development ? '#ffffff' : '#fafafa';
}

export function shouldDisableBackgroundThrottling(route = '/', { projection = false } = {}) {
  return Boolean(projection) || isTimeDisplayRoute(route);
}

// Control windows size themselves to the display they open on. The base size is what a small
// laptop gets; roomier work areas grow the window by ratio up to a cap, so a 1080p monitor at
// 100% scaling no longer opens a window that covers only half the screen.
const WINDOW_SIZE_PROFILES = Object.freeze({
  main: Object.freeze({
    width: 1280, height: 760, minWidth: 1000, minHeight: 650,
    widthRatio: 0.86, heightRatio: 0.9, maxWidth: 1760, maxHeight: 1120,
  }),
  timerControl: Object.freeze({
    width: 1200, height: 760, minWidth: 1100, minHeight: 620,
    widthRatio: 0.8, heightRatio: 0.88, maxWidth: 1600, maxHeight: 1060,
  }),
  obsSetup: Object.freeze({
    width: 1100, height: 700, minWidth: 1100, minHeight: 560,
    widthRatio: 0.72, heightRatio: 0.84, maxWidth: 1440, maxHeight: 980,
  }),
});

// Control windows are grouped by type: each type keeps its own opening size and remembered zoom.
// Output windows have no profile, so they keep fixed sizes and never take a zoom.
export function getWindowProfileKey(route = '/') {
  const normalized = String(route || '/');
  const routePath = normalized.split('?')[0].replace(/\/+$/, '') || '/';
  if (routePath === '/' || routePath === '/new-song' || routePath === '/lyric-video-studio') return 'main';
  if (routePath === '/timer-control') return 'timerControl';
  if (routePath === '/obs-setup') return 'obsSetup';
  return null;
}

export function getWindowSizeProfile(route = '/') {
  const key = getWindowProfileKey(route);
  return key ? WINDOW_SIZE_PROFILES[key] : null;
}

const WINDOW_ZOOM_MIN = 0.3;
const WINDOW_ZOOM_MAX = 3;
const WINDOW_ZOOM_STEP = 0.1;

// Saved or stepped zoom factors are clamped and rounded to hundredths, so repeated steps
// land on 1.2 rather than 1.2000000000000002.
export function normalizeWindowZoomFactor(value) {
  const factor = Number(value);
  if (!Number.isFinite(factor) || factor <= 0) return 1;
  return Math.round(Math.min(Math.max(factor, WINDOW_ZOOM_MIN), WINDOW_ZOOM_MAX) * 100) / 100;
}

export function stepWindowZoomFactor(current, direction) {
  if (direction === 'reset') return 1;
  const factor = normalizeWindowZoomFactor(current);
  if (direction === 'in') return normalizeWindowZoomFactor(factor + WINDOW_ZOOM_STEP);
  if (direction === 'out') return normalizeWindowZoomFactor(factor - WINDOW_ZOOM_STEP);
  return factor;
}

const fitDimension = (available, { base, ratio, max, min }) => {
  const desired = Math.max(base, Math.round(available * ratio));
  return Math.max(Math.min(min, available), Math.min(desired, max, available));
};

export function resolveWindowBoundsForWorkArea(workArea, profile) {
  const area = {
    x: Number(workArea?.x) || 0,
    y: Number(workArea?.y) || 0,
    width: Math.max(1, Math.round(Number(workArea?.width) || profile.width)),
    height: Math.max(1, Math.round(Number(workArea?.height) || profile.height)),
  };
  const width = fitDimension(area.width, {
    base: profile.width, ratio: profile.widthRatio, max: profile.maxWidth, min: profile.minWidth,
  });
  const height = fitDimension(area.height, {
    base: profile.height, ratio: profile.heightRatio, max: profile.maxHeight, min: profile.minHeight,
  });

  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
    minWidth: Math.min(profile.minWidth, area.width),
    minHeight: Math.min(profile.minHeight, area.height),
  };
}
