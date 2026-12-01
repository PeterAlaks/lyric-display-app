export const DEFAULT_OUTPUT_IDS = ['output1', 'output2'];
export const MAX_CUSTOM_OUTPUTS = 4;
export const PROJECTION_SYNC_CHANNEL = 'lyricdisplay-projection-state';
export const PROJECTION_STATE_CHANGED_MESSAGE = 'projection-state-changed';

const DEFAULT_OUTPUT_ID_SET = new Set(DEFAULT_OUTPUT_IDS);

export function getCustomOutputRouteIds(maxCustomOutputs = MAX_CUSTOM_OUTPUTS) {
  return Array.from({ length: maxCustomOutputs }, (_, index) => `output${index + 3}`);
}

export function getAllRoutableOutputIds(maxCustomOutputs = MAX_CUSTOM_OUTPUTS) {
  return [...DEFAULT_OUTPUT_IDS, ...getCustomOutputRouteIds(maxCustomOutputs)];
}

export function isDefaultOutputId(outputId) {
  return DEFAULT_OUTPUT_ID_SET.has(outputId);
}

export function isCustomOutputRouteId(outputId, maxCustomOutputs = MAX_CUSTOM_OUTPUTS) {
  return typeof outputId === 'string'
    && getCustomOutputRouteIds(maxCustomOutputs).includes(outputId);
}

export function isRoutableOutputId(outputId, maxCustomOutputs = MAX_CUSTOM_OUTPUTS) {
  return isDefaultOutputId(outputId) || isCustomOutputRouteId(outputId, maxCustomOutputs);
}

const PASSIVE_DISPLAY_PATHS = new Set([
  '/stage',
  '/time',
  '/preview',
  '/lyric-video-live-output',
  '/lyric-video-export-frame',
]);

/** Display routes only render what controllers send them; they never own shared app state. */
export function isPassiveDisplayPath(pathname = '/') {
  const path = String(pathname || '/').split('?')[0].replace(/\/+$/, '') || '/';
  return PASSIVE_DISPLAY_PATHS.has(path) || /^\/output\d+$/.test(path);
}

export function normalizeCustomOutputRouteIds(outputIds, maxCustomOutputs = MAX_CUSTOM_OUTPUTS) {
  if (!Array.isArray(outputIds)) return [];

  const allowed = new Set(getCustomOutputRouteIds(maxCustomOutputs));
  return Array.from(new Set(outputIds.filter((outputId) => allowed.has(outputId))))
    .sort((left, right) => Number(left.slice('output'.length)) - Number(right.slice('output'.length)));
}
