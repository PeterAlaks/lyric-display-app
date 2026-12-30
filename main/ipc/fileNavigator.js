import { BrowserWindow, ipcMain, shell } from 'electron';
import { nativeDialog } from '../modalBridge.js';
import path from 'path';
import { stat } from 'fs/promises';
import {
  addFileNavigatorRoots,
  browseFileNavigator,
  convertLibraryTextSongsToLdsong,
  createFileNavigatorLyricsFolder,
  getFileNavigatorPreview,
  getFileNavigatorSaveDestinations,
  getFileNavigatorState,
  prepareFileNavigatorSave,
  rebuildFileNavigatorIndex,
  removeFileNavigatorRoot,
  resolveFileNavigatorSelection,
  searchFileNavigator,
} from '../fileNavigator.js';
import { readLyricsFileFromPath } from '../lyricFiles.js';
import { isStorageCapacityError, toStorageWriteFailure } from '../../shared/storageErrors.js';

function errorResult(error, fallback) {
  if (isStorageCapacityError(error)) {
    return { success: false, ...toStorageWriteFailure(error, { subject: 'the file navigator index' }) };
  }
  return { success: false, error: error?.message || fallback };
}

export function registerFileNavigatorHandlers({ getMainWindow }) {
  ipcMain.handle('file-navigator:get-state', async (_event, options = {}) => {
    try {
      return { success: true, ...(await getFileNavigatorState({ prefetch: options?.prefetch === true })) };
    } catch (error) {
      return errorResult(error, 'Could not initialize the file navigator');
    }
  });

  ipcMain.handle('file-navigator:save-destinations', async (_event, preferredDirectory = null) => {
    try {
      return {
        success: true,
        destinations: await getFileNavigatorSaveDestinations(preferredDirectory),
      };
    } catch (error) {
      return errorResult(error, 'Could not load indexed save folders');
    }
  });

  ipcMain.handle('file-navigator:add-root', async (event) => {
    try {
      const senderWindow = event?.sender ? BrowserWindow.fromWebContents(event.sender) : null;
      const win = senderWindow && !senderWindow.isDestroyed()
        ? senderWindow
        : getMainWindow?.();
      const current = await getFileNavigatorState();
      const result = await nativeDialog.showOpenDialog(win || undefined, {
        title: 'Add Lyrics Folders',
        buttonLabel: 'Index selected folders',
        properties: ['openDirectory', 'multiSelections'],
        defaultPath: current.roots?.[0]?.path || undefined,
      });
      if (result.canceled || !result.filePaths?.length) {
        return { success: false, canceled: true };
      }
      return { success: true, ...(await addFileNavigatorRoots(result.filePaths)) };
    } catch (error) {
      return errorResult(error, 'Could not add the selected folders');
    }
  });

  ipcMain.handle('file-navigator:create-lyrics-folder', async () => {
    try {
      return { success: true, ...(await createFileNavigatorLyricsFolder()) };
    } catch (error) {
      return errorResult(error, 'Could not create the Lyrics folder');
    }
  });

  ipcMain.handle('file-navigator:remove-root', async (_event, rootPath) => {
    try {
      return { success: true, ...(await removeFileNavigatorRoot(rootPath)) };
    } catch (error) {
      return errorResult(error, 'Could not remove the folder');
    }
  });

  ipcMain.handle('file-navigator:reindex', async () => {
    try {
      return { success: true, ...(await rebuildFileNavigatorIndex()) };
    } catch (error) {
      return errorResult(error, 'Could not refresh the file index');
    }
  });

  ipcMain.handle('file-navigator:convert-text-songs', async () => {
    try {
      return { success: true, ...(await convertLibraryTextSongsToLdsong()) };
    } catch (error) {
      return errorResult(error, 'Could not convert library songs');
    }
  });

  ipcMain.handle('file-navigator:search', async (_event, payload = {}) => {
    try {
      return { success: true, results: await searchFileNavigator(payload) };
    } catch (error) {
      return errorResult(error, 'Could not search indexed lyric files');
    }
  });

  ipcMain.handle('file-navigator:browse', async (_event, directoryPath) => {
    try {
      return { success: true, ...(await browseFileNavigator(directoryPath)) };
    } catch (error) {
      return errorResult(error, 'Could not browse the selected folder');
    }
  });

  ipcMain.handle('file-navigator:preview', async (_event, filePath) => {
    try {
      return { success: true, ...(await getFileNavigatorPreview(filePath)) };
    } catch (error) {
      return errorResult(error, 'Could not preview the selected file');
    }
  });

  ipcMain.handle('file-navigator:prepare-save', async (_event, payload = {}) => {
    try {
      return { success: true, ...(await prepareFileNavigatorSave(payload)) };
    } catch (error) {
      return errorResult(error, 'Could not use the selected save destination');
    }
  });

  ipcMain.handle('file-navigator:open', async (_event, filePath) => {
    try {
      const resolved = await resolveFileNavigatorSelection(filePath);
      const payload = await readLyricsFileFromPath(resolved);
      return { success: true, ...payload };
    } catch (error) {
      return errorResult(error, 'Could not load the selected lyrics file');
    }
  });

  ipcMain.handle('file-navigator:open-many', async (_event, filePaths = []) => {
    try {
      const requestedPaths = [...new Set((Array.isArray(filePaths) ? filePaths : [])
        .filter((filePath) => typeof filePath === 'string' && filePath.trim()))]
        .slice(0, 100);
      if (requestedPaths.length === 0) throw new Error('No lyric files selected');
      // One moved or empty song should not cost the operator the rest of the selection.
      const failed = [];
      const loaded = await Promise.all(requestedPaths.map(async (filePath) => {
        try {
          const resolved = await resolveFileNavigatorSelection(filePath);
          const payload = await readLyricsFileFromPath(resolved, {
            remember: false,
            grantWrite: false,
          });
          if (!payload.content) throw new Error('The file is empty');
          const fileStat = await stat(resolved);
          return {
            name: payload.fileName,
            content: payload.content,
            fileType: payload.fileType,
            filePath: payload.filePath,
            requestedPath: filePath,
            lastModified: fileStat.mtimeMs,
          };
        } catch (error) {
          failed.push({
            filePath,
            fileName: path.basename(filePath),
            error: error?.code === 'ENOENT' ? 'The file was moved or deleted' : (error?.message || 'Could not be read'),
          });
          return null;
        }
      }));
      return { success: true, files: loaded.filter(Boolean), failed };
    } catch (error) {
      return errorResult(error, 'Could not load the selected lyric files');
    }
  });

  ipcMain.handle('file-navigator:reveal', async (_event, filePath) => {
    try {
      const resolved = await resolveFileNavigatorSelection(filePath);
      shell.showItemInFolder(resolved);
      return { success: true };
    } catch (error) {
      return errorResult(error, 'Could not reveal the selected file');
    }
  });
}
