import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  getWindowPreloadRole,
  getWindowProfileKey,
  getWindowSizeProfile,
  isTimeDisplayRoute,
  normalizeWindowZoomFactor,
  resolveWindowBackgroundColor,
  resolveWindowBoundsForWorkArea,
  shouldDisableBackgroundThrottling,
  stepWindowZoomFactor,
} from '../main/windowSecurity.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');

test('passive display preload excludes control, file, NDI, and update mutation channels', () => {
  const source = read('preloads/passive.cjs');
  for (const forbidden of [
    'write-file',
    'file-navigator:',
    'display:project-output',
    'ndi:set-output-enabled',
    'osc:enable',
    'security:rotate-jwt-and-restart',
    'updater:install',
    'updater:set-session-active',
    'app:renderer-ready',
    'app:logs:clear',
    'app:data:reset-and-relaunch',
  ]) {
    assert.equal(source.includes(forbidden), false, forbidden);
  }
  assert.equal(source.includes('token-store:get'), true);
  assert.equal(source.includes('preferences:get-advanced-settings'), true);
  assert.equal(source.includes('preferences:get-category'), false);
});

test('only the control preload can report main-window startup readiness', () => {
  const control = read('preload.js');
  const loading = read('preloads/loading.cjs');

  assert.equal(control.includes("ipcRenderer.send('app:renderer-ready'"), true);
  assert.equal(control.includes("ipcRenderer.invoke('app:logs:clear')"), true);
  assert.equal(control.includes("ipcRenderer.invoke('app:data:reset-and-relaunch')"), true);
  assert.equal(loading.includes('app:renderer-ready'), false);
});

test('data-document preloads expose only their role-specific IPC channels', () => {
  const browser = read('preloads/browser.cjs');
  const loading = read('preloads/loading.cjs');
  const updater = read('preloads/updater.cjs');

  assert.equal(browser.includes('browser-nav'), true);
  assert.equal(browser.includes('token-store:'), false);
  assert.equal(loading.includes('loading-status'), true);
  assert.equal(loading.includes('ipcRenderer.invoke'), false);
  assert.equal(updater.includes('updater:install'), true);
  assert.equal(updater.includes('write-file'), false);
});

test('packaging includes role-specific preload files inside ASAR', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.build.files.includes('preloads/**/*'), true);
  assert.equal(pkg.build.asarUnpack, undefined);
  assert.equal(pkg.build.directories.output, 'release');
});

test('window routes receive control, passive, or no preload by role', () => {
  assert.equal(getWindowPreloadRole('/'), 'control');
  assert.equal(getWindowPreloadRole('/timer-control'), 'control');
  assert.equal(getWindowPreloadRole('/output1?projection=true'), 'passive');
  assert.equal(getWindowPreloadRole('/output12'), 'passive');
  assert.equal(getWindowPreloadRole('/stage'), 'passive');
  assert.equal(getWindowPreloadRole('/time'), 'passive');
  assert.equal(getWindowPreloadRole('/preview?projection=1'), 'passive');
  assert.equal(getWindowPreloadRole('/lyric-video-live-output'), 'passive');
  assert.equal(getWindowPreloadRole('/lyric-video-export-frame'), 'none');
});

test('time displays remain unthrottled with or without projection mode', () => {
  assert.equal(isTimeDisplayRoute('/time'), true);
  assert.equal(isTimeDisplayRoute('/time?escapeHint=1'), true);
  assert.equal(isTimeDisplayRoute('/timer-control'), false);

  assert.equal(shouldDisableBackgroundThrottling('/time'), true);
  assert.equal(shouldDisableBackgroundThrottling('/time?projection=1'), true);
  assert.equal(shouldDisableBackgroundThrottling('/output1', { projection: true }), true);
  assert.equal(shouldDisableBackgroundThrottling('/output1'), false);
});

test('native output preview windows use a black backing surface', () => {
  for (const route of ['/output1', '/output6', '/stage', '/time', '/preview', '/lyric-video-live-output']) {
    assert.equal(resolveWindowBackgroundColor(route), '#000000', route);
  }

  assert.equal(resolveWindowBackgroundColor('/output1?preview=true'), '#000000');
  assert.equal(resolveWindowBackgroundColor('/output1', { projection: true }), '#000000');
  assert.equal(resolveWindowBackgroundColor('/output1', { backgroundColor: '#123456' }), '#123456');
  assert.equal(resolveWindowBackgroundColor('/', { development: true }), '#ffffff');
  assert.equal(resolveWindowBackgroundColor('/'), '#fafafa');
  assert.equal(resolveWindowBackgroundColor('/', { darkMode: true }), '#18181b');
  assert.equal(resolveWindowBackgroundColor('/', { darkMode: true, development: true }), '#18181b');
  assert.equal(resolveWindowBackgroundColor('/output1', { darkMode: false }), '#000000');
});

test('control windows open larger on roomy displays and stay centred in the work area', () => {
  const main = getWindowSizeProfile('/');
  const fullHd = { x: 0, y: 0, width: 1920, height: 1032 };
  const bounds = resolveWindowBoundsForWorkArea(fullHd, main);

  assert.ok(bounds.width > 1280, `width ${bounds.width}`);
  assert.ok(bounds.height > 760, `height ${bounds.height}`);
  assert.ok(bounds.width <= fullHd.width && bounds.height <= fullHd.height);
  assert.equal(bounds.x, Math.round((fullHd.width - bounds.width) / 2));
  assert.equal(bounds.y, Math.round((fullHd.height - bounds.height) / 2));

  const secondDisplay = resolveWindowBoundsForWorkArea({ x: 1920, y: 0, width: 1920, height: 1032 }, main);
  assert.equal(secondDisplay.x, 1920 + bounds.x);

  const huge = resolveWindowBoundsForWorkArea({ x: 0, y: 0, width: 3840, height: 2112 }, main);
  assert.equal(huge.width, main.maxWidth);
  assert.equal(huge.height, main.maxHeight);
});

test('control windows never open larger than a small laptop work area', () => {
  const main = getWindowSizeProfile('/');
  const laptop = { x: 0, y: 0, width: 1366, height: 728 };
  const bounds = resolveWindowBoundsForWorkArea(laptop, main);

  assert.equal(bounds.width, main.width);
  assert.equal(bounds.height, laptop.height);
  assert.ok(bounds.minHeight <= laptop.height);

  const tiny = resolveWindowBoundsForWorkArea({ x: 0, y: 0, width: 900, height: 600 }, main);
  assert.equal(tiny.width, 900);
  assert.equal(tiny.minWidth, 900);
  assert.equal(tiny.minHeight, 600);
});

test('timer control and OBS setup windows have their own size profiles; outputs keep fixed sizes', () => {
  const timer = getWindowSizeProfile('/timer-control');
  const obs = getWindowSizeProfile('/obs-setup?step=1');
  assert.ok(timer && obs);
  assert.notEqual(timer, getWindowSizeProfile('/'));
  assert.ok(resolveWindowBoundsForWorkArea({ x: 0, y: 0, width: 1920, height: 1032 }, timer).width > 1200);
  assert.equal(getWindowSizeProfile('/output1'), null);
  assert.equal(getWindowSizeProfile('/stage'), null);
  assert.equal(getWindowSizeProfile('/time'), null);
});

test('control windows remember zoom per window type; output windows never take one', () => {
  assert.equal(getWindowProfileKey('/'), 'main');
  assert.equal(getWindowProfileKey('/new-song'), 'main');
  assert.equal(getWindowProfileKey('/lyric-video-studio?file=a'), 'main');
  assert.equal(getWindowProfileKey('/timer-control'), 'timerControl');
  assert.equal(getWindowProfileKey('/obs-setup/'), 'obsSetup');
  for (const route of ['/output1', '/stage', '/time-display', '/preview']) {
    assert.equal(getWindowProfileKey(route), null, route);
  }
});

test('window zoom steps in tenths without float drift and stays within limits', () => {
  assert.equal(stepWindowZoomFactor(1, 'in'), 1.1);
  assert.equal(stepWindowZoomFactor(stepWindowZoomFactor(1, 'in'), 'in'), 1.2);
  assert.equal(stepWindowZoomFactor(0.7, 'out'), 0.6);
  assert.equal(stepWindowZoomFactor(2.95, 'in'), 3);
  assert.equal(stepWindowZoomFactor(0.35, 'out'), 0.3);
  assert.equal(stepWindowZoomFactor(1.7, 'reset'), 1);

  assert.equal(normalizeWindowZoomFactor('not a number'), 1);
  assert.equal(normalizeWindowZoomFactor(-2), 1);
  assert.equal(normalizeWindowZoomFactor(9), 3);
  assert.equal(normalizeWindowZoomFactor(1.234), 1.23);
});

test('every window zooms on its own so control-panel zoom never reaches output windows', () => {
  // All windows load from one origin, and Chromium shares zoom per origin unless a window opts out.
  const windowsSource = read('main/windows.js');
  const windowIpcSource = read('main/ipc/window.js');
  assert.match(windowsSource, /webContents\.setZoomMode\('isolated'\)/);
  assert.match(windowsSource, /getSavedWindowZoom\(zoomProfileKey\)/);
  assert.match(windowIpcSource, /stepWindowZoomFactor\(/);
  assert.match(windowIpcSource, /saveWindowZoomPreference\(/);
});
