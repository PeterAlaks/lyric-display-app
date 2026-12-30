export const DEFAULT_OUTPUT_IDS = ['output1', 'output2'];
export const MAX_CUSTOM_OUTPUTS = 4;
export const PROJECTION_SYNC_CHANNEL = 'lyricdisplay-projection-state';
export const PROJECTION_STATE_CHANGED_MESSAGE = 'projection-state-changed';

const DEFAULT_OUTPUT_ID_SET = new Set(DEFAULT_OUTPUT_IDS);

/** 'desktop' for the primary monitor, 'display:<id>' for an external one. */
export function getProjectionLocationKey(projection) {
  if (!projection) return null;
  if (projection.targetType === 'desktop') return 'desktop';
  if (projection.displayId === null || typeof projection.displayId === 'undefined') return null;
  return `display:${String(projection.displayId)}`;
}

/**
 * Decides which projection windows to close and which to reuse when an output is sent to a screen.
 * A screen shows one output at a time, but one output can show on several screens. Without
 * `moveFromWindowId` the output is added to the target screen and its other screens are untouched.
 */
export function planProjection(projections, { outputKey, locationKey, moveFromWindowId = null } = {}) {
  const entries = Array.isArray(projections) ? projections.filter((entry) => entry?.outputKey) : [];
  const displaced = entries.filter((entry) => (
    entry.outputKey !== outputKey && getProjectionLocationKey(entry) === locationKey
  ));
  const alreadyHere = entries.find((entry) => (
    entry.outputKey === outputKey && getProjectionLocationKey(entry) === locationKey
  ));
  const moveSource = !alreadyHere && moveFromWindowId !== null
    ? entries.find((entry) => entry.outputKey === outputKey && entry.windowId === moveFromWindowId)
    : null;
  const reused = alreadyHere || moveSource || null;

  return {
    displacedWindowIds: displaced.map((entry) => entry.windowId),
    displacedOutputKeys: Array.from(new Set(displaced.map((entry) => entry.outputKey))),
    reuseWindowId: reused ? reused.windowId : null,
    releasedLocationKey: moveSource ? getProjectionLocationKey(moveSource) : null,
  };
}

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
