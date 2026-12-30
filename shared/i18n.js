/**
 * Translation runtime shared by the renderer and the main process.
 *
 * Catalogs map the English text to its translation, so English needs no catalog and anything missing stays
 * readable. The language is set once, before any interface code runs; changing it takes effect on restart.
 * See docs/LOCALIZATION.md.
 */

export const DEFAULT_LANGUAGE = 'en';

/** `name` is always written in the language itself so people can find theirs from any other language. */
export const SUPPORTED_LANGUAGES = Object.freeze([
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Español' },
  { code: 'fr', name: 'Français' },
  { code: 'zh-CN', name: '简体中文' },
  { code: 'ja', name: '日本語' },
]);

/** Preference value that follows the language of the operating system. */
export const SYSTEM_LANGUAGE = 'system';

export const LANGUAGE_ENV = 'LYRICDISPLAY_LANGUAGE';
export const SYSTEM_LANGUAGE_ENV = 'LYRICDISPLAY_SYSTEM_LANGUAGE';

/** Accepts any language tag, such as "fr-CA" or "zh-Hans-SG", and returns a supported code. */
export function normalizeLanguage(language) {
  const tag = typeof language === 'string' ? language.trim().toLowerCase().replace(/_/g, '-') : '';
  const exact = SUPPORTED_LANGUAGES.find(({ code }) => code.toLowerCase() === tag);
  if (exact) return exact.code;
  // Traditional Chinese readers are better served by English than by the wrong script.
  if (/^zh-(?:hant|tw|hk|mo)\b/.test(tag)) return DEFAULT_LANGUAGE;
  const base = tag.split('-')[0];
  return SUPPORTED_LANGUAGES.find(({ code }) => code.split('-')[0] === base)?.code || DEFAULT_LANGUAGE;
}

/** `systemLanguages` is the user's list of languages, best first. */
export function resolveLanguagePreference(preference, systemLanguages = []) {
  if (preference !== SYSTEM_LANGUAGE) return normalizeLanguage(preference);
  for (const tag of systemLanguages) {
    const language = normalizeLanguage(tag);
    if (language !== DEFAULT_LANGUAGE || /^en\b/i.test(tag)) return language;
  }
  return DEFAULT_LANGUAGE;
}

/** The page tells web clients such as phones and OBS which language the desktop app uses. */
export const localizeIndexHtml = (html, language) => (
  html.replace(/<html lang="[^"]*"/, `<html lang="${normalizeLanguage(language)}"`)
);

let currentLanguage = DEFAULT_LANGUAGE;
let catalog = null;
let patterns = null;
const translatedMessages = new Map();
const MAX_REMEMBERED_MESSAGES = 500;
const PLACEHOLDER = /\{(\d+)\}/g;

export function setLanguage(language, messages = null) {
  currentLanguage = normalizeLanguage(language);
  catalog = currentLanguage !== DEFAULT_LANGUAGE && messages ? new Map(Object.entries(messages)) : null;
  patterns = null;
  translatedMessages.clear();
}

export const getLanguage = () => currentLanguage;

/** For Intl: English keeps the regional formats of the user's system. */
export const getFormattingLocale = () => (currentLanguage === DEFAULT_LANGUAGE ? undefined : currentLanguage);

export const lookupMessage = (message) => catalog?.get(message) || message;

/** Translates known English text. `{0}`, `{1}`… are filled from `values`. */
export function t(message, values) {
  const text = lookupMessage(message);
  return values ? text.replace(PLACEHOLDER, (match, index) => (index in values ? String(values[index]) : match)) : text;
}

function getPatterns() {
  if (patterns) return patterns;
  patterns = [];
  for (const [message, translation] of catalog) {
    if (!message.includes('{0}')) continue;
    const literal = message.replace(PLACEHOLDER, '').replace(/<\/?\d+>/g, '');
    // Too little fixed text would match unrelated messages.
    if ((literal.match(/\p{L}/gu) || []).length < 6 || /<\d+>/.test(message)) continue;
    const order = [];
    const source = message.split(/(\{\d+\})/).map((part) => {
      const placeholder = /^\{(\d+)\}$/.exec(part);
      if (!placeholder) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      order.push(Number(placeholder[1]));
      return '([\\s\\S]+?)';
    }).join('');
    patterns.push({ expression: new RegExp(`^${source}$`), order, translation, weight: literal.length });
  }
  patterns.sort((left, right) => right.weight - left.weight);
  return patterns;
}

/**
 * Translates finished English text from somewhere that does not translate, such as an error returned by the
 * main process or the server. Those stay in English at the source so logs, the API and error matching do not
 * depend on the language. Text that is not in the catalog is returned as is.
 */
export function translateMessage(text) {
  if (!catalog || typeof text !== 'string' || !text.trim()) return text;
  if (catalog.has(text)) return catalog.get(text) || text;
  if (translatedMessages.has(text)) return translatedMessages.get(text);

  let result = text;
  for (const { expression, order, translation } of getPatterns()) {
    const match = expression.exec(text);
    if (!match) continue;
    const values = [];
    order.forEach((placeholder, position) => { values[placeholder] = lookupMessage(match[position + 1]); });
    result = translation.replace(PLACEHOLDER, (placeholder, index) => values[index] ?? placeholder);
    break;
  }
  if (translatedMessages.size >= MAX_REMEMBERED_MESSAGES) translatedMessages.clear();
  translatedMessages.set(text, result);
  return result;
}
