import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export const getModalActionTone = (action = {}, index = 0, actionCount = 1) => {
  const explicitTone = (action.tone || action.intent || action.variant || '').toLowerCase();

  if (action.destructive || explicitTone === 'destructive' || explicitTone === 'danger') {
    return 'destructive';
  }
  if (explicitTone === 'default' || explicitTone === 'primary') {
    return 'primary';
  }
  if (explicitTone === 'outline' || explicitTone === 'secondary') {
    return 'secondary';
  }
  if (explicitTone === 'ghost' || explicitTone === 'tertiary' || explicitTone === 'link') {
    return 'tertiary';
  }

  if (actionCount <= 1 || action.autoFocus || index === actionCount - 1) {
    return 'primary';
  }
  return 'secondary';
};

export const getModalActionButtonVariant = (tone) => {
  if (tone === 'primary') return 'default';
  if (tone === 'tertiary') return 'ghost';
  return 'outline';
};

export const getModalActionButtonClassName = (tone, isDark = false) => {
  const shared = 'h-9 min-w-20 rounded-md px-4 text-sm font-medium shadow-none transition-colors focus-visible:ring-2 focus-visible:ring-blue-500/40';

  switch (tone) {
    case 'destructive':
      return cn(
        shared,
        'border border-red-600 bg-red-600 text-white hover:border-red-700 hover:bg-red-700 hover:text-white',
        isDark && 'border-red-500 bg-red-500 hover:border-red-600 hover:bg-red-600'
      );
    case 'secondary':
      return cn(
        shared,
        isDark
          ? 'border border-white/12 bg-white/[0.06] text-gray-100 hover:border-white/20 hover:bg-white/10 hover:text-white'
          : 'border border-black/12 bg-white text-gray-800 hover:border-black/20 hover:bg-gray-50 hover:text-gray-950'
      );
    case 'tertiary':
      return cn(
        shared,
        'min-w-0 border-0',
        isDark
          ? 'bg-transparent text-gray-300 hover:bg-white/[0.08] hover:text-white'
          : 'bg-transparent text-gray-600 hover:bg-black/5 hover:text-gray-950'
      );
    case 'primary':
    default:
      return cn(
        shared,
        isDark
          ? 'border border-blue-500 bg-blue-500 text-white hover:border-blue-400 hover:bg-blue-400 hover:text-white'
          : 'border border-blue-600 bg-blue-600 text-white hover:border-blue-700 hover:bg-blue-700 hover:text-white'
      );
  }
};

export function ModalActionButton({
  action,
  actionIndex = 0,
  actionCount = 1,
  className,
  darkMode = false,
  tone,
  variant,
  ...props
}) {
  const resolvedTone = tone || getModalActionTone(action, actionIndex, actionCount);

  return (
    <Button
      variant={variant || getModalActionButtonVariant(resolvedTone)}
      className={cn(getModalActionButtonClassName(resolvedTone, darkMode), className)}
      {...props}
    />
  );
}

export function ModalFooter({
  children,
  className,
  darkMode = false,
  leading,
  align = 'end',
}) {
  const alignClass = align === 'between' ? 'justify-between' : align === 'start' ? 'justify-start' : 'justify-end';

  return (
    <div
      className={cn(
        'flex shrink-0 flex-wrap items-center gap-2 border-t px-6 py-3.5',
        alignClass,
        darkMode ? 'border-white/[0.07] bg-black/20' : 'border-black/[0.07] bg-gray-50/80',
        className
      )}
    >
      {leading && <div className="mr-auto min-w-0 flex-1 text-[13px] text-gray-500 dark:text-gray-400">{leading}</div>}
      {children}
    </div>
  );
}
