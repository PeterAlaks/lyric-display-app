import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createNavigatorMatchSnippet,
  createNavigatorPreview,
  getNavigatorHighlightParts,
  hasNavigatorTextContent,
  locateNavigatorMatch,
  parseFileNavigatorQuery,
  prepareNavigatorSearchRecord,
  scoreNavigatorSearchRecord,
} from '../shared/fileNavigatorSearch.js';

const record = (overrides = {}) => prepareNavigatorSearchRecord({
  filePath: 'C:\\Lyrics\\Sunday\\Amazing Grace.lrc',
  rootPath: 'C:\\Lyrics',
  fileName: 'Amazing Grace.lrc',
  fileType: 'lrc',
  relativePath: 'Sunday\\Amazing Grace.lrc',
  parentPath: 'C:\\Lyrics\\Sunday',
  size: 120,
  modifiedMs: 100,
  contentText: '[00:01.00]How sweet the sound\n[00:04.00]That saved a wretch like me',
  ...overrides,
});

test('file navigator query parser supports quoted phrases and extension aliases', () => {
  assert.deepEqual(parseFileNavigatorQuery('"amazing grace" ext:markdown type:lrc'), {
    input: '"amazing grace" ext:markdown type:lrc',
    terms: ['amazing grace'],
    fileTypes: ['md', 'lrc'],
  });
});

test('file navigator search prioritizes titles while retaining content search', () => {
  const titleMatch = scoreNavigatorSearchRecord(record(), 'amazing');
  const contentMatch = scoreNavigatorSearchRecord(record({ fileName: 'Sunday Song.lrc' }), 'sweet sound');

  assert.equal(titleMatch.matchedField, 'name');
  assert.equal(contentMatch.matchedField, 'content');
  assert.ok(titleMatch.score > contentMatch.score);
});

test('file navigator title search tolerates compact queries and small typos', () => {
  assert.ok(scoreNavigatorSearchRecord(record(), 'amzgrc'));
  assert.ok(scoreNavigatorSearchRecord(record(), 'amazin'));
  assert.equal(scoreNavigatorSearchRecord(record(), 'completely unrelated'), null);
});

test('file navigator search applies type filters before scoring', () => {
  assert.ok(scoreNavigatorSearchRecord(record(), 'grace ext:lrc'));
  assert.equal(scoreNavigatorSearchRecord(record(), 'grace ext:txt'), null);
});

test('LRC previews remove timing and metadata while snippets center lyric matches', () => {
  const content = [
    '[ar:Traditional]',
    '[00:01.00]Amazing grace',
    '[00:04.00]How sweet the sound',
    '[00:08.00]That saved a wretch like me',
  ].join('\n');
  const preview = createNavigatorPreview(content, 'lrc');
  const snippet = createNavigatorMatchSnippet(content, 'sweet', 'lrc');

  assert.equal(preview.includes('[00:'), false);
  assert.equal(preview.includes('[ar:'), false);
  assert.match(preview, /Amazing grace/);
  assert.match(snippet, /How sweet the sound/);
});

test('structured songs are indexed, filterable, and previewed as readable lyrics', () => {
  assert.equal(hasNavigatorTextContent('ldsong'), true);
  assert.equal(hasNavigatorTextContent('txt'), true);
  assert.equal(hasNavigatorTextContent('docx'), false);
  assert.deepEqual(parseFileNavigatorQuery('grace type:song ext:ldsong').fileTypes, ['ldsong']);

  const content = '#LDSONG 1\n# Title: Amazing Grace\n\n[Verse 1]\nAmazing grace\n> Gracia admirable\n\[Hallelujah]';
  const preview = createNavigatorPreview(content, 'ldsong');
  assert.equal(preview.includes('#LDSONG'), false);
  assert.match(preview, /^# Title: Amazing Grace/);
  assert.match(preview, /\[Verse 1\]\nAmazing grace\n> Gracia admirable\n\[Hallelujah\]/);
});

const rank = (songs, query) => songs
  .map(([fileName, contentText]) => record({ fileName, fileType: 'txt', relativePath: fileName, contentText }))
  .map((entry) => ({ fileName: entry.fileName, ...scoreNavigatorSearchRecord(entry, query) }))
  .filter((entry) => entry.score > 0)
  .sort((a, b) => b.score - a.score);
const rankedNames = (songs, query) => rank(songs, query).map((entry) => entry.fileName);

test('apostrophes and punctuation never hide a lyric', () => {
  for (const lyric of ["Don't let go, my Lord", 'Don’t let go, my Lord', 'Dont let go my Lord']) {
    for (const query of ["don't let go my lord", 'don’t let go', 'dont let go', '"let go my lord"', 'go, my lord!']) {
      const [match] = rank([['Hold On.txt', lyric]], query);
      assert.equal(match?.matchedField, 'content', `${query} should find: ${lyric}`);
    }
  }
  // A search made only of punctuation is not a search.
  assert.deepEqual(parseFileNavigatorQuery('?!').terms, []);
});

test('a sung line ranks above titles that merely contain its small words', () => {
  const line = 'I will bless the Lord at all times';
  assert.deepEqual(rankedNames([
    ['I will build for you an altar.txt', 'Lord, bless this house at all times of the day'],
    ['Psalm 34.txt', `O taste and see\n${line}\nHis praise shall be in my mouth`],
    [`${line}.txt`, 'His praise shall be in my mouth'],
  ], line.toLowerCase()), [`${line}.txt`, 'Psalm 34.txt', 'I will build for you an altar.txt']);
});

test('real lyric matches rank above guesses at a misspelled title', () => {
  assert.deepEqual(rankedNames([
    ['Word of Life.txt', 'Speak to my heart'],
    ['Great Are You.txt', 'Lord of all creation'],
  ], 'lord'), ['Great Are You.txt', 'Word of Life.txt']);
});

test('letters inside another lyric word are not a lyric match', () => {
  assert.deepEqual(rankedNames([['Song.txt', 'My heart will sing']], 'art'), []);
  assert.deepEqual(rankedNames([['Song.txt', 'My heart will sing']], 'hear'), ['Song.txt']);
});

test('a lyric line is found even when one word is remembered wrongly', () => {
  const songs = [
    ['Amazing Grace.txt', 'I once was lost but now am found\nWas blind but now I see'],
    ['Lost and Found.txt', 'Now I was found by You, my King'],
  ];
  assert.equal(rankedNames(songs, "i once was lost but now i'm found")[0], 'Amazing Grace.txt');
  assert.equal(rankedNames(songs, 'once was gone but now am found')[0], 'Amazing Grace.txt');
  // Quoting asks for the exact words.
  assert.deepEqual(rankedNames(songs, '"once was gone but now am found"'), []);
  // Short searches stay strict.
  assert.deepEqual(rankedNames(songs, 'blind elephant'), []);
});

test('lyric phrases match across line breaks, timestamps, and section labels', () => {
  const timed = '[ti:Song]\n[00:01.00]How <00:01.20>sweet the sound\n[00:04.00]That saved a wretch like me';
  assert.equal(scoreNavigatorSearchRecord(record({ contentText: timed, fileName: 'Song.lrc' }), '"sweet the sound that saved"')?.matchedField, 'content');

  const labelled = '[Chorus]\nHoly is the Lamb\n**Pre-Chorus**\nWorthy is Your name';
  assert.deepEqual(rankedNames([['Song.txt', labelled]], '"lamb worthy"'), ['Song.txt']);
  assert.deepEqual(rankedNames([['Song.txt', labelled]], 'chorus'), []);
});

test('lyric match snippets start at the line that matched', () => {
  const content = '// KEY: G\n\nAmazing the day\n\nAll the people of the earth\n\nThere is power in the blood\n\nof Jesus the Lamb';
  assert.equal(
    createNavigatorMatchSnippet(content, 'the blood of jesus', 'txt'),
    'There is power in the blood\nof Jesus the Lamb'
  );
});

test('matched words can be located for highlighting', () => {
  const lines = ['All the people', 'There’s power in the blood', 'of Jesus'];
  const match = locateNavigatorMatch(lines.join('\n'), "there's power");
  assert.equal(match.lineIndex, 1);
  const marked = (line, position) => getNavigatorHighlightParts(line, match, position)
    .filter((part) => part.highlighted).map((part) => part.text);
  assert.deepEqual(lines.map(marked), [[], ['There’s', 'power'], []]);
  assert.equal(getNavigatorHighlightParts(lines[1], match, 1).map((part) => part.text).join(''), lines[1]);
  assert.equal(locateNavigatorMatch(lines.join('\n'), 'elephant'), null);
});

test('titles match whether or not their words are joined', () => {
  const songs = [
    ['Waymaker.txt', 'You are here'],
    ['Way Maker.txt', 'You are here'],
    ['God Will Make a Way.txt', 'Maker of heaven'],
  ];
  for (const query of ['way maker', 'waymaker', 'way mak']) {
    assert.deepEqual(rankedNames(songs, query).slice(0, 2).sort(), ['Way Maker.txt', 'Waymaker.txt'], query);
  }
});

test('an apostrophe damaged by an old text encoding still matches', () => {
  assert.deepEqual(rankedNames([['Song.txt', 'It\uFFFDs all about You']], '"it\'s all about you"'), ['Song.txt']);
});

test('invisible characters pasted from the web do not split a word', () => {
  const pasted = 'Thy pow\u00ADer through\u00ADout the uni\u200Bverse displayed';
  assert.deepEqual(rankedNames([['Song.txt', pasted]], '"power throughout the universe"'), ['Song.txt']);
  const match = locateNavigatorMatch(pasted, 'power throughout');
  assert.equal(getNavigatorHighlightParts(pasted, match, 0).filter((part) => part.highlighted).length, 2);
});
