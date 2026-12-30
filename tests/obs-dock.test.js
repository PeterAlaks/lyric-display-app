import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  carrySessionAcrossRelaunch,
  createTrayOutputReader,
  getBundledDockDirectory,
  getDockSignInStartLimitation,
  getPublishedDockDirectory,
  publishDockLauncher,
  takeCarriedSessionId,
} from '../main/obsDockRuntime.js';
import { setLanguage } from '../shared/i18n.js';
import { readDockRuntime, resolveDockSignIn, shouldReconnectDock } from '../src/utils/lyricDisplayDock.js';

test('the bundled dock launcher is found where each platform packages it', () => {
  assert.equal(
    getBundledDockDirectory({ execPath: 'C:\\Program Files\\LyricDisplay\\LyricDisplay.exe', platform: 'win32' }),
    'C:\\Program Files\\LyricDisplay',
  );
  assert.equal(
    getBundledDockDirectory({ execPath: '/Applications/LyricDisplay.app/Contents/MacOS/LyricDisplay', platform: 'darwin' }),
    '/Applications/LyricDisplay.app/Contents',
  );
  assert.equal(
    getBundledDockDirectory({ execPath: '/opt/LyricDisplay/lyricdisplay', platform: 'linux' }),
    '/opt/LyricDisplay',
  );
});

test('the dock address OBS remembers does not change when a Store update moves the app', () => {
  const addressFor = (version) => getPublishedDockDirectory({
    execPath: `C:\\Program Files\\WindowsApps\\PeterAlakembi.LyricDisplay_${version}_x64__abc123def456g\\app\\LyricDisplay.exe`,
    userDataPath: 'C:\\Users\\me\\AppData\\Roaming\\LyricDisplay',
    localAppData: 'C:\\Users\\me\\AppData\\Local',
    windowsStore: true,
  });

  assert.equal(
    addressFor('7.0.7.0'),
    'C:\\Users\\me\\AppData\\Local\\Packages\\PeterAlakembi.LyricDisplay_abc123def456g\\LocalState\\obs-dock',
  );
  assert.equal(addressFor('7.0.7.0'), addressFor('8.1.0.0'));

  const userDataPath = path.join(os.tmpdir(), 'LyricDisplay');
  assert.equal(
    getPublishedDockDirectory({ execPath: 'C:\\LyricDisplay.exe', userDataPath, windowsStore: false }),
    path.join(userDataPath, 'obs-dock'),
  );
});

test('publishing the dock launcher keeps its address and follows port changes', async () => {
  const targetDirectory = path.join(await mkdtemp(path.join(os.tmpdir(), 'lyricdisplay-dock-')), 'obs-dock');
  const sourceDirectory = path.resolve(import.meta.dirname, '..');

  try {
    const first = publishDockLauncher({ sourceDirectory, targetDirectory, port: 4000 });
    assert.match(await readFile(first, 'utf8'), /<meta name="lyricdisplay-port" content="4000"/);

    const moved = publishDockLauncher({ sourceDirectory, targetDirectory, port: 51234 });
    assert.equal(moved, first);
    assert.match(await readFile(moved, 'utf8'), /<meta name="lyricdisplay-port" content="51234"/);

    await writeFile(moved, 'damaged');
    publishDockLauncher({ sourceDirectory, targetDirectory, port: 4000 });
    assert.match(await readFile(moved, 'utf8'), /<meta name="lyricdisplay-port" content="4000"/);
  } finally {
    await rm(path.dirname(targetDirectory), { recursive: true, force: true });
  }
});

test('the published dock launcher speaks the interface language', async () => {
  const targetDirectory = path.join(await mkdtemp(path.join(os.tmpdir(), 'lyricdisplay-dock-')), 'obs-dock');
  const sourceDirectory = path.resolve(import.meta.dirname, '..');
  const readTexts = (page) => JSON.parse(page.match(/<script type="application\/json" id="translations">([\s\S]*?)<\/script>/)[1]);

  try {
    setLanguage('fr', { 'Waiting for LyricDisplay': 'En attente </script> de LyricDisplay' });
    const page = await readFile(publishDockLauncher({ sourceDirectory, targetDirectory, port: 4000 }), 'utf8');
    assert.match(page, /<html lang="fr"/);
    const texts = readTexts(page);
    assert.equal(texts['Waiting for LyricDisplay'], 'En attente </script> de LyricDisplay');

    // Every text the page shows must be one the app sends a translation for.
    const shown = [...page.matchAll(/\btext\('([^']+)'\)/g)].map((match) => match[1]);
    assert.ok(shown.length > 5);
    assert.deepEqual(shown.filter((message) => !(message in texts)), []);
  } finally {
    setLanguage('en');
    await rm(path.dirname(targetDirectory), { recursive: true, force: true });
  }
});

test('Start at Sign In is only offered where it can start Dock Mode', () => {
  assert.equal(getDockSignInStartLimitation({ platform: 'win32', windowsStore: false }), null);
  assert.match(getDockSignInStartLimitation({ platform: 'win32', windowsStore: true }), /Microsoft Store/);
  assert.match(getDockSignInStartLimitation({ platform: 'darwin' }), /Windows/);
  assert.match(getDockSignInStartLimitation({ platform: 'linux' }), /Windows/);
});

test('a mode switch hands its session to the next launch exactly once', () => {
  const env = {};
  const sessionId = '3d6f0a72-96fc-4f89-907d-735a297ce550';
  carrySessionAcrossRelaunch(sessionId, env);
  assert.equal(takeCarriedSessionId(env), sessionId);
  assert.equal(takeCarriedSessionId(env), null);

  carrySessionAcrossRelaunch('not-a-session', env);
  assert.equal(takeCarriedSessionId(env), null);
  assert.deepEqual(env, {});
});

test('tray helper commands survive being split across output chunks', () => {
  const commands = [];
  const text = [];
  const read = createTrayOutputReader({
    onCommand: (command) => commands.push(command),
    onText: (line) => text.push(line),
  });

  read('LYRICDISPLAY_TRAY:rea');
  read('dy\r\nhelper note\r\nLYRICDISPLAY_TRAY:quit\r\nLYRICDISPLAY_TRAY:format');
  assert.deepEqual(commands, ['ready', 'quit']);
  assert.deepEqual(text, ['helper note']);
  read('-disk\r\n');
  assert.deepEqual(commands, ['ready', 'quit']);
});

test('the dock tells an offline app, desktop mode, Dock Mode and another computer apart', async (t) => {
  const reply = (status, body) => ({ status, ok: status < 400, json: async () => body });
  const readWith = async (health, capabilities) => {
    t.mock.method(globalThis, 'fetch', async (url) => {
      const response = url.endsWith('/api/health/ready') ? health : capabilities;
      if (response instanceof Error) throw response;
      return response;
    });
    return readDockRuntime('http://127.0.0.1:4000');
  };
  const healthy = reply(200, { status: 'ready', serverListening: true });
  const offline = { ready: false, localAuth: false, canSwitchModes: false };

  assert.deepEqual(await readWith(new Error('refused')), offline);
  assert.deepEqual(await readWith(reply(503, {})), offline);
  assert.deepEqual(await readWith(healthy, reply(500, {})), offline);
  assert.deepEqual(
    await readWith(healthy, reply(200, { obsDockLocalAuth: false, switchToDesktopMode: true })),
    { ready: true, localAuth: false, canSwitchModes: true },
  );
  assert.deepEqual(
    await readWith(healthy, reply(200, { obsDockLocalAuth: true, switchToDesktopMode: true })),
    { ready: true, localAuth: true, canSwitchModes: true },
  );
  assert.deepEqual(await readWith(healthy, reply(403, {})), { ready: true, localAuth: false, canSwitchModes: false });
});

test('the dock skips its reconnect delay only when LyricDisplay returns or changes mode', () => {
  const offline = { ready: false, localAuth: false };
  const dockMode = { ready: true, localAuth: true };
  const desktop = { ready: true, localAuth: false };

  assert.equal(shouldReconnectDock(offline, dockMode), true);
  assert.equal(shouldReconnectDock(desktop, dockMode), true);
  assert.equal(shouldReconnectDock(dockMode, dockMode), false, 'a refused sign-in must wait its turn');
  assert.equal(shouldReconnectDock(null, dockMode), false, 'the first connection is already under way');
  assert.equal(shouldReconnectDock(dockMode, offline), false);
});

test('the dock signs in locally in Dock Mode and never repeats a refused join code', () => {
  const signIn = (options) => resolveDockSignIn({ runtime: { localAuth: false }, ...options });

  assert.deepEqual(
    resolveDockSignIn({ runtime: { localAuth: true }, linkedJoinCode: '123456' }),
    { method: 'local', joinCode: null },
  );
  assert.deepEqual(signIn({ linkedJoinCode: '123456', storedJoinCode: '654321' }), { method: 'join-code', joinCode: '123456' });
  assert.deepEqual(
    signIn({ linkedJoinCode: '123456', storedJoinCode: '654321', rejectedJoinCode: '123456' }),
    { method: 'join-code', joinCode: '654321' },
  );
  assert.deepEqual(signIn({ linkedJoinCode: '123456', rejectedJoinCode: '123456' }), { method: 'none', joinCode: null });
  assert.deepEqual(signIn({}), { method: 'none', joinCode: null });
});

test('a switch confirmation asked for while the desktop window is loading still reaches it', async (t) => {
  const handlers = new Map();
  globalThis.__modalBridgeIpc = { handle: (channel, handler) => handlers.set(channel, handler) };
  const hooks = registerHooks({
    resolve: (specifier, context, nextResolve) => (specifier === 'electron'
      ? { url: 'data:text/javascript,export const ipcMain = globalThis.__modalBridgeIpc; export const dialog = {};', shortCircuit: true }
      : nextResolve(specifier, context)),
  });
  t.after(() => { hooks.deregister(); delete globalThis.__modalBridgeIpc; });
  const { initModalBridge, requestRendererModal } = await import('../main/modalBridge.js');

  let listening = false;
  const shown = [];
  const webContents = {
    isDestroyed: () => false,
    send: (_channel, payload) => { if (listening) shown.push(payload); },
  };
  initModalBridge(() => ({ isDestroyed: () => false, webContents }));

  const answer = requestRendererModal({ title: 'Switch to Dock Mode?' }, { timeout: false });
  assert.equal(shown.length, 0);

  listening = true;
  handlers.get('modal-bridge:ready')({ sender: {} });
  assert.equal(shown.length, 0, 'another window must not receive the request');
  handlers.get('modal-bridge:ready')({ sender: webContents });
  assert.equal(shown.length, 1);
  assert.equal(shown[0].title, 'Switch to Dock Mode?');

  handlers.get('modal-bridge:resolve')({ sender: webContents }, { id: shown[0].id, result: { value: 'start-headless' } });
  assert.deepEqual((await answer).data, { value: 'start-headless' });
  handlers.get('modal-bridge:ready')({ sender: webContents });
  assert.equal(shown.length, 1, 'an answered request is not asked again after a reload');
});
