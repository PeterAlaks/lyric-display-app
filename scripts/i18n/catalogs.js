/**
 * Keeps shared/locales/*.json in step with the interface text.
 *
 *   npm run i18n:check   report missing, unused and malformed translations
 *   npm run i18n:sync    also write missing messages to the catalogs (empty, so English shows) and drop unused ones
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES } from '../../shared/i18n.js';
import { analyzeSource } from './compiler.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SOURCE_DIRECTORIES = ['src', 'shared', 'main', 'server', 'preloads'];
const SKIPPED = new Set(['node_modules', 'data', 'locales', 'i18n.js', 'repeatableSections.js', 'structureTags.js']);

function* sourceFiles(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (SKIPPED.has(entry.name)) continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) yield* sourceFiles(file);
    else if (/\.(?:jsx?|cjs)$/.test(entry.name)) yield file;
  }
}

/** Every translatable message with the places that use it, plus code that depends on displayed English text. */
export function collectMessages() {
  const messages = new Map();
  const conflicts = [];
  const files = [...SOURCE_DIRECTORIES.flatMap((directory) => [...sourceFiles(path.join(root, directory))]), path.join(root, 'main.js')];
  for (const file of files) {
    const location = path.relative(root, file).replace(/\\/g, '/');
    const result = analyzeSource(fs.readFileSync(file, 'utf8'), { isModule: !file.endsWith('.cjs') });
    for (const { message, line } of result.messages) {
      if (!messages.has(message)) messages.set(message, []);
      messages.get(message).push(`${location}:${line}`);
    }
    if (/^(?:src|shared)\//.test(location)) {
      conflicts.push(...result.conflicts.map(({ text, line }) => `${location}:${line} compares displayed text: ${text}`));
    }
  }
  return { messages, conflicts };
}

export const catalogPath = (language) => path.join(root, 'shared', 'locales', `${language}.json`);
export const translatedLanguages = SUPPORTED_LANGUAGES.map(({ code }) => code).filter((code) => code !== DEFAULT_LANGUAGE);

const readCatalog = (language) => (
  fs.existsSync(catalogPath(language)) ? JSON.parse(fs.readFileSync(catalogPath(language), 'utf8')) : {}
);

/** A translation must keep the same values and markup ranges as the English text, in any order. */
export function describeTokenMismatch(message, translation) {
  const tokens = (text) => (text.match(/\{\d+\}|<\/?\d+>/g) || []).sort().join(' ');
  const expected = tokens(message);
  const actual = tokens(translation);
  if (expected === actual) return null;
  return `expected ${expected || 'no placeholders'}, found ${actual || 'none'}`;
}

export function inspectCatalog(language, messages) {
  const catalog = readCatalog(language);
  return {
    catalog,
    missing: [...messages.keys()].filter((message) => !catalog[message]),
    unused: Object.keys(catalog).filter((message) => !messages.has(message)),
    malformed: Object.entries(catalog).flatMap(([message, translation]) => {
      const problem = translation && describeTokenMismatch(message, translation);
      return problem ? [`${JSON.stringify(message)}: ${problem}`] : [];
    }),
  };
}

export function writeCatalog(language, catalog, messages) {
  const entries = [...messages.keys()].map((message) => [message, catalog[message] || '']);
  fs.mkdirSync(path.dirname(catalogPath(language)), { recursive: true });
  fs.writeFileSync(catalogPath(language), `${JSON.stringify(Object.fromEntries(entries), null, 2)}\n`);
}

function run({ sync }) {
  const { messages, conflicts } = collectMessages();
  let failed = conflicts.length > 0;
  conflicts.forEach((conflict) => console.error(conflict));
  console.log(`${messages.size} messages in the interface`);

  for (const language of translatedLanguages) {
    const { catalog, missing, unused, malformed } = inspectCatalog(language, messages);
    console.log(`${language}: ${messages.size - missing.length} translated, ${missing.length} missing, ${unused.length} unused`);
    missing.slice(0, 20).forEach((message) => console.log(`  missing ${JSON.stringify(message)} (${messages.get(message)[0]})`));
    if (missing.length > 20) console.log(`  …and ${missing.length - 20} more`);
    malformed.forEach((problem) => console.error(`  malformed ${problem}`));
    failed ||= malformed.length > 0;
    if (sync) writeCatalog(language, catalog, messages);
  }
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run({ sync: process.argv.includes('--sync') });
}
