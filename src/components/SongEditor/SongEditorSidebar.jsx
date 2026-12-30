import React from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, GripVertical, Minus, Plus, RotateCcw, X } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import LyricVisualFrame from '../output/LyricVisualFrame';
import { splitSongCredits } from '../../../shared/lyricsParsing/songMetadata.js';
import { getLineOutputText } from '../../utils/parseLyrics';
import {
  OUTPUT_PREVIEW_RESOLUTIONS,
  formatOutputLabel,
  getLyricsPreviewAnchor,
  placeZoomedOutputPreview,
} from '../../utils/outputLabels';
import { useAllOutputIds, useOutputSettings } from '../../hooks/useStoreSelectors';
import { readPersistentStorageItem, writePersistentStorageItem } from '../../utils/persistentStorage';
import { getEditorSlideCues } from '../../utils/songDocumentEditing';

const PREVIEW_PREFERENCES_KEY = 'lyricdisplay-song-editor-preview';
const PREVIEW_ZOOM_LEVELS = [1, 1.5, 2, 2.5, 3];
const DEFAULT_PREVIEW_ZOOM = 2;

const readPreviewPreferences = () => {
  try {
    const stored = JSON.parse(readPersistentStorageItem(PREVIEW_PREFERENCES_KEY) || '{}');
    return {
      resolutionIndex: OUTPUT_PREVIEW_RESOLUTIONS[stored.resolutionIndex] ? stored.resolutionIndex : 0,
      zoom: PREVIEW_ZOOM_LEVELS.includes(stored.zoom) ? stored.zoom : DEFAULT_PREVIEW_ZOOM,
      outputId: typeof stored.outputId === 'string' ? stored.outputId : 'output1',
    };
  } catch {
    return { resolutionIndex: 0, zoom: DEFAULT_PREVIEW_ZOOM, outputId: 'output1' };
  }
};

const outputChipLabel = (outputId) => /^output(\d+)$/i.exec(outputId)?.[1] || formatOutputLabel(outputId);
const mutedText = (darkMode) => (darkMode ? 'text-gray-400' : 'text-gray-500');
const selectTriggerClass = (darkMode) => `h-7 text-xs shadow-none ${darkMode ? 'border-white/10 bg-white/[0.04] text-gray-200' : 'border-black/15 bg-white text-gray-800'}`;
const selectContentClass = (darkMode) => (darkMode ? 'border-white/10 bg-[#232327] text-gray-200' : 'border-black/10 bg-white');
const fieldClass = (darkMode) => `h-8 w-full rounded-md border px-2.5 text-[13px] outline-none transition-colors focus:ring-2 ${darkMode
  ? 'border-white/10 bg-white/[0.04] text-gray-100 placeholder-gray-600 focus:border-blue-500/60 focus:ring-blue-500/15'
  : 'border-black/15 bg-white text-gray-900 placeholder-gray-400 focus:border-blue-400 focus:ring-blue-500/10'
  }`;

// The inspector is one flush panel: sections are separated by hairlines rather than boxed.
function InspectorSection({ title, aside, description, darkMode, children }) {
  return (
    <section className={cn('border-b px-4 py-4 last:border-b-0', darkMode ? 'border-white/[0.07]' : 'border-black/[0.07]')}>
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h3 className={cn('text-[13px] font-semibold', darkMode ? 'text-gray-100' : 'text-gray-900')}>{title}</h3>
        {aside}
      </div>
      {description && <p className={cn('mt-0.5 text-xs leading-5', mutedText(darkMode))}>{description}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function DetailField({ label, value, placeholder, onChange, darkMode, inputMode }) {
  return (
    <label className="block">
      <span className={cn('mb-1 block text-xs font-medium', darkMode ? 'text-gray-300' : 'text-gray-600')}>{label}</span>
      <input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} inputMode={inputMode} className={fieldClass(darkMode)} />
    </label>
  );
}

// Draws the slide with the real output renderer at the chosen screen size, then zooms in
// around where that output places its lyrics so the text is readable in a narrow panel.
function SlidePreview({ slide, outputSettings, resolution, zoom, onZoomChange, darkMode }) {
  const boxRef = React.useRef(null);
  const [box, setBox] = React.useState({ width: 0, height: 0 });
  const [cueIndex, setCueIndex] = React.useState(0);
  const cues = React.useMemo(() => getEditorSlideCues(slide), [slide]);
  const hasText = Boolean(slide?.lines?.some((line) => String(line.text || '').trim()));
  const stageOnly = hasText && cues.length === 0;
  const cue = cues[Math.min(cueIndex, cues.length - 1)] ?? null;
  const text = cue ? getLineOutputText(cue) : '';
  const zoomIndex = PREVIEW_ZOOM_LEVELS.indexOf(zoom);
  const placement = box.width > 0
    ? placeZoomedOutputPreview({
      boxWidth: box.width,
      boxHeight: box.height,
      resolution,
      zoom,
      anchor: getLyricsPreviewAnchor(outputSettings),
    })
    : null;

  React.useEffect(() => setCueIndex(0), [slide?.id]);

  React.useEffect(() => {
    const element = boxRef.current;
    if (!element) return undefined;
    const update = () => setBox({ width: element.clientWidth, height: element.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const zoomButtonClass = 'flex h-6 w-6 items-center justify-center rounded text-white/80 hover:bg-white/10 hover:text-white disabled:opacity-30';

  return (
    <>
      <div
        ref={boxRef}
        className="relative overflow-hidden rounded-md bg-black"
        style={{ aspectRatio: `${resolution.width} / ${resolution.height}` }}
      >
        {placement && (
          <div
            className="absolute origin-top-left"
            style={{
              left: placement.left,
              top: placement.top,
              width: resolution.width,
              height: resolution.height,
              transform: `scale(${placement.scale})`,
            }}
          >
            <LyricVisualFrame
              line={text}
              currentLine={cue}
              settings={outputSettings}
              visible={Boolean(text)}
              active
              previewMode
              disableAnimations
              frameKey={`${slide?.id || 'none'}_${cueIndex}`}
              label="Song editor preview"
              className="relative h-full w-full overflow-hidden"
            />
          </div>
        )}
        {!hasText && (
          <span className={`absolute inset-0 flex items-center justify-center px-4 text-center text-xs ${darkMode ? 'text-gray-500' : 'text-gray-400'}`}>
            Select a line to preview its slide
          </span>
        )}
        {stageOnly && (
          <span className="absolute left-2 top-2 rounded bg-violet-500/30 px-1.5 py-0.5 text-[11px] font-medium text-violet-100">
            Stage display only
          </span>
        )}
        <div className="absolute right-1.5 top-1.5 flex items-center rounded-md bg-black/65 ring-1 ring-white/10 backdrop-blur-sm" role="group" aria-label="Preview zoom">
          <button type="button" aria-label="Zoom out" disabled={zoomIndex <= 0} onClick={() => onZoomChange(PREVIEW_ZOOM_LEVELS[zoomIndex - 1])} className={zoomButtonClass}>
            <Minus className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => onZoomChange(zoom === 1 ? DEFAULT_PREVIEW_ZOOM : 1)}
            aria-label={zoom === 1 ? 'Zoom to lyrics' : 'Show the whole screen'}
            className="h-6 min-w-10 px-0.5 text-center font-mono text-[11px] tabular-nums text-white/85 hover:text-white"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" aria-label="Zoom in" disabled={zoomIndex >= PREVIEW_ZOOM_LEVELS.length - 1} onClick={() => onZoomChange(PREVIEW_ZOOM_LEVELS[zoomIndex + 1])} className={zoomButtonClass}>
            <Plus className="h-3 w-3" />
          </button>
        </div>
      </div>
      {cues.length > 1 && (
        <div className={`mt-2 flex items-center justify-between text-xs ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
          <span>This slide plays as {cues.length} cues</span>
          <span className="flex items-center gap-0.5">
            <button type="button" aria-label="Previous cue" disabled={cueIndex === 0} onClick={() => setCueIndex((index) => index - 1)} className="rounded p-0.5 disabled:opacity-30"><ChevronLeft className="h-3.5 w-3.5" /></button>
            <span className="tabular-nums">{Math.min(cueIndex, cues.length - 1) + 1} / {cues.length}</span>
            <button type="button" aria-label="Next cue" disabled={cueIndex >= cues.length - 1} onClick={() => setCueIndex((index) => index + 1)} className="rounded p-0.5 disabled:opacity-30"><ChevronRight className="h-3.5 w-3.5" /></button>
          </span>
        </div>
      )}
    </>
  );
}

// One row of equal-width chips, so up to six outputs share the panel width without wrapping.
function OutputChips({ outputIds, value, onChange, darkMode }) {
  return (
    <div className="mt-3 flex items-center gap-3">
      <span className={`shrink-0 text-xs font-medium ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>Output</span>
      <div
        role="radiogroup"
        aria-label="Output to preview"
        className={`grid min-w-0 flex-1 gap-0.5 rounded-md p-0.5 ${darkMode ? 'bg-white/[0.06]' : 'bg-black/[0.05]'}`}
        style={{ gridTemplateColumns: `repeat(${outputIds.length}, minmax(0, 1fr))` }}
      >
        {outputIds.map((outputId) => {
          const selected = outputId === value;
          return (
            <Tooltip key={outputId} content={formatOutputLabel(outputId)} side="bottom">
              <button
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={formatOutputLabel(outputId)}
                onClick={() => onChange(outputId)}
                className={`h-6 min-w-0 truncate rounded px-1 text-xs font-semibold tabular-nums transition-colors ${selected
                  ? 'bg-blue-600 text-white shadow-sm'
                  : darkMode ? 'text-gray-400 hover:bg-white/[0.08] hover:text-gray-100' : 'text-gray-500 hover:bg-white hover:text-gray-900'
                  }`}
              >
                {outputChipLabel(outputId)}
              </button>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}

const keepVertical = ({ transform }) => ({ ...transform, x: 0 });
const skipDropAnimation = () => false;

function PlayOrderItem({ id, index, label, darkMode, onRemove, onContextMenu }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id,
    animateLayoutChanges: skipDropAnimation,
  });
  const iconClass = darkMode ? 'text-gray-500 hover:text-gray-200' : 'text-gray-400 hover:text-gray-800';

  return (
    <li
      ref={setNodeRef}
      onContextMenu={onContextMenu}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        'group/order relative flex h-8 items-center gap-1.5 rounded-md pl-1 pr-1.5 text-[13px]',
        darkMode ? 'text-gray-200 hover:bg-white/[0.04]' : 'text-gray-800 hover:bg-black/[0.03]',
        isDragging && cn('z-10 shadow-md', darkMode ? 'bg-gray-700 hover:bg-gray-700' : 'bg-white ring-1 ring-black/10 hover:bg-white')
      )}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Reorder ${label}`}
        className={cn('flex h-7 w-6 shrink-0 touch-none items-center justify-center rounded', isDragging ? 'cursor-grabbing' : 'cursor-grab', iconClass)}
      >
        <GripVertical className="h-3.5 w-3.5" />
      </button>
      <span className={cn('w-5 shrink-0 font-mono text-[11px] tabular-nums', darkMode ? 'text-gray-500' : 'text-gray-400')}>{String(index + 1).padStart(2, '0')}</span>
      <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
      <button
        type="button"
        aria-label={`Remove ${label} from the play order`}
        onClick={onRemove}
        className={cn('rounded p-1 opacity-0 focus-visible:opacity-100 group-hover/order:opacity-100', iconClass)}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </li>
  );
}

// The same section can play many times, so each entry is identified by its name and occurrence.
function PlayOrderList({ order, onChange, onContextMenu, darkMode }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const seen = new Map();
  const ids = order.map((label) => {
    const count = (seen.get(label) || 0) + 1;
    seen.set(label, count);
    return `${label}#${count}`;
  });
  const remove = (index) => onChange(order.toSpliced(index, 1));

  const getMenuItems = (label, index) => [
    { label: 'Play again after this', onSelect: () => onChange(order.toSpliced(index + 1, 0, label)) },
    { label: 'Move to start', disabled: index === 0, onSelect: () => onChange(arrayMove(order, index, 0)) },
    { label: 'Move to end', disabled: index === order.length - 1, onSelect: () => onChange(arrayMove(order, index, order.length - 1)) },
    null,
    { label: 'Remove from play order', destructive: true, onSelect: () => remove(index) },
  ];

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[keepVertical]}
      onDragEnd={({ active, over }) => {
        if (over && active.id !== over.id) onChange(arrayMove(order, ids.indexOf(active.id), ids.indexOf(over.id)));
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ol className="-mx-2">
          {order.map((label, index) => (
            <PlayOrderItem
              key={ids[index]}
              id={ids[index]}
              index={index}
              label={label}
              darkMode={darkMode}
              onRemove={() => remove(index)}
              onContextMenu={(event) => onContextMenu(event, getMenuItems(label, index))}
            />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

export default function SongEditorSidebar({
  darkMode,
  metadata,
  onMetadataChange,
  playOrder,
  hasCustomOrder,
  sectionLabels,
  onPlayOrderChange,
  onContextMenu,
  selectedSlide,
  issues,
}) {
  const [preview, setPreview] = React.useState(readPreviewPreferences);
  const updatePreview = (patch) => setPreview((current) => {
    const next = { ...current, ...patch };
    writePersistentStorageItem(PREVIEW_PREFERENCES_KEY, JSON.stringify(next));
    return next;
  });
  const outputIds = useAllOutputIds();
  // A remembered custom output that has since been removed falls back to Output 1.
  const previewOutputId = outputIds.includes(preview.outputId) ? preview.outputId : 'output1';
  const { settings: previewOutputSettings } = useOutputSettings(previewOutputId);
  const resolution = OUTPUT_PREVIEW_RESOLUTIONS[preview.resolutionIndex];
  const writers = Array.isArray(metadata.artists) ? metadata.artists.join(', ') : '';

  return (
    <aside className={cn(
      'flex min-h-0 flex-col overflow-y-auto border-t lg:border-l lg:border-t-0',
      darkMode ? 'border-white/[0.07] bg-white/[0.015]' : 'border-black/[0.07] bg-white'
    )}>
      <InspectorSection
        title="Slide preview"
        darkMode={darkMode}
        aside={(
          <Select
            value={String(preview.resolutionIndex)}
            onValueChange={(value) => updatePreview({ resolutionIndex: Number(value) })}
          >
            <SelectTrigger aria-label="Preview resolution" className={`${selectTriggerClass(darkMode)} w-auto gap-1 px-2 font-mono tabular-nums`}>
              <SelectValue>{`${resolution.width}×${resolution.height}`}</SelectValue>
            </SelectTrigger>
            <SelectContent align="end" className={selectContentClass(darkMode)}>
              {OUTPUT_PREVIEW_RESOLUTIONS.map((option, index) => (
                <SelectItem key={option.label} value={String(index)}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      >
        <SlidePreview
          slide={selectedSlide}
          outputSettings={previewOutputSettings}
          resolution={resolution}
          zoom={preview.zoom}
          onZoomChange={(zoom) => updatePreview({ zoom })}
          darkMode={darkMode}
        />
        <OutputChips
          outputIds={outputIds}
          value={previewOutputId}
          onChange={(outputId) => updatePreview({ outputId })}
          darkMode={darkMode}
        />
      </InspectorSection>

      <InspectorSection
        title="Play order"
        description="A chorus or refrain written once plays after every verse. Drag to change the order."
        darkMode={darkMode}
        aside={hasCustomOrder ? (
          <Tooltip content="Go back to the automatic order" side="bottom">
            <button
              type="button"
              onClick={() => onPlayOrderChange(null)}
              className={cn('inline-flex items-center gap-1 rounded px-1.5 py-1 text-xs font-medium transition-colors', darkMode ? 'text-gray-400 hover:bg-white/[0.08] hover:text-gray-200' : 'text-gray-500 hover:bg-black/[0.05] hover:text-gray-800')}
            >
              <RotateCcw className="h-3 w-3" /> Reset
            </button>
          </Tooltip>
        ) : null}
      >
        {playOrder.length === 0 ? (
          <p className={cn('text-[13px]', mutedText(darkMode))}>Name your sections to arrange the order they play in.</p>
        ) : (
          <PlayOrderList order={playOrder} onChange={onPlayOrderChange} onContextMenu={onContextMenu} darkMode={darkMode} />
        )}
        {sectionLabels.length > 0 && (
          <div className="mt-2">
            {/* Stays on its placeholder so the same section can be added again and again. */}
            <Select value="" onValueChange={(label) => onPlayOrderChange([...playOrder, label])}>
              <SelectTrigger aria-label="Add a section to the play order" className={selectTriggerClass(darkMode)}>
                <SelectValue placeholder="Add a section to the end…" />
              </SelectTrigger>
              <SelectContent className={selectContentClass(darkMode)}>
                {sectionLabels.map((label) => <SelectItem key={label} value={label}>{label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
      </InspectorSection>

      <InspectorSection title="Song details" description="Shown by outputs with Song Credits turned on." darkMode={darkMode}>
        <div className="space-y-3">
          <DetailField darkMode={darkMode} label="Writers" value={writers} placeholder="e.g. John Newton, Edwin Excell" onChange={(value) => onMetadataChange({ artists: splitSongCredits(value) })} />
          <DetailField darkMode={darkMode} label="Copyright" value={metadata.copyright || ''} placeholder="e.g. 2004 Example Music" onChange={(value) => onMetadataChange({ copyright: value })} />
          <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2">
            <DetailField darkMode={darkMode} label="Administrator" value={metadata.administrator || ''} placeholder="Optional" onChange={(value) => onMetadataChange({ administrator: value })} />
            <DetailField darkMode={darkMode} label="CCLI Song #" inputMode="numeric" value={metadata.ccliSongNumber || ''} placeholder="e.g. 22025" onChange={(value) => onMetadataChange({ ccliSongNumber: value.replace(/\D/g, '').slice(0, 12) })} />
          </div>
        </div>
      </InspectorSection>

      <InspectorSection
        title="Song check"
        darkMode={darkMode}
        aside={issues.length > 0 ? (
          <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', darkMode ? 'bg-amber-400/10 text-amber-200' : 'bg-amber-50 text-amber-700')}>
            {issues.length} {issues.length === 1 ? 'issue' : 'issues'}
          </span>
        ) : null}
      >
        {issues.length === 0 ? (
          <p className={cn('flex items-center gap-2 text-[13px]', darkMode ? 'text-emerald-300' : 'text-emerald-700')}>
            <CheckCircle2 className="h-4 w-4 shrink-0" /> Every slide will display as written.
          </p>
        ) : (
          <ul className="space-y-2">
            {issues.map((issue, index) => (
              <li key={index} className={cn('flex gap-2 text-[13px] leading-5', darkMode ? 'text-amber-200' : 'text-amber-800')}>
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{issue}</span>
              </li>
            ))}
          </ul>
        )}
      </InspectorSection>
    </aside>
  );
}
