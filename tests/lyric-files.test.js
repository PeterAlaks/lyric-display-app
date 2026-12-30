import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  convertTextSongFileToLdsong,
  readLyricsFileFromPath,
  saveSongWithoutOverwriting,
  validateLyricImportPath,
  validateLyricWrite,
} from '../main/lyricFiles.js';

test('canonical lyric loader validates, reads, and grants an opened local file', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lyricdisplay-loader-'));
  const filePath = path.join(directory, 'Amazing Grace.LRC');
  const content = '[00:01.00]Amazing grace\n[00:04.00]How sweet the sound';

  try {
    await writeFile(filePath, content, 'utf8');
    const payload = await readLyricsFileFromPath(filePath, { remember: false });

    assert.equal(payload.content, content);
    assert.equal(payload.fileName, 'Amazing Grace.LRC');
    assert.equal(payload.filePath, path.resolve(filePath));
    assert.equal(payload.fileType, 'lrc');
    assert.deepEqual(validateLyricWrite(filePath, content), {
      valid: true,
      normalized: path.resolve(filePath),
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('songs saved by older Windows editors keep their apostrophes when loaded and converted', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lyricdisplay-ansi-'));
  const filePath = path.join(directory, 'Hold On.txt');
  try {
    await writeFile(filePath, Buffer.from('Don\x92t let go', 'latin1'));
    assert.equal((await readLyricsFileFromPath(filePath, { remember: false })).content, 'Don’t let go');
    const { targetPath } = await convertTextSongFileToLdsong(filePath);
    assert.match(await readFile(targetPath, 'utf8'), /Don’t let go/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('canonical lyric loader rejects unsupported local file types', async () => {
  await assert.rejects(
    validateLyricImportPath(path.join(os.tmpdir(), 'lyrics.pdf')),
    /Unsupported lyric file type/
  );
});

test('structured song files are readable and writable through granted workflows', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lyricdisplay-ldsong-'));
  const filePath = path.join(directory, 'Amazing Grace.ldsong');
  const content = '#LDSONG 1\n# Title: Amazing Grace\n\n[Verse 1]\nAmazing grace';

  try {
    await writeFile(filePath, content, 'utf8');
    const payload = await readLyricsFileFromPath(filePath, { remember: false });
    assert.equal(payload.fileType, 'ldsong');
    assert.equal(payload.content, content);
    assert.equal(validateLyricWrite(filePath, content).valid, true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a library TXT song converts into a structured .ldsong next to it, leaving the original alone', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lyricdisplay-convert-'));
  const source = path.join(directory, 'Amazing Grace.txt');
  const text = '[Verse 1]\nAmazing grace how sweet the sound\nThat saved a wretch like me\n\n[Chorus]\nMy chains are gone\n\n[Verse 2]\nTwas grace\n\n[Chorus]\nMy chains are gone\n';

  try {
    await writeFile(source, text, 'utf8');
    const result = await convertTextSongFileToLdsong(source, {
      parsingOptions: { enableSplitting: false },
      convertedOn: '2026-11-07',
    });
    const target = path.join(directory, 'Amazing Grace.ldsong');
    const written = await readFile(target, 'utf8');

    assert.deepEqual(result, { status: 'converted', sourcePath: source, targetPath: target });
    assert.match(written, /^#LDSONG 1\n# Title: Amazing Grace\n# Arrangement: Verse 1, Chorus, Verse 2, Chorus\n# Converted from TXT: 2026-11-07\n/);
    assert.equal(await readFile(source, 'utf8'), text);

    await writeFile(target, 'edited by hand', 'utf8');
    const again = await convertTextSongFileToLdsong(source, { parsingOptions: { enableSplitting: false } });
    assert.equal(again.status, 'skipped');
    assert.equal(again.reason, 'exists');
    assert.equal(await readFile(target, 'utf8'), 'edited by hand');

    const structuredTxt = path.join(directory, 'Already.txt');
    await writeFile(structuredTxt, '#LDSONG 1\n# Title: Already\n\nLine\n', 'utf8');
    const structured = await convertTextSongFileToLdsong(structuredTxt);
    assert.equal(structured.status, 'skipped');
    assert.equal(structured.reason, 'structured');

    const lrc = path.join(directory, 'Timed.lrc');
    await writeFile(lrc, '[00:01.00]Line', 'utf8');
    const timed = await convertTextSongFileToLdsong(lrc);
    assert.equal(timed.status, 'skipped');
    assert.equal(timed.reason, 'unsupported');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('songs saved from the dock never overwrite an existing library song', async () => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'lyricdisplay-dock-save-'));
  const directoryPath = path.join(parent, 'Lyrics');

  try {
    const first = await saveSongWithoutOverwriting({
      directoryPath, title: 'New: Song?', content: 'First', fileType: 'txt',
    });
    const second = await saveSongWithoutOverwriting({
      directoryPath, title: 'New: Song?', content: 'Second', fileType: 'txt',
    });

    assert.equal(first.fileName, 'New Song.txt');
    assert.equal(second.fileName, 'New Song (2).txt');
    assert.equal(await readFile(first.filePath, 'utf8'), 'First');
    assert.equal(await readFile(second.filePath, 'utf8'), 'Second');

    for (const title of ['..\\..\\escape', '../../escape', 'CON', '   ']) {
      const attempt = await saveSongWithoutOverwriting({
        directoryPath, title, content: 'x', fileType: 'txt',
      });
      assert.equal(path.dirname(attempt.filePath), directoryPath, title);
      assert.notEqual(attempt.fileName.toLowerCase(), 'con.txt');
    }
    await assert.rejects(saveSongWithoutOverwriting({
      directoryPath, title: 'Script', content: 'x', fileType: 'cmd',
    }), /file type/i);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});
