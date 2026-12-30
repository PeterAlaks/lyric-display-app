import fs from 'node:fs';
import path from 'node:path';
import { getLanguage, localizeIndexHtml, lookupMessage } from '../shared/i18n.js';

const DOCK_FILE_NAME = 'obs-dock.html';
const DOCK_ICON_NAME = 'LyricDisplay-icon.png';
const DOCK_PORT_META = /(<meta name="lyricdisplay-port" content=")\d*(")/;
const DOCK_TRANSLATIONS = /(<script type="application\/json" id="translations">)\{\}(<\/script>)/;
/** The launcher page runs without the app, so it receives its own text when it is published. */
const DOCK_PAGE_MESSAGES = [
  'Looking for LyricDisplay...',
  'Opening the controller...',
  'Open Controller',
  'Dock Mode is not running',
  'Run npm run electron-dev:headless from the app folder.',
  'LyricDisplay is open in desktop mode',
  'Continue to switch it to Dock Mode, or switch from LyricDisplay.',
  'Continue',
  'Waiting for LyricDisplay',
  'Start LyricDisplay Dock Mode from the Start menu, or open LyricDisplay and switch to Dock Mode. This page continues by itself.',
  'Open LyricDisplay and switch to Dock Mode. This page continues by itself.',
];
const RESUME_SESSION_ENV = 'LYRICDISPLAY_RESUME_SESSION_ID';
const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const TRAY_COMMAND_PATTERN = /^LYRICDISPLAY_TRAY:(open|quit|ready)$/;

/** Folder holding the launcher page that ships with the app. */
export function getBundledDockDirectory({ execPath, platform = process.platform }) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const executableDirectory = paths.dirname(execPath);
  // macOS keeps extra files in Contents, beside the MacOS folder that holds the executable.
  return platform === 'darwin' ? paths.dirname(executableDirectory) : executableDirectory;
}

/**
 * Folder for the launcher copy that OBS is pointed at. OBS remembers the address forever, while
 * Microsoft Store and AppImage builds run from a folder that changes, so the copy lives with user data.
 */
export function getPublishedDockDirectory({
  execPath,
  userDataPath,
  localAppData = process.env.LOCALAPPDATA,
  windowsStore = process.windowsStore === true,
}) {
  if (windowsStore && localAppData) {
    // Windows hides a Store app's AppData writes from other programs, except in its own package folder.
    const packageFolder = execPath.split(/[\\/]/)
      .map((segment) => segment.match(/^(.+?)_[^_]+_[^_]+_[^_]*_([a-z0-9]+)$/i))
      .find(Boolean);
    if (packageFolder) {
      return path.win32.join(
        localAppData, 'Packages', `${packageFolder[1]}_${packageFolder[2]}`, 'LocalState', 'obs-dock'
      );
    }
  }
  return path.join(userDataPath, 'obs-dock');
}

const writeIfChanged = (filePath, content) => {
  try {
    if (fs.readFileSync(filePath).equals(content)) return;
  } catch {
  }
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporaryPath, content);
    fs.renameSync(temporaryPath, filePath);
  } finally {
    fs.rmSync(temporaryPath, { force: true });
  }
};

/** Copy the launcher page to its lasting address, stamped with the current port and interface language. */
export function publishDockLauncher({ sourceDirectory, targetDirectory, port }) {
  const page = fs.readFileSync(path.join(sourceDirectory, DOCK_FILE_NAME), 'utf8');
  if (!DOCK_PORT_META.test(page)) throw new Error('The dock launcher page has no port setting');

  const translations = JSON.stringify(Object.fromEntries(
    DOCK_PAGE_MESSAGES.map((message) => [message, lookupMessage(message)]),
  )).replace(/</g, '\\u003c');
  const publishedPage = localizeIndexHtml(page, getLanguage())
    .replace(DOCK_PORT_META, `$1${port}$2`)
    .replace(DOCK_TRANSLATIONS, (_match, open, close) => `${open}${translations}${close}`);

  fs.mkdirSync(targetDirectory, { recursive: true });
  const dockFilePath = path.join(targetDirectory, DOCK_FILE_NAME);
  writeIfChanged(dockFilePath, Buffer.from(publishedPage, 'utf8'));
  try {
    writeIfChanged(
      path.join(targetDirectory, DOCK_ICON_NAME),
      fs.readFileSync(path.join(sourceDirectory, DOCK_ICON_NAME)),
    );
  } catch (error) {
    console.warn('[OBSDock] Failed to copy the launcher icon:', error?.message || error);
  }
  return dockFilePath;
}

/** Why Dock Mode cannot register itself to start at sign-in here, or null when it can. */
export function getDockSignInStartLimitation({
  platform = process.platform,
  windowsStore = process.windowsStore === true,
} = {}) {
  if (platform === 'win32') {
    return windowsStore
      ? 'Start at Sign In is not available in the Microsoft Store version. Start Dock Mode from LyricDisplay instead.'
      : null;
  }
  // Electron ignores login arguments on macOS and has no login items on Linux.
  return 'Start at Sign In is available on Windows. On this system, start Dock Mode from LyricDisplay.';
}

/** A mode switch continues the same session, so the setlist and running timers must survive it. */
export function carrySessionAcrossRelaunch(sessionId, env = process.env) {
  env[RESUME_SESSION_ENV] = sessionId;
}

export function takeCarriedSessionId(env = process.env) {
  const sessionId = env[RESUME_SESSION_ENV];
  delete env[RESUME_SESSION_ENV];
  return UUID_PATTERN.test(sessionId || '') ? sessionId : null;
}

/** Split tray helper output into commands and log text, tolerating lines cut across chunks. */
export function createTrayOutputReader({ onCommand, onText }) {
  let pending = '';
  return (chunk) => {
    const lines = `${pending}${chunk}`.split(/\r?\n/);
    pending = lines.pop().slice(-4096);
    for (const line of lines) {
      const text = line.trim();
      const command = text.match(TRAY_COMMAND_PATTERN)?.[1];
      if (command) onCommand(command);
      else if (text) onText?.(text);
    }
  };
}
