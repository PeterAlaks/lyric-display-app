import React from 'react';
import { motion } from 'framer-motion';
import { ChevronDown, Bold, Italic, Underline, CaseUpper, AlignLeft, AlignCenter, AlignRight } from 'lucide-react';
import { Input } from "@/components/ui/input";
import { Tooltip } from '@/components/ui/tooltip';
import { ColorPicker } from "@/components/ui/color-picker";
import { Slider } from '@/components/ui/slider';
import { SegmentGroup, SettingsGroup, segmentButtonClass, segmentDividerClass } from '@/components/ui/settings-group';
import { cn } from '@/lib/utils';
import { sanitizeIntegerInput } from '../utils/numberInput';

// Output and stage settings use the Preferences anatomy (settings-group.jsx): titled cards of
// rows with the label on the left, the control on the right and hairlines between rows. A row
// with more options discloses an inset panel of sub-rows beneath it.

const mutedTextClass = (darkMode) => (darkMode ? 'text-gray-400' : 'text-gray-500');

export const outputFieldClass = (darkMode) => cn(
  'rounded-lg shadow-none',
  outputTextClass,
  darkMode ? 'border-white/10 bg-white/4 text-gray-100' : 'border-black/15 bg-white text-gray-900'
);

// One type size for every label and control in the settings panels. The panels keep a fixed
// sidebar width, so the type steps down on narrower windows instead of crowding the rows.
// The md: variant overrides the Input primitive's own md:text-sm.
export const outputTextClass = 'text-[12.5px] md:text-[12.5px] xl:text-[13px]';

export const outputMenuClass = (darkMode) => (
  cn('rounded-lg', darkMode ? 'border-white/10 bg-[#232327] text-gray-100' : 'border-black/10 bg-white text-gray-900')
);

// Colour and paint triggers: a swatch that fills the field instead of floating inside it.
export const outputSwatchClass = (darkMode) => cn(
  outputFieldClass(darkMode),
  'h-9 w-12 p-1 [&>div]:h-full [&>div]:rounded-[5px]'
);

export const outputButtonClass = (darkMode) => cn(
  'h-9 rounded-lg px-3 font-medium shadow-none',
  outputTextClass,
  darkMode
    ? 'border-white/12 bg-white/4 text-gray-100 hover:border-white/20 hover:bg-white/8 hover:text-white'
    : 'border-black/15 bg-white text-gray-800 hover:bg-black/4'
);

// A single on/off icon button that matches the active state of a segment.
export const outputToggleButtonClass = (darkMode, active) => cn(
  'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50 disabled:cursor-not-allowed disabled:opacity-40',
  active
    ? (darkMode ? 'border-white bg-white text-gray-900' : 'border-gray-900 bg-gray-900 text-white')
    : (darkMode
      ? 'border-white/12 text-gray-300 hover:bg-white/7 hover:text-white'
      : 'border-black/15 text-gray-600 hover:bg-black/4 hover:text-gray-900')
);

export const OutputSettingsGroup = ({ title, meta, darkMode, className, children }) => (
  <SettingsGroup title={title} meta={meta} darkMode={darkMode} className={className} cardClassName="overflow-hidden rounded-2xl">
    {children}
  </SettingsGroup>
);

const RowLabel = ({ label, tooltip, darkMode, disabled, sub, disclosure }) => {
  const textClass = cn(
    outputTextClass,
    'font-medium leading-5',
    sub ? (darkMode ? 'text-gray-300' : 'text-gray-700') : (darkMode ? 'text-gray-100' : 'text-gray-900'),
    disabled && 'opacity-50'
  );

  const content = disclosure ? (
    <button
      type="button"
      onClick={disclosure.onToggle}
      disabled={disclosure.disabled}
      aria-expanded={Boolean(disclosure.expanded)}
      className={cn(
        '-ml-1.5 inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50 disabled:cursor-not-allowed disabled:hover:bg-transparent',
        darkMode ? 'hover:bg-white/6' : 'hover:bg-black/4',
        textClass,
        disclosure.disabled && 'opacity-50'
      )}
    >
      <span>{label}</span>
      <ChevronDown
        aria-hidden
        className={cn(
          'h-3.5 w-3.5 shrink-0 transition-transform duration-200',
          mutedTextClass(darkMode),
          disclosure.expanded && 'rotate-180'
        )}
      />
    </button>
  ) : (
    <label className={cn('block', textClass)}>{label}</label>
  );

  if (!tooltip) return <div className="min-w-0 flex-1">{content}</div>;
  return (
    <div className="min-w-0 flex-1">
      <Tooltip content={tooltip} side="right">{content}</Tooltip>
    </div>
  );
};

// `disclosure` ({ expanded, onToggle, disabled }) turns the label into the toggle for the row's
// sub-panel. `sub` renders the row inside a sub-panel.
export const SettingRow = ({
  label,
  tooltip,
  darkMode,
  disabled = false,
  disclosure,
  sub = false,
  className,
  controlsClassName,
  children,
}) => (
  <div
    data-output-setting-row={sub ? undefined : ''}
    data-output-setting-subrow={sub ? '' : undefined}
    aria-disabled={disabled || undefined}
    className={cn(
      'flex min-h-13 items-center justify-between gap-4 py-2',
      sub ? 'pl-7 pr-4' : 'px-4',
      className
    )}
  >
    <RowLabel
      label={label}
      tooltip={tooltip}
      darkMode={darkMode}
      disabled={disabled}
      sub={sub}
      disclosure={disclosure}
    />
    {children && (
      <div className={cn('flex shrink-0 items-center justify-end gap-2', controlsClassName)}>
        {children}
      </div>
    )}
  </div>
);

export const SettingSubPanel = ({ expanded, darkMode, children }) => (
  <AdvancedCollapse expanded={expanded} openMarginTop={0}>
    <div
      className={cn(
        'divide-y border-t',
        darkMode
          ? 'divide-white/5 border-white/6 bg-black/15'
          : 'divide-black/5 border-black/6 bg-gray-50'
      )}
    >
      {children}
    </div>
  </AdvancedCollapse>
);

// A row with a sub-panel. Keeping both in one element lets the group's hairlines run between
// settings rather than between a row and its collapsed panel.
export const DisclosureSetting = ({ row, expanded, darkMode, children }) => (
  <div data-output-setting-group data-expanded={Boolean(expanded)}>
    {row}
    <SettingSubPanel expanded={expanded} darkMode={darkMode}>
      {children}
    </SettingSubPanel>
  </div>
);

export const SettingNote = ({ darkMode, sub = false, children }) => (
  <div className={cn('py-2.5 text-xs leading-5', sub ? 'pl-7 pr-4' : 'px-4', mutedTextClass(darkMode))}>
    {children}
  </div>
);

export const blurInputOnEnter = (event) => {
  if (event.key !== 'Enter' || event.isComposing) return;

  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;

  requestAnimationFrame(() => {
    if (typeof target.blur === 'function') {
      target.blur();
    }
  });
};

const advancedCollapseTransition = {
  gridTemplateRows: { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
  marginTop: { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
  opacity: { duration: 0.2, ease: 'easeOut' },
  y: { duration: 0.24, ease: [0.22, 1, 0.36, 1] },
};

export const AdvancedCollapse = React.forwardRef(({
  expanded,
  children,
  className = '',
  contentClassName = '',
  openMarginTop = 16,
}, ref) => {
  const isOpen = Boolean(expanded);

  return (
    <motion.div
      ref={ref}
      initial={false}
      animate={{
        gridTemplateRows: isOpen ? '1fr' : '0fr',
        marginTop: isOpen ? openMarginTop : 0,
        opacity: isOpen ? 1 : 0,
        y: isOpen ? 0 : -3,
      }}
      transition={advancedCollapseTransition}
      className={`grid overflow-hidden ${isOpen ? 'pointer-events-auto' : 'pointer-events-none'} ${className}`}
      aria-hidden={!isOpen}
      style={{
        marginBlockEnd: 0,
        willChange: 'grid-template-rows, margin, opacity, transform',
      }}
    >
      <div className={`min-h-0 overflow-hidden ${contentClassName}`}>
        {children}
      </div>
    </motion.div>
  );
});

AdvancedCollapse.displayName = 'AdvancedCollapse';

export const FontSettingsRow = ({
  darkMode,
  sizeValue,
  colorValue,
  onSizeChange,
  onColorChange,
  minSize = 12,
  maxSize = 200,
  label = 'Size & colour',
  tooltip = 'Font size and colour',
  disabled = false
}) => (
  <SettingRow label={label} tooltip={tooltip} darkMode={darkMode} disabled={disabled}>
    <Input
      type="number"
      value={sizeValue}
      onChange={(e) => onSizeChange(
        sanitizeIntegerInput(
          e.target.value,
          sizeValue ?? minSize,
          { min: minSize, max: maxSize, clampMin: false }
        )
      )}
      min={minSize}
      max={maxSize}
      disabled={disabled}
      aria-label={`${label} size`}
      className={cn('w-20', outputFieldClass(darkMode))}
    />
    <ColorPicker
      value={colorValue}
      onChange={onColorChange}
      disabled={disabled}
      darkMode={darkMode}
      aria-label={`${label} colour`}
      className={outputSwatchClass(darkMode)}
    />
  </SettingRow>
);

const clampNumber = (value, min, max) => {
  const parsed = parseFloat(value);
  if (Number.isNaN(parsed)) return null;
  return Math.min(max, Math.max(min, parsed));
};

// Slider plus a number field for fine values.
export const SpacingSliderRow = ({
  darkMode,
  label,
  tooltip,
  value,
  min,
  max,
  sliderStep,
  inputStep,
  onChange,
  disabled = false,
}) => (
  <SettingRow label={label} tooltip={tooltip} darkMode={darkMode} disabled={disabled}>
    <Slider
      min={min}
      max={max}
      step={sliderStep}
      value={[value]}
      onValueChange={([val]) => onChange(val)}
      disabled={disabled}
      aria-label={label}
      className="w-24"
    />
    <Input
      type="number"
      value={value}
      onChange={(e) => {
        const next = clampNumber(e.target.value, min, max);
        if (next !== null) onChange(next);
      }}
      onKeyDown={blurInputOnEnter}
      min={String(min)}
      max={String(max)}
      step={String(inputStep)}
      disabled={disabled}
      aria-label={label}
      className={cn('w-20', outputFieldClass(darkMode))}
    />
  </SettingRow>
);

// Segment buttons with tooltips. Each button sits in the tooltip's display:contents wrapper, so
// the dividers are drawn on the buttons themselves.
const OptionSegment = ({ darkMode, label, options, isActive, onSelect, disabled }) => (
  <SegmentGroup darkMode={darkMode} label={label} className="h-9 rounded-lg">
    {options.map(({ value, label: optionLabel, tooltip, icon: Icon }, index) => (
      <Tooltip key={value} content={tooltip} side="top">
        <button
          type="button"
          aria-label={optionLabel}
          aria-pressed={isActive(value)}
          disabled={disabled}
          onClick={() => onSelect(value)}
          className={cn(segmentButtonClass(darkMode, isActive(value)), index > 0 && segmentDividerClass(darkMode))}
        >
          <Icon className="h-3.5 w-3.5" aria-hidden />
        </button>
      </Tooltip>
    ))}
  </SegmentGroup>
);

const EMPHASIS_OPTIONS = [
  { value: 'bold', label: 'Bold', tooltip: 'Make text bold', icon: Bold },
  { value: 'italic', label: 'Italic', tooltip: 'Make text italic', icon: Italic },
  { value: 'underline', label: 'Underline', tooltip: 'Underline text', icon: Underline },
  { value: 'allCaps', label: 'All caps', tooltip: 'Convert text to uppercase', icon: CaseUpper },
];

export const EmphasisRow = ({
  darkMode,
  boldValue,
  italicValue,
  underlineValue,
  allCapsValue,
  onBoldChange,
  onItalicChange,
  onUnderlineChange,
  onAllCapsChange,
  disabled = false
}) => {
  const values = { bold: boldValue, italic: italicValue, underline: underlineValue, allCaps: allCapsValue };
  const handlers = { bold: onBoldChange, italic: onItalicChange, underline: onUnderlineChange, allCaps: onAllCapsChange };

  return (
    <SettingRow
      label="Emphasis"
      tooltip="Apply text styling: bold, italic, underline, or all caps"
      darkMode={darkMode}
      disabled={disabled}
    >
      <OptionSegment
        darkMode={darkMode}
        label="Text emphasis"
        options={EMPHASIS_OPTIONS}
        isActive={(value) => Boolean(values[value])}
        onSelect={(value) => handlers[value](!values[value])}
        disabled={disabled}
      />
    </SettingRow>
  );
};

const ALIGNMENT_OPTIONS = [
  { value: 'left', label: 'Align left', tooltip: 'Align text to the left', icon: AlignLeft },
  { value: 'center', label: 'Align centre', tooltip: 'Align text to the centre', icon: AlignCenter },
  { value: 'right', label: 'Align right', tooltip: 'Align text to the right', icon: AlignRight },
];

export const AlignmentRow = ({
  darkMode,
  value,
  onChange,
  label = 'Alignment',
  tooltip = 'Text alignment',
  disabled = false
}) => {
  const currentValue = value || 'center';

  return (
    <SettingRow label={label} tooltip={tooltip} darkMode={darkMode} disabled={disabled}>
      <OptionSegment
        darkMode={darkMode}
        label={label}
        options={ALIGNMENT_OPTIONS}
        isActive={(option) => option === currentValue}
        onSelect={onChange}
        disabled={disabled}
      />
    </SettingRow>
  );
};

// Header shared by the output and stage panels: the panel name and a toolbar of icon buttons.
export const PanelHeader = ({ darkMode, title, children }) => (
  <div className="mb-6 flex min-h-8 items-center justify-between gap-3">
    <h3 className={cn('min-w-0 truncate text-[15px] font-semibold leading-6', darkMode ? 'text-gray-100' : 'text-gray-900')}>
      {title}
    </h3>
    <div className="flex shrink-0 items-center gap-0.5">{children}</div>
  </div>
);

const TOOLBAR_TONES = {
  default: {
    dark: 'text-gray-400 hover:bg-white/7 hover:text-gray-100',
    light: 'text-gray-500 hover:bg-black/5 hover:text-gray-900',
  },
  danger: {
    dark: 'text-gray-400 hover:bg-red-500/15 hover:text-red-300',
    light: 'text-gray-500 hover:bg-red-50 hover:text-red-600',
  },
  // A live output that has been turned off.
  alert: {
    dark: 'bg-red-500/15 text-red-300 ring-1 ring-inset ring-red-500/30 hover:bg-red-500/25',
    light: 'bg-red-50 text-red-600 ring-1 ring-inset ring-red-200 hover:bg-red-100',
  },
  active: {
    dark: 'bg-blue-500/15 text-blue-300 hover:bg-blue-500/25',
    light: 'bg-blue-50 text-blue-700 hover:bg-blue-100',
  },
};

export const PanelToolbarButton = React.forwardRef(({
  darkMode,
  tone = 'default',
  className,
  children,
  ...props
}, ref) => {
  const toneConfig = TOOLBAR_TONES[tone] || TOOLBAR_TONES.default;
  return (
    <button
      ref={ref}
      type="button"
      className={cn(
        'inline-flex h-8 min-w-8 items-center justify-center rounded-lg px-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50 [&_svg]:h-4 [&_svg]:w-4',
        darkMode ? toneConfig.dark : toneConfig.light,
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
});

PanelToolbarButton.displayName = 'PanelToolbarButton';

export const PanelToolbarDivider = ({ darkMode }) => (
  <span aria-hidden className={cn('mx-1 h-4 w-px', darkMode ? 'bg-white/10' : 'bg-black/10')} />
);
