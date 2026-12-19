import React from 'react';
import { AlertCircle, AlertTriangle, ChevronRight, Info } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

// Settings render as titled groups of rows: label and description on the left, the control on
// the right, rows separated by hairlines. Shared by Preferences and the Timer Control window.

const LABELLABLE_CONTROLS = new Set([Input, Switch]);

const mutedTextClass = (darkMode) => (darkMode ? 'text-gray-400' : 'text-gray-500');
const strongTextClass = (darkMode) => (darkMode ? 'text-gray-100' : 'text-gray-900');

export const SettingsGroup = ({ title, meta, footer, darkMode, className, cardClassName, children }) => (
  <section className={cn('space-y-2', className)}>
    {(title || meta) && (
      <div className="flex min-h-5 items-center justify-between gap-3 px-0.5">
        {title && (
          <h4 className={cn('text-[13px] font-semibold', darkMode ? 'text-gray-200' : 'text-gray-800')}>
            {title}
          </h4>
        )}
        {meta && <div className={cn('text-xs', mutedTextClass(darkMode))}>{meta}</div>}
      </div>
    )}
    <div
      className={cn(
        'divide-y rounded-lg border',
        darkMode
          ? 'divide-white/[0.06] border-white/[0.08] bg-white/[0.02]'
          : 'divide-black/[0.06] border-black/[0.09] bg-white',
        cardClassName
      )}
    >
      {children}
    </div>
    {footer && (
      <div className={cn('px-0.5 text-xs leading-5', mutedTextClass(darkMode))}>{footer}</div>
    )}
  </section>
);

export const SettingsRow = ({
  label,
  description,
  darkMode,
  disabled = false,
  layout = 'inline',
  className,
  children,
}) => {
  const generatedId = React.useId();
  const stacked = layout === 'stacked';
  // The label is tied to its control only for switches and text fields, so clicking a label never
  // fires an action button such as Reset or Rotate.
  const onlyChild = React.Children.count(children) === 1 && React.isValidElement(children) ? children : null;
  const controlId = onlyChild && LABELLABLE_CONTROLS.has(onlyChild.type)
    ? (onlyChild.props.id || generatedId)
    : null;
  const control = controlId && !onlyChild.props.id
    ? React.cloneElement(onlyChild, { id: controlId })
    : children;

  return (
    <div
      className={cn(
        'px-4 py-3',
        stacked ? 'space-y-2.5' : 'flex min-h-14 items-center justify-between gap-6',
        className
      )}
      aria-disabled={disabled || undefined}
    >
      <div className={cn('min-w-0', !stacked && 'flex-1', disabled && 'opacity-50')}>
        <label htmlFor={controlId || undefined} className={cn('block text-sm font-medium leading-5', strongTextClass(darkMode))}>
          {label}
        </label>
        {description && (
          <p className={cn('mt-0.5 text-[13px] leading-5', mutedTextClass(darkMode))}>{description}</p>
        )}
      </div>
      {children && (
        <div className={cn(stacked ? 'w-full' : 'flex shrink-0 items-center gap-2')}>{control}</div>
      )}
    </div>
  );
};

export const SettingsLinkRow = ({ label, description, meta, onClick, ariaLabel, darkMode }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={ariaLabel}
    className={cn(
      'flex min-h-14 w-full items-center gap-4 px-4 py-3 text-left transition-colors first:rounded-t-[7px] last:rounded-b-[7px]',
      darkMode ? 'hover:bg-white/[0.04]' : 'hover:bg-black/[0.025]'
    )}
  >
    <span className="min-w-0 flex-1">
      <span className={cn('block text-sm font-medium leading-5', strongTextClass(darkMode))}>{label}</span>
      {description && (
        <span className={cn('mt-0.5 block text-[13px] leading-5', mutedTextClass(darkMode))}>{description}</span>
      )}
    </span>
    {meta !== undefined && meta !== null && (
      <span className={cn('shrink-0 text-[13px] tabular-nums', mutedTextClass(darkMode))}>{meta}</span>
    )}
    <ChevronRight className={cn('h-4 w-4 shrink-0', mutedTextClass(darkMode))} aria-hidden />
  </button>
);

// A joined row of option buttons (alignment, emphasis, time steps). Buttons wrapped in a Tooltip
// sit inside a display:contents element, which divide-x cannot reach, so those callers add
// segmentDividerClass to every button after the first.
export const SegmentGroup = ({ darkMode, label, className, children }) => (
  <div
    role="group"
    aria-label={label}
    className={cn(
      'inline-flex h-8 items-stretch divide-x overflow-hidden rounded-md border',
      darkMode ? 'divide-white/10 border-white/12' : 'divide-black/10 border-black/15',
      className
    )}
  >
    {children}
  </div>
);

export const segmentButtonClass = (darkMode, active = false) => cn(
  'flex min-w-9 items-center justify-center px-2.5 text-[13px] font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500/50 disabled:cursor-not-allowed disabled:opacity-40',
  active
    ? (darkMode ? 'bg-white text-gray-900' : 'bg-gray-900 text-white')
    : (darkMode
      ? 'text-gray-200 hover:bg-white/[0.07] disabled:hover:bg-transparent'
      : 'text-gray-700 hover:bg-black/[0.04] disabled:hover:bg-transparent')
);

export const segmentDividerClass = (darkMode) => cn('border-l', darkMode ? 'border-white/10' : 'border-black/10');

const NOTICE_TONES = {
  info: {
    icon: Info,
    light: 'border-black/[0.08] bg-gray-50 text-gray-700 [&>svg]:text-gray-500',
    dark: 'border-white/[0.08] bg-white/[0.03] text-gray-300 [&>svg]:text-gray-400',
  },
  warning: {
    icon: AlertTriangle,
    light: 'border-amber-200 bg-amber-50 text-amber-900 [&>svg]:text-amber-600',
    dark: 'border-amber-400/20 bg-amber-400/[0.06] text-amber-100 [&>svg]:text-amber-400',
  },
  danger: {
    icon: AlertCircle,
    light: 'border-red-200 bg-red-50 text-red-900 [&>svg]:text-red-600',
    dark: 'border-red-400/20 bg-red-400/[0.06] text-red-100 [&>svg]:text-red-400',
  },
};

export const SettingsNotice = ({ tone = 'info', darkMode, className, children }) => {
  const config = NOTICE_TONES[tone] || NOTICE_TONES.info;
  const Icon = config.icon;
  return (
    <div className={cn('flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-[13px] leading-5', darkMode ? config.dark : config.light, className)}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
};
