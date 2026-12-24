import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FilePlusCorner, FolderOpen, Globe, Mic, MonitorUp, Video } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { getTourCardPosition } from '../utils/firstRunTour';
import { outputTemplates } from '../utils/outputTemplates';
import LyricVisualFrame from './output/LyricVisualFrame';

// One sample song runs through the whole tour on a real output, so every step shows what the
// control does. Nothing here touches the user's own songs, outputs, or live switch.
const SAMPLE_SONGS = [
  {
    title: 'Morning Breaks',
    lines: ['Morning breaks with hope anew', 'Every heart can find its song', 'We lift our voices, clear and strong'],
  },
  {
    title: 'Rivers Run',
    lines: ['Rivers run and mountains stand', 'All creation knows Your name', 'We are safe within Your hand'],
  },
  {
    title: 'Home at Last',
    lines: ['Through the valley, through the night', 'You have brought us home at last', 'Every shadow turns to light'],
  },
];

const SAMPLE_LOOKS = [
  { id: 'fullscreen-stained-glass', label: 'Stained glass' },
  { id: 'fullscreen-worship-gradient', label: 'Worship' },
  { id: 'hymn-fullscreen-texture', label: 'Hymn' },
  { id: 'transparent-lyric-video-impact', label: 'Impact' },
].map((look) => {
  const { settings } = outputTemplates.find((template) => template.id === look.id);
  // The sample screen is small, so its lyrics are drawn larger than on a real one.
  return { ...look, settings: { ...settings, fontSize: settings.fontSize * 1.8, yMargin: 4 } };
});

const COMMAND_KEY = typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent) ? 'Cmd' : 'Ctrl';

const TOUR_STEPS = [
  {
    id: 'welcome',
    title: 'Welcome to LyricDisplay',
    description: 'This is what your audience sees. Take a minute to learn how to run it.',
    showsOutput: true,
    wide: true,
  },
  {
    id: 'add',
    selector: '[data-tour="load-lyrics"]',
    title: 'Add your first song',
    placement: 'right',
    rows: [
      { icon: FolderOpen, label: 'Open a file', detail: 'Text, LRC, or a LyricDisplay song', shortcut: `${COMMAND_KEY}+O` },
      { icon: FilePlusCorner, label: 'Write your own', detail: 'Type or paste it into the song editor', shortcut: `${COMMAND_KEY}+N` },
      { icon: Globe, label: 'Search online', detail: 'Find the words and import them', shortcut: `${COMMAND_KEY}+Shift+O` },
    ],
  },
  {
    id: 'setlist',
    selector: '[data-tour="setlist-manager"]',
    title: 'Line up the whole event',
    description: 'A setlist keeps your songs in order. Switch to another one here.',
    placement: 'bottom',
    showsOutput: true,
  },
  {
    id: 'line',
    selector: '[data-tour="lyrics-workspace"]',
    title: 'Click a line to show it',
    description: 'Lyrics fill this area once a song is loaded. Try a line, or use the up and down arrows.',
    placement: 'inside',
    showsOutput: true,
  },
  {
    id: 'style',
    selector: '[data-tour="output-settings"]',
    title: 'Give each output its own look',
    description: 'Start from a template, then adjust it.',
    placement: 'right',
    showsOutput: true,
  },
  {
    id: 'project',
    selector: '[data-tour="project-output"]',
    title: 'Send it to a screen',
    placement: 'bottom',
    rows: [
      { icon: MonitorUp, label: 'Projector or TV', detail: 'Fills the screen you choose' },
      { icon: Mic, label: 'Stage monitor', detail: 'Shows singers what comes next' },
      { icon: Video, label: 'OBS, vMix, or Wirecast', detail: 'Add the output as a browser source' },
    ],
  },
  {
    id: 'live',
    selector: '[data-tour="master-output"]',
    title: 'Go live when you’re ready',
    description: 'This switch shows or hides the lyrics on every output. Try it.',
    placement: 'right',
    showsOutput: true,
  },
];

const OUTPUT_WIDTH = 1920;
const OUTPUT_HEIGHT = 1080;
const SPOTLIGHT_PADDING = 7;
const VIEWPORT_MARGIN = 10;
const TITLE_BAR_CLEARANCE = 48;
const EXIT_ANIMATION_MS = 150;
const WELCOME_LINE_MS = 2600;

const prefersReducedMotion = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

const getSpotlightRect = (element) => {
  const rect = element?.getBoundingClientRect();
  if (!rect?.width || !rect.height) return null;

  const left = Math.max(VIEWPORT_MARGIN, rect.left - SPOTLIGHT_PADDING);
  const top = Math.max(VIEWPORT_MARGIN, rect.top - SPOTLIGHT_PADDING);
  const right = Math.min(window.innerWidth - VIEWPORT_MARGIN, rect.right + SPOTLIGHT_PADDING);
  const bottom = Math.min(window.innerHeight - VIEWPORT_MARGIN, rect.bottom + SPOTLIGHT_PADDING);
  return { left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
};

function SampleOutput({ line, look, live }) {
  const boxRef = useRef(null);
  const [scale, setScale] = useState(0);

  useLayoutEffect(() => {
    const update = () => setScale(boxRef.current.clientWidth / OUTPUT_WIDTH);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(boxRef.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={boxRef} className="relative aspect-video overflow-hidden bg-black" role="img" aria-label={live ? `Sample output showing: ${line}` : 'Sample output, hidden'}>
      {scale > 0 && (
        <div
          className={cn('absolute left-0 top-0 origin-top-left transition-opacity duration-300 motion-reduce:transition-none', live ? 'opacity-100' : 'opacity-0')}
          style={{ width: OUTPUT_WIDTH, height: OUTPUT_HEIGHT, transform: `scale(${scale})` }}
          aria-hidden="true"
        >
          <LyricVisualFrame
            line={line}
            settings={look.settings}
            previewMode
            frameKey={line}
            label="Sample output"
            className="relative h-full w-full overflow-hidden"
          />
        </div>
      )}
    </div>
  );
}

function ChoiceList({ label, items, selectedIndex, onSelect, darkMode }) {
  return (
    <div role="group" aria-label={label} className="space-y-0.5">
      {items.map((item, index) => {
        const selected = index === selectedIndex;
        return (
          <button
            key={item}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(index)}
            className={cn(
              'block w-full rounded-lg px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50',
              selected
                ? 'bg-blue-500 font-medium text-white'
                : darkMode ? 'text-gray-200 hover:bg-white/[0.06]' : 'text-gray-800 hover:bg-black/[0.04]'
            )}
          >
            {item}
          </button>
        );
      })}
    </div>
  );
}

function LookPicker({ selectedIndex, onSelect, darkMode }) {
  return (
    <div role="group" aria-label="Sample looks" className="grid grid-cols-4 gap-2">
      {SAMPLE_LOOKS.map((look, index) => {
        const { settings } = look;
        const selected = index === selectedIndex;
        const image = settings.fullScreenMode ? settings.fullScreenBackgroundMedia?.url : null;
        return (
          <button
            key={look.id}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(index)}
            className="group rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50"
          >
            <span
              className={cn(
                'flex aspect-video items-center justify-center rounded-lg border bg-black bg-cover bg-center text-lg leading-none',
                selected
                  ? 'border-blue-500 ring-1 ring-blue-500'
                  : darkMode ? 'border-white/15 group-hover:border-white/40' : 'border-black/15 group-hover:border-black/40'
              )}
              style={{
                backgroundImage: image ? `url(${image})` : undefined,
                color: settings.fontColor,
                fontFamily: settings.fontStyle,
                fontWeight: settings.bold ? 700 : 400,
                textShadow: '0 1px 3px rgba(0, 0, 0, 0.6)',
              }}
              aria-hidden="true"
            >
              Aa
            </span>
            <span className={cn('mt-1 block truncate text-xs', selected
              ? darkMode ? 'text-gray-100' : 'text-gray-900'
              : darkMode ? 'text-gray-400' : 'text-gray-500')}
            >
              {look.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function TourRows({ rows, darkMode }) {
  return (
    <ul className={cn('divide-y', darkMode ? 'divide-white/[0.08]' : 'divide-black/[0.07]')}>
      {rows.map(({ icon: Icon, label, detail, shortcut }) => (
        <li key={label} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
          <Icon className={cn('h-4 w-4 shrink-0', darkMode ? 'text-gray-300' : 'text-gray-600')} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium leading-5">{label}</div>
            <div className={cn('text-[13px] leading-5', darkMode ? 'text-gray-400' : 'text-gray-500')}>{detail}</div>
          </div>
          {shortcut && (
            <kbd className={cn('shrink-0 font-sans text-xs', darkMode ? 'text-gray-400' : 'text-gray-500')}>{shortcut}</kbd>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function FirstRunTour({ darkMode = false, onFinish, onSkip }) {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState(null);
  const [cardPosition, setCardPosition] = useState(null);
  const [isExiting, setIsExiting] = useState(false);
  const [songIndex, setSongIndex] = useState(0);
  const [lineIndex, setLineIndex] = useState(0);
  const [lookIndex, setLookIndex] = useState(0);
  const [live, setLive] = useState(false);
  const cardRef = useRef(null);
  const exitTimerRef = useRef(null);
  const step = TOUR_STEPS[stepIndex];
  const song = SAMPLE_SONGS[songIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  const selectSong = useCallback((index) => {
    setSongIndex(index);
    setLineIndex(0);
  }, []);

  const close = useCallback((onClosed) => {
    if (exitTimerRef.current) return;
    setIsExiting(true);
    exitTimerRef.current = window.setTimeout(() => onClosed?.(), prefersReducedMotion() ? 0 : EXIT_ANIMATION_MS);
  }, []);

  const handleNext = useCallback(() => {
    if (isLast) close(onFinish);
    else setStepIndex(stepIndex + 1);
  }, [close, isLast, onFinish, stepIndex]);

  const handleBack = useCallback(() => setStepIndex(Math.max(0, stepIndex - 1)), [stepIndex]);
  const handleSkip = useCallback(() => close(onSkip), [close, onSkip]);

  useLayoutEffect(() => {
    const target = step.selector ? document.querySelector(step.selector) : null;
    const updateLayout = () => {
      const nextTargetRect = getSpotlightRect(target);
      setTargetRect(nextTargetRect);
      setCardPosition(getTourCardPosition({
        targetRect: nextTargetRect,
        cardWidth: cardRef.current.offsetWidth,
        cardHeight: cardRef.current.offsetHeight,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        preferred: step.placement,
        topMargin: TITLE_BAR_CLEARANCE,
      }));
    };

    updateLayout();
    const observer = new ResizeObserver(updateLayout);
    observer.observe(cardRef.current);
    if (target) observer.observe(target);
    window.addEventListener('resize', updateLayout);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateLayout);
    };
  }, [step]);

  useEffect(() => {
    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      window.clearTimeout(exitTimerRef.current);
    };
  }, []);

  useEffect(() => {
    cardRef.current?.querySelector('[data-tour-primary="true"]')?.focus({ preventScroll: true });
  }, [stepIndex]);

  useEffect(() => {
    if (!isFirst || prefersReducedMotion()) return undefined;
    const timer = window.setInterval(
      () => setLineIndex((index) => (index + 1) % SAMPLE_SONGS[0].lines.length),
      WELCOME_LINE_MS
    );
    return () => window.clearInterval(timer);
  }, [isFirst]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      // The control panel behind the tour must not react to keys, least of all its live switch.
      event.stopPropagation();
      if (isExiting) {
        event.preventDefault();
        return;
      }

      const move = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
      if (event.key === 'Escape') {
        event.preventDefault();
        handleSkip();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        handleNext();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        handleBack();
      } else if (move && step.id === 'line') {
        event.preventDefault();
        setLineIndex((index) => Math.min(Math.max(index + move, 0), song.lines.length - 1));
      } else if (move && step.id === 'setlist') {
        event.preventDefault();
        selectSong(Math.min(Math.max(songIndex + move, 0), SAMPLE_SONGS.length - 1));
      } else if (event.key === 'Tab') {
        const focusable = [...cardRef.current.querySelectorAll('button:not(:disabled)')];
        const edge = event.shiftKey ? focusable[0] : focusable.at(-1);
        if (document.activeElement === edge || !cardRef.current.contains(document.activeElement)) {
          event.preventDefault();
          (event.shiftKey ? focusable.at(-1) : focusable[0]).focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [handleBack, handleNext, handleSkip, isExiting, selectSong, song, songIndex, step]);

  const mutedClass = darkMode ? 'text-gray-400' : 'text-gray-500';
  const quietButtonClass = cn(
    'h-9 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50',
    darkMode ? 'text-gray-300 hover:bg-white/[0.07]' : 'text-gray-600 hover:bg-black/[0.04]'
  );
  const dimColor = 'rgba(0, 0, 0, 0.55)';

  return createPortal(
    <div
      className={cn('fixed inset-0 z-10000 font-sans transition-opacity duration-150', isExiting ? 'opacity-0' : 'opacity-100')}
      data-first-run-tour="true"
    >
      {targetRect ? (
        <div
          className="pointer-events-none fixed rounded-xl transition-[top,left,width,height] duration-300 ease-out motion-reduce:transition-none"
          style={{
            left: targetRect.left,
            top: targetRect.top,
            width: targetRect.width,
            height: targetRect.height,
            boxShadow: `0 0 0 2px rgba(255, 255, 255, 0.8), 0 0 0 9999px ${dimColor}`,
          }}
          aria-hidden="true"
        />
      ) : (
        <div className="absolute inset-0" style={{ background: dimColor }} aria-hidden="true" />
      )}

      <section
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="first-run-tour-title"
        aria-describedby={step.description ? 'first-run-tour-description' : undefined}
        style={{
          left: cardPosition?.left ?? 0,
          top: cardPosition?.top ?? 0,
          width: `min(${step.wide ? 560 : 400}px, calc(100vw - 32px))`,
          visibility: cardPosition ? 'visible' : 'hidden',
        }}
        className={cn(
          'fixed max-h-[calc(100vh-64px)] overflow-y-auto rounded-2xl border shadow-lg',
          !isFirst && 'transition-[left,top] duration-300 ease-out motion-reduce:transition-none',
          darkMode ? 'border-white/[0.12] bg-gray-900 text-gray-100' : 'border-black/[0.09] bg-white text-gray-900'
        )}
      >
        {step.showsOutput && (
          <SampleOutput
            line={song.lines[lineIndex]}
            look={SAMPLE_LOOKS[lookIndex]}
            live={step.id !== 'live' || live}
          />
        )}

        <div className="p-5">
          <h2 id="first-run-tour-title" className={cn('font-semibold', step.wide ? 'text-xl leading-7' : 'text-base leading-6')}>
            {step.title}
          </h2>
          {step.description && (
            <p id="first-run-tour-description" className={cn('mt-1 text-sm leading-5', darkMode ? 'text-gray-300' : 'text-gray-600')}>
              {step.description}
            </p>
          )}

          {!step.wide && (
            <div className="mt-4">
              {step.rows && <TourRows rows={step.rows} darkMode={darkMode} />}
              {step.id === 'setlist' && (
                <ChoiceList label="Sample setlist" items={SAMPLE_SONGS.map(({ title }) => title)} selectedIndex={songIndex} onSelect={selectSong} darkMode={darkMode} />
              )}
              {step.id === 'line' && (
                <ChoiceList label="Sample lyrics" items={song.lines} selectedIndex={lineIndex} onSelect={setLineIndex} darkMode={darkMode} />
              )}
              {step.id === 'style' && <LookPicker selectedIndex={lookIndex} onSelect={setLookIndex} darkMode={darkMode} />}
              {step.id === 'live' && (
                <label className="flex w-fit cursor-pointer items-center gap-3 text-sm font-medium">
                  <Switch size="large" variant="control" checked={live} onCheckedChange={setLive} aria-label="Try the live switch" />
                  {live ? 'Live' : 'Off air'}
                </label>
              )}
            </div>
          )}

          <div className="mt-5 flex items-center justify-between gap-3">
            <span className={cn('text-[13px] tabular-nums', mutedClass)}>{isFirst ? '' : `${stepIndex} of ${TOUR_STEPS.length - 1}`}</span>
            <div className="flex items-center gap-1">
              {!isLast && <button type="button" onClick={handleSkip} className={quietButtonClass}>Skip</button>}
              {!isFirst && <button type="button" onClick={handleBack} className={quietButtonClass}>Back</button>}
              <button
                type="button"
                onClick={handleNext}
                data-tour-primary="true"
                className="ml-1 h-9 rounded-lg bg-blue-500 px-4 text-sm font-medium text-white transition-colors hover:bg-blue-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50 focus-visible:ring-offset-2 focus-visible:ring-offset-transparent"
              >
                {isFirst ? 'Show me around' : isLast ? 'Finish' : 'Next'}
              </button>
            </div>
          </div>
        </div>
      </section>
      <span className="sr-only" aria-live="polite">{step.title}</span>
    </div>,
    document.body
  );
}
