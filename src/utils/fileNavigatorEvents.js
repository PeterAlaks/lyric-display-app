export const OPEN_FILE_NAVIGATOR_EVENT = 'lyricdisplay:open-file-navigator';
export const OPEN_FILE_SAVE_NAVIGATOR_EVENT = 'lyricdisplay:open-file-save-navigator';

export function mergeFileNavigatorStatus(previousStatus = {}, nextStatus = {}) {
  const changed = Object.keys(nextStatus).some((key) => !Object.is(previousStatus[key], nextStatus[key]));
  return changed ? { ...previousStatus, ...nextStatus } : previousStatus;
}

/** Paths from different views can differ in slashes, and on Windows in capitals. */
export function getNavigatorPathKey(filePath = '') {
  const value = String(filePath || '');
  const isWindowsPath = /^[a-z]:|\\/i.test(value);
  return isWindowsPath ? value.replace(/\\/g, '/').toLowerCase() : value;
}

export function isNavigatorPathWithin(filePath, folderPath) {
  const key = getNavigatorPathKey(filePath);
  const folderKey = getNavigatorPathKey(folderPath).replace(/\/+$/, '');
  return key === folderKey || key.startsWith(`${folderKey}/`);
}

/**
 * Add songs to an ordered selection, up to a limit. Folders, missing files, and songs that are
 * already selected are passed over.
 */
export function addNavigatorPicks(picks, entries, limit = Infinity) {
  const known = new Set(picks.map((pick) => getNavigatorPathKey(pick.filePath)));
  const added = [];
  for (const entry of entries) {
    if (picks.length + added.length >= limit) break;
    if (!entry || entry.kind === 'folder' || entry.missing) continue;
    const key = getNavigatorPathKey(entry.filePath);
    if (known.has(key)) continue;
    known.add(key);
    added.push(entry);
  }
  return added.length > 0 ? [...picks, ...added] : picks;
}

export function removeNavigatorPicks(picks, entries) {
  const removed = new Set(entries.map((entry) => getNavigatorPathKey(entry.filePath)));
  return picks.filter((pick) => !removed.has(getNavigatorPathKey(pick.filePath)));
}

export function toggleNavigatorPick(picks, entry, limit) {
  const remaining = removeNavigatorPicks(picks, [entry]);
  return remaining.length < picks.length ? remaining : addNavigatorPicks(picks, [entry], limit);
}

/** The loaded files in the order their songs were picked, whichever way each one was read. */
export function collectNavigatorPickFiles(picks, openedFiles = []) {
  const openedByPath = new Map(openedFiles.map((file) => [getNavigatorPathKey(file.requestedPath || file.filePath), file]));
  return picks
    .map((pick) => pick.file || openedByPath.get(getNavigatorPathKey(pick.filePath)))
    .filter(Boolean);
}

export function getFolderSelectionNotice(selection) {
  if (!selection) return null;
  const addedCount = Math.max(0, Number(selection.addedCount) || 0);
  const skipped = Array.isArray(selection.skipped) ? selection.skipped : [];
  if (Number(selection.requestedCount) <= 1 && skipped.length === 0) return null;
  if (skipped.length === 0) {
    return {
      title: `${addedCount} folders indexed`,
      message: 'The selected folders are ready to search.',
      variant: 'success',
    };
  }
  const firstReason = skipped[0]?.reason || 'One or more folders could not be indexed.';
  return {
    title: addedCount > 0
      ? `${addedCount} indexed, ${skipped.length} skipped`
      : 'No folders were added',
    message: skipped.length === 1
      ? firstReason
      : `${firstReason} ${skipped.length - 1} other ${skipped.length - 1 === 1 ? 'folder was' : 'folders were'} skipped.`,
    variant: 'warning',
  };
}

export function canUseFileNavigator() {
  return Boolean(window?.electronAPI?.fileNavigator?.getState);
}

export function openFileNavigator({ destination, maxSelections } = {}) {
  if (!canUseFileNavigator()) return false;
  window.dispatchEvent(new CustomEvent(OPEN_FILE_NAVIGATOR_EVENT, {
    detail: { destination, maxSelections },
  }));
  return true;
}

export function saveWithFileNavigator({
  suggestedName,
  extension,
  availableExtensions,
  initialDirectory = null,
  contentByExtension = null,
} = {}) {
  if (!canUseFileNavigator() || !window.electronAPI?.fileNavigator?.prepareSave) {
    return Promise.resolve({ unavailable: true });
  }

  return new Promise((resolve) => {
    window.dispatchEvent(new CustomEvent(OPEN_FILE_SAVE_NAVIGATOR_EVENT, {
      detail: {
        suggestedName,
        extension,
        availableExtensions,
        initialDirectory,
        contentByExtension,
        onComplete: resolve,
      },
    }));
  });
}
