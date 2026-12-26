export const LYRIC_IMPORT_FORMATS = [
  {
    fileType: 'ldsong',
    parserType: 'ldsong',
    label: 'LyricDisplay Song',
    extensions: ['ldsong'],
  },
  {
    fileType: 'txt',
    parserType: 'txt',
    label: 'Text',
    extensions: ['txt'],
  },
  {
    fileType: 'lrc',
    parserType: 'lrc',
    label: 'LRC',
    extensions: ['lrc'],
  },
  {
    fileType: 'md',
    parserType: 'txt',
    label: 'Markdown',
    extensions: ['md', 'markdown'],
  },
  {
    fileType: 'rtf',
    parserType: 'txt',
    label: 'Rich Text',
    extensions: ['rtf'],
  },
  {
    fileType: 'docx',
    parserType: 'txt',
    label: 'Word Document',
    extensions: ['docx'],
  },
];

const FORMATS_BY_TYPE = new Map(LYRIC_IMPORT_FORMATS.map((format) => [format.fileType, format]));
const FORMATS_BY_EXTENSION = new Map(
  LYRIC_IMPORT_FORMATS.flatMap((format) => format.extensions.map((extension) => [extension, format]))
);

export const LYRIC_IMPORT_EXTENSIONS = LYRIC_IMPORT_FORMATS.flatMap((format) => format.extensions);
export const LYRIC_IMPORT_EXTENSION_PATTERN = new RegExp(
  `\\.(${LYRIC_IMPORT_EXTENSIONS.slice().sort((a, b) => b.length - a.length).join('|')})$`,
  'i'
);

export function normalizeLyricExtension(value = '') {
  return String(value || '').trim().replace(/^\./, '').toLowerCase();
}

export function getExtensionFromName(fileName = '') {
  const match = String(fileName || '').trim().match(/\.([^.\\/]+)$/);
  return match ? normalizeLyricExtension(match[1]) : '';
}

export function getLyricImportFormatForExtension(extension) {
  return FORMATS_BY_EXTENSION.get(normalizeLyricExtension(extension)) || null;
}

export function getLyricImportFormatForName(fileName) {
  return getLyricImportFormatForExtension(getExtensionFromName(fileName));
}

export function getLyricImportFormatForType(fileType) {
  return FORMATS_BY_TYPE.get(String(fileType || '').toLowerCase()) || null;
}

export function getLyricImportFormat(input = {}) {
  return getLyricImportFormatForType(input.fileType)
    || getLyricImportFormatForName(input.fileName || input.name || input.path || input.filePath)
    || null;
}

export function isSupportedLyricsImportFile(fileName) {
  return Boolean(getLyricImportFormatForName(fileName));
}

export function isSupportedLyricFileType(fileType) {
  return Boolean(getLyricImportFormatForType(fileType));
}

export function stripLyricImportExtension(fileName = '') {
  return String(fileName || '').replace(LYRIC_IMPORT_EXTENSION_PATTERN, '');
}

/**
 * A loaded song's file name with exactly one lyric extension: kept when the name already has a
 * registered one (whatever its length), added from the format otherwise. Names doubled by
 * earlier reloads, such as "Song.ldsong.ldsong", are collapsed back to one extension.
 */
export function resolveLyricImportFileName(fileName = '', fileType = 'txt') {
  let name = String(fileName || '').trim();
  if (!name) return '';
  if (!getLyricImportFormatForName(name)) {
    const extension = getLyricImportFormatForType(fileType)?.extensions?.[0] || 'txt';
    return `${name}.${extension}`;
  }
  const extension = name.slice(name.lastIndexOf('.'));
  while (name.toLowerCase().endsWith(`${extension}${extension}`.toLowerCase())) {
    name = name.slice(0, -extension.length);
  }
  return name;
}

export function getLyricParserType(fileType) {
  return getLyricImportFormatForType(fileType)?.parserType || 'txt';
}

export function getLyricFormatLabel(fileType, fallback = 'Text') {
  return getLyricImportFormatForType(fileType)?.label || fallback;
}

export function getLyricOriginLabel() {
  return 'Local';
}

export function getLyricsAcceptAttribute({ includeSetlist = false } = {}) {
  const lyricExtensions = LYRIC_IMPORT_EXTENSIONS.map((extension) => `.${extension}`);
  return includeSetlist ? [...lyricExtensions, '.ldset'].join(',') : lyricExtensions.join(',');
}

export function getLyricOpenDialogFilters() {
  return [
    { name: 'Lyric Files', extensions: LYRIC_IMPORT_EXTENSIONS },
    { name: 'LyricDisplay Songs', extensions: ['ldsong'] },
    { name: 'Text and LRC', extensions: ['txt', 'lrc'] },
    { name: 'Documents', extensions: ['docx', 'rtf', 'md', 'markdown'] },
  ];
}

export function normalizeLyricFileType({ fileType, fileName, fallback = 'txt' } = {}) {
  const explicitFormat = getLyricImportFormatForType(fileType);
  if (explicitFormat) return explicitFormat.fileType;

  const inferredFormat = getLyricImportFormatForName(fileName);
  if (inferredFormat) return inferredFormat.fileType;

  return getLyricImportFormatForType(fallback)?.fileType || 'txt';
}

/**
 * Decode the bytes of a song file. Songs are UTF-8 today, but Notepad and other older Windows
 * editors saved Windows-1252 or UTF-16, where reading as UTF-8 turns every curly apostrophe and
 * accented letter into "\uFFFD".
 * @param {ArrayBuffer | ArrayBufferView} bytes
 */
export function decodeLyricText(bytes) {
  const view = ArrayBuffer.isView(bytes)
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes || 0);
  if (view[0] === 0xff && view[1] === 0xfe) return new TextDecoder('utf-16le').decode(view);
  if (view[0] === 0xfe && view[1] === 0xff) return new TextDecoder('utf-16be').decode(view);

  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(view);
  const damaged = text.match(/\uFFFD/g)?.length || 0;
  if (damaged === 0) return text;
  // A UTF-8 song with a stray bad byte still has more good accents than bad ones.
  const intact = text.match(/[^\x00-\x7f\uFFFD]/g)?.length || 0;
  return intact > damaged ? text : new TextDecoder('windows-1252').decode(view);
}

/** Read a picked or dropped song file in the browser. */
export async function readLyricFileText(file) {
  return decodeLyricText(await file.arrayBuffer()).replace(/^\uFEFF/, '');
}
