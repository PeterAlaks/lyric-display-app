import { createElement, Fragment } from 'react';
import {
  DEFAULT_LANGUAGE,
  getFormattingLocale,
  getLanguage,
  lookupMessage,
  normalizeLanguage,
  setLanguage,
  t,
  translateMessage,
} from '../../shared/i18n.js';

export { getFormattingLocale, getLanguage, t, translateMessage };

const catalogs = import.meta.glob('../../shared/locales/*.json', { import: 'default' });

/**
 * Loads the interface language. Call it before importing any interface module, because labels defined at the
 * top of a module are read once. Desktop windows get the language from the preload script; phones, browser
 * sources and other web clients get it from the page the server sends them.
 */
export async function loadInterfaceLanguage() {
  const language = normalizeLanguage(window.electronAPI?.language || document.documentElement.lang);
  document.documentElement.lang = language;
  if (language === DEFAULT_LANGUAGE) return;
  try {
    setLanguage(language, await catalogs[`../../shared/locales/${language}.json`]());
  } catch (error) {
    document.documentElement.lang = DEFAULT_LANGUAGE;
    console.error(`[i18n] Could not load the ${language} translation; using English:`, error);
  }
}

/** Splits a message into text, `{0}` values and `<0>…</0>` ranges. */
function buildParts(message, values) {
  const parts = [];
  const token = /\{(\d+)\}|<(\d+)>([\s\S]*?)<\/\2>/g;
  let cursor = 0;
  let match;
  while ((match = token.exec(message))) {
    if (match.index > cursor) parts.push(message.slice(cursor, match.index));
    if (match[1] !== undefined) {
      parts.push(values[match[1]]);
    } else {
      const wrap = values[match[2]];
      const content = joinParts(buildParts(match[3], values));
      parts.push(typeof wrap === 'function' ? wrap(content) : content);
    }
    cursor = token.lastIndex;
  }
  if (cursor < message.length) parts.push(message.slice(cursor));
  return parts;
}

/** Plain text stays a string, which components that inspect their children rely on. */
function joinParts(parts) {
  const isMarkup = parts.some((part) => part !== null && typeof part === 'object');
  if (isMarkup) return createElement(Fragment, null, ...parts);
  return parts.map((part) => (part === null || part === undefined || typeof part === 'boolean' ? '' : String(part))).join('');
}

/** Translates a sentence that contains React nodes. The build step generates these calls from JSX. */
export const rich = (message, values = []) => joinParts(buildParts(lookupMessage(message), values));
