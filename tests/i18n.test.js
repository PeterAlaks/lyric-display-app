import assert from 'node:assert/strict';
import fs from 'node:fs';
import test, { afterEach } from 'node:test';
import {
  getFormattingLocale,
  getLanguage,
  localizeIndexHtml,
  normalizeLanguage,
  resolveLanguagePreference,
  setLanguage,
  SUPPORTED_LANGUAGES,
  t,
  translateMessage,
} from '../shared/i18n.js';
import { collectMessages, inspectCatalog, translatedLanguages } from '../scripts/i18n/catalogs.js';
import { analyzeSource, translateInterfaceText } from '../scripts/i18n/compiler.js';

afterEach(() => setLanguage('en'));

const messagesIn = (code) => analyzeSource(code).messages.map(({ message }) => message);
const compile = (code, file = 'src/Example.jsx') => translateInterfaceText({ root: '/app', runtime: '/app/src/lib/i18n.js' })
  .transform(code, `/app/${file}`)?.code;

test('language tags resolve to a supported language and never to the wrong Chinese script', () => {
  assert.equal(normalizeLanguage('fr-CA'), 'fr');
  assert.equal(normalizeLanguage('ja_JP'), 'ja');
  assert.equal(normalizeLanguage('zh'), 'zh-CN');
  assert.equal(normalizeLanguage('zh-Hans-SG'), 'zh-CN');
  assert.equal(normalizeLanguage('zh-TW'), 'en');
  assert.equal(normalizeLanguage('zh-Hant-HK'), 'en');
  assert.equal(normalizeLanguage('de'), 'en');
  assert.equal(normalizeLanguage(undefined), 'en');
});

test('the system preference uses the first language the user reads that LyricDisplay supports', () => {
  assert.equal(resolveLanguagePreference('system', ['de-DE', 'ja-JP', 'en-US']), 'ja');
  assert.equal(resolveLanguagePreference('system', ['en-GB', 'fr-FR']), 'en');
  assert.equal(resolveLanguagePreference('system', ['zh-TW', 'en-US']), 'en');
  assert.equal(resolveLanguagePreference('system', []), 'en');
  assert.equal(resolveLanguagePreference('es', ['ja-JP']), 'es');
  assert.equal(resolveLanguagePreference('unknown', ['ja-JP']), 'en');
});

test('translations fill values in any order and fall back to English', () => {
  setLanguage('ja', { 'Delete {0} from {1}': '{1}から{0}を削除', Save: '保存', Empty: '' });
  assert.equal(getLanguage(), 'ja');
  assert.equal(getFormattingLocale(), 'ja');
  assert.equal(t('Save'), '保存');
  assert.equal(t('Empty'), 'Empty');
  assert.equal(t('Not translated {0}', [3]), 'Not translated 3');
  assert.equal(t('Delete {0} from {1}', ['A', 'B']), 'BからAを削除');

  setLanguage('en');
  assert.equal(getFormattingLocale(), undefined, 'English keeps the regional formats of the system');
  assert.equal(t('Save'), 'Save');
});

test('finished messages from the main process and server are translated when displayed', () => {
  setLanguage('es', {
    'File not found': 'Archivo no encontrado',
    'Could not open {0}: {1}': 'No se pudo abrir {0}: {1}',
    '{0}: {1}': 'too general to match',
  });
  assert.equal(translateMessage('File not found'), 'Archivo no encontrado');
  assert.equal(translateMessage('Could not open Song (1).txt: File not found'), 'No se pudo abrir Song (1).txt: Archivo no encontrado');
  assert.equal(translateMessage('EACCES: denied'), 'EACCES: denied');
  assert.equal(translateMessage(null), null);
});

test('web clients receive the language in the page', () => {
  const html = '<!DOCTYPE html>\n<html lang="en">\n<head></head></html>';
  assert.match(localizeIndexHtml(html, 'zh-CN'), /<html lang="zh-CN">/);
  assert.equal(localizeIndexHtml(html, 'en'), html);
});

test('interface text is found in markup, text attributes, text properties, and messages', () => {
  assert.deepEqual(messagesIn('<Button title="Save song" className="Big Red" size="sm">Save now</Button>'), ['Save song', 'Save now']);
  assert.deepEqual(messagesIn("showToast({ title: 'File saved', message: `Saved ${name}`, variant: 'success' })"), ['File saved', 'Saved {0}']);
  assert.deepEqual(messagesIn("const statusLabel = ok ? 'All good' : 'Not ready'"), ['All good', 'Not ready']);
  assert.deepEqual(messagesIn("throw new Error('Could not connect')"), ['Could not connect']);
  assert.deepEqual(messagesIn("console.log('Connected to server'); const id = 'Some Id'"), []);
  assert.deepEqual(messagesIn('<p><code>npm run dev</code></p>'), []);
  assert.deepEqual(messagesIn("const label = 'Kept as is'; // i18n-ignore"), []);
  assert.deepEqual(messagesIn("const DOCK_LABELS = [['top', 'Top left']]; notes.push('Chords removed')"), ['Top left', 'Chords removed']);
  assert.deepEqual(messagesIn("const label = React.useMemo(() => (busy ? 'Starting…' : `${time}${late ? ' or later' : ''}`), [])"), ['Starting…', 'or later']);
});

test('names given to new song sections stay in English because songs save and recognize them', () => {
  assert.deepEqual(messagesIn("addSection({ label: 'Verse 1' }); const sectionLabel = `Verse ${number}`;"), []);
});

test('sentences stay whole around values, inline markup, and plurals', () => {
  assert.deepEqual(messagesIn('<p>\n  Open the <b>Sources</b> panel in {app}.\n</p>'), ['Open the <0>Sources</0> panel in {1}.']);
  assert.deepEqual(messagesIn('<Button><Icon /> Save</Button>'), ['Save']);
  assert.deepEqual(messagesIn('<p><b>{name}</b> will be replaced.</p>'), ['{0} will be replaced.']);
  assert.deepEqual(messagesIn('<p>Continue in <b>Settings</b></p>'), ['Continue in <0>Settings</0>']);
  assert.deepEqual(messagesIn('<p><b>Tip:</b> Use fewer words.</p>'), ['Tip:', 'Use fewer words.']);
  assert.deepEqual(messagesIn("const label = `${n} song${n === 1 ? '' : 's'} added`"), ['{0} song added', '{0} songs added']);
  assert.deepEqual(messagesIn("<p>{n} item{n === 1 ? '' : 's'}</p>"), ['{0} item', '{0} items']);
});

test('compiled source calls the runtime and leaves data untouched', () => {
  const compiled = compile("const a = { id: 'main', title: 'Main output' };\nexport const B = () => <p>Hello <i>{name}</i> there</p>;");
  assert.match(compiled, /id: 'main', title: __t\("Main output"\)/);
  assert.match(compiled, /import \{ .*__t.* \} from "\/app\/src\/lib\/i18n\.js"/);
  assert.equal(compile("export const title = 'Verse One';", 'shared/lyricsParsing/tags.js'), undefined);
  assert.equal(compile('export const value = 1;'), undefined);
});

test('messages from elsewhere are translated where they are shown', () => {
  assert.match(compile('export const A = () => <p>{result?.error}</p>;'), /<p>\{__translateMessage\(result\?\.error\)\}<\/p>/);
  assert.match(compile("showToast({ title: 'Export failed', message: result.error || 'Unknown problem' });"), /message: __translateMessage\(result\.error\) \|\| __t\("Unknown problem"\)/);
  assert.equal(compile('log({ code: error.code });'), undefined);
});

test('code never compares displayed text with an English literal', () => {
  assert.equal(analyzeSource("if (statusLabel === 'All good') run()").conflicts.length, 1);
  assert.deepEqual(collectMessages().conflicts, []);
});

test('every catalog is well formed and has no dead entries', () => {
  const { messages } = collectMessages();
  assert.deepEqual(translatedLanguages, SUPPORTED_LANGUAGES.map(({ code }) => code).slice(1));
  for (const language of translatedLanguages) {
    const { malformed, unused } = inspectCatalog(language, messages);
    assert.deepEqual(malformed, [], `${language} placeholders must match the English text`);
    // New English text may ship before its translation, but renamed text must not leave dead entries behind.
    assert.deepEqual(unused.slice(0, 5), [], `run npm run i18n:sync to clean ${language}`);
  }
});

test('the packaged app includes the catalogs and every language loads through one path', () => {
  const root = new URL('../', import.meta.url);
  const packageJson = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8'));
  assert.ok(packageJson.build.files.includes('shared/**/*'));
  const mainEntry = fs.readFileSync(new URL('src/main.jsx', root), 'utf8');
  assert.match(mainEntry, /await loadInterfaceLanguage\(\);[\s\S]*import\('\.\/App'\)/, 'labels are read once, so the language must load before the app');
});
