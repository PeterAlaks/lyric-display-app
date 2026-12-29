import React from 'react';
import useLyricsStore from '../../context/LyricsStore';
import { prepareLyricTextImport } from '../../../shared/documentTextExtraction.js';
import { DockSheet, dockButtonClass, dockPrimaryButtonClass } from './DockParts';
import { cn } from '@/lib/utils';

const sanitizeSongTitle = (value) => (value || '')
  .replace(/[<>:"/\\|?*]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const hasLrcTimestamps = (content) => /^\s*\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/m.test(content || '');

const downloadInBrowser = ({ title, content, fileType }) => {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${title}.${fileType}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const fieldClass = 'rounded-lg border border-white/10 bg-white/4 text-gray-100 outline-none transition-colors placeholder:text-gray-500 focus:border-blue-500/60';

/**
 * Writes or edits a song. LyricDisplay saves the file, because OBS discards downloads started in a
 * dock without saying so.
 */
export default function DockSongEditor({
  canControl,
  initialContent = '',
  initialTitle = '',
  mode,
  onClose,
  onLoadSong,
  saveDockSong,
  showToast,
}) {
  const lyricsParsingOptions = useLyricsStore((state) => state.lyricsParsingOptions);
  const [title, setTitle] = React.useState(initialTitle);
  const [content, setContent] = React.useState(initialContent);
  const [saved, setSaved] = React.useState({ title: initialTitle, content: initialContent });
  const [busy, setBusy] = React.useState(false);
  const [confirmDiscard, setConfirmDiscard] = React.useState(false);
  const titleInputRef = React.useRef(null);

  React.useEffect(() => {
    titleInputRef.current?.focus();
  }, []);

  const hasUnsavedChanges = title !== saved.title || content !== saved.content;
  const canSubmit = canControl && !busy && Boolean(sanitizeSongTitle(title)) && Boolean(content.trim());

  const saveSong = async ({ announce = true } = {}) => {
    // Songs are saved structured (.ldsong); timed lyrics stay LRC to keep their timing.
    const prepared = hasLrcTimestamps(content)
      ? { content, fileType: 'lrc' }
      : prepareLyricTextImport({ title: title.trim(), content }, { parsingOptions: lyricsParsingOptions });
    const song = { title: sanitizeSongTitle(title), content: prepared.content, fileType: prepared.fileType };

    const result = await saveDockSong(song);
    if (result.success) {
      setSaved({ title, content });
      if (announce) showToast({ title: 'Song saved', message: `${result.fileName} is in your song library.`, variant: 'success' });
    } else if (result.code === 'SAVE_UNAVAILABLE') {
      // A dock signed in with a join code has no song library to save to, only its own browser.
      downloadInBrowser(song);
      showToast({
        title: 'Check your downloads folder',
        message: 'The song was sent to this browser as a download. OBS can block downloads, so make sure the file is there.',
        variant: 'warn',
        duration: 9000,
      });
    } else {
      showToast({ title: 'Song not saved', message: result.error || 'LyricDisplay could not save the file.', variant: 'error' });
    }
    return { song, savedAs: result.success ? result.fileName : null };
  };

  const run = async (action) => {
    if (!canSubmit) return;
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAndLoad = () => run(async () => {
    const { song, savedAs } = await saveSong({ announce: false });
    if (await onLoadSong(song, savedAs)) onClose();
  });

  const handleClose = () => {
    if (hasUnsavedChanges && content.trim() && !confirmDiscard) setConfirmDiscard(true);
    else onClose();
  };

  return (
    <DockSheet
      title={mode === 'edit' ? 'Edit song' : 'New song'}
      onClose={handleClose}
      bodyClassName="flex flex-col gap-2 overflow-hidden"
      footer={confirmDiscard ? (
        <>
          <span className="min-w-0 flex-1 text-[13px] text-gray-300">Discard your changes?</span>
          <button type="button" onClick={() => setConfirmDiscard(false)} className={dockButtonClass}>Keep editing</button>
          <button type="button" onClick={onClose} className={cn(dockButtonClass, 'border-red-400/30 bg-red-500/15 text-red-200 hover:bg-red-500/25')}>Discard</button>
        </>
      ) : (
        <>
          <button type="button" onClick={() => run(() => saveSong())} disabled={!canSubmit} className={cn(dockButtonClass, 'flex-1 whitespace-nowrap px-2')}>
            Save
          </button>
          <button type="button" onClick={handleSaveAndLoad} disabled={!canSubmit} className={cn(dockPrimaryButtonClass, 'flex-1 whitespace-nowrap px-2')}>
            {busy ? 'Saving...' : 'Save & load'}
          </button>
        </>
      )}
    >
      <input
        ref={titleInputRef}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        placeholder="Song title"
        aria-label="Song title"
        maxLength={200}
        className={cn(fieldClass, 'h-9 shrink-0 px-3 text-sm font-medium')}
      />
      <textarea
        value={content}
        onChange={(event) => setContent(event.target.value)}
        placeholder="Type or paste lyrics..."
        aria-label="Lyrics"
        spellCheck={false}
        className={cn(fieldClass, 'dock-scrollbar min-h-0 flex-1 resize-none p-3 text-sm leading-relaxed')}
      />
    </DockSheet>
  );
}
