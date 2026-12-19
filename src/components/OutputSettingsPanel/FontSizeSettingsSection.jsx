import { ListStart, Sparkles } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { DisclosureSetting, SettingRow, outputFieldClass, outputMenuClass, outputTextClass, outputToggleButtonClass } from '../OutputSettingsShared';
import { sanitizeIntegerInput } from '../../utils/numberInput';

const getAutosizerDisplayState = (settings) => {
  const baseFont = Number.isFinite(settings.fontSize) ? settings.fontSize : 24;
  const instanceCount = settings.instanceCount || 0;
  const hasMultipleInstances = instanceCount > 1;
  const allInstances = settings.allInstances || [];

  let anyInstanceResizing = false;
  let primaryAdjustedSize = null;

  if (settings.maxLinesEnabled && instanceCount > 0) {
    if (hasMultipleInstances && allInstances.length > 0) {
      anyInstanceResizing = allInstances.some((inst) => inst.autosizerActive === true);
      const primaryInstance = allInstances.reduce((largest, current) => {
        if (!largest) return current;
        const largestArea = (largest.viewportWidth || 0) * (largest.viewportHeight || 0);
        const currentArea = (current.viewportWidth || 0) * (current.viewportHeight || 0);
        return currentArea > largestArea ? current : largest;
      }, null);
      primaryAdjustedSize = primaryInstance?.adjustedFontSize ?? null;
    } else if (allInstances.length > 0) {
      const singleInstance = allInstances[0];
      anyInstanceResizing = Boolean(singleInstance?.autosizerActive);
      primaryAdjustedSize = singleInstance?.adjustedFontSize ?? null;
    } else if (settings.autosizerActive) {
      anyInstanceResizing = true;
      primaryAdjustedSize = null;
    }
  }

  const primaryInstanceResizing = anyInstanceResizing && primaryAdjustedSize !== null && primaryAdjustedSize !== baseFont;
  const displayFontSize = primaryInstanceResizing ? primaryAdjustedSize : baseFont;

  const primaryViewport = settings.primaryViewportWidth && settings.primaryViewportHeight
    ? `${settings.primaryViewportWidth}x${settings.primaryViewportHeight}`
    : null;

  let inputDisplayValue = displayFontSize;
  if (hasMultipleInstances && anyInstanceResizing && allInstances.length > 0) {
    const primaryValue = displayFontSize;
    const otherResizingInstance = allInstances.find((inst) =>
      inst.autosizerActive === true &&
      inst.adjustedFontSize !== primaryValue
    );

    if (otherResizingInstance) {
      const otherValue = otherResizingInstance.adjustedFontSize ?? baseFont;
      inputDisplayValue = allInstances.length > 2
        ? `${primaryValue}, ${otherValue}...`
        : `${primaryValue}, ${otherValue}`;
    } else if (allInstances.length > 1) {
      inputDisplayValue = `${primaryValue}...`;
    }
  }

  let tooltipText = '';
  if (anyInstanceResizing) {
    if (hasMultipleInstances) {
      tooltipText = `Auto-resizing active on ${instanceCount} displays\n\nPrimary (${primaryViewport}): ${displayFontSize}px`;
      if (allInstances.length > 0) {
        allInstances.forEach((inst, idx) => {
          const viewport = `${inst.viewportWidth}x${inst.viewportHeight}`;
          const size = inst.adjustedFontSize ?? baseFont;
          tooltipText += `\nDisplay ${idx + 1} (${viewport}): ${size}px`;
        });
      }
      tooltipText += `\n\nPreferred size: ${settings.fontSize}px`;
    } else {
      tooltipText = `Auto-resizing active: ${displayFontSize}px (preferred: ${settings.fontSize}px)`;
    }
  } else {
    tooltipText = 'Set the preferred font size in pixels';
  }

  return {
    anyInstanceResizing,
    displayFontSize,
    inputDisplayValue,
    primaryInstanceResizing,
    tooltipText,
  };
};

const FontSizeSettingsSection = ({
  currentFontSize,
  darkMode,
  fontSizeAdvancedExpanded,
  handleTranslationFontSizeChange,
  handleTranslationFontSizeModeChange,
  maxLinesEnabled,
  setFontSizeAdvancedExpanded,
  settings,
  translationFontSize,
  translationFontSizeMode,
  update,
}) => {
  const {
    anyInstanceResizing,
    displayFontSize,
    inputDisplayValue,
    primaryInstanceResizing,
    tooltipText,
  } = getAutosizerDisplayState(settings);

  const fieldClass = outputFieldClass(darkMode);
  const showMultiDisplayReadout = settings.instanceCount > 1 && anyInstanceResizing && primaryInstanceResizing;

  return (
    <DisclosureSetting
      expanded={fontSizeAdvancedExpanded}
      darkMode={darkMode}
      row={(
        <SettingRow
          label="Font size"
          tooltip="Adjust text size in pixels (24-300)"
          darkMode={darkMode}
          disclosure={{
            expanded: fontSizeAdvancedExpanded,
            onToggle: () => setFontSizeAdvancedExpanded(!fontSizeAdvancedExpanded),
          }}
        >
          {anyInstanceResizing && (
            <span className="inline-flex" title={tooltipText} aria-live="polite">
              <Sparkles className="h-4 w-4 text-blue-400" aria-label="Auto-resizing active" />
            </span>
          )}
          {showMultiDisplayReadout ? (
            <div
              className={cn(
                'flex h-9 w-24 cursor-not-allowed items-center rounded-lg border px-3 tabular-nums',
                outputTextClass,
                darkMode ? 'border-white/10 bg-white/2 text-gray-400' : 'border-black/10 bg-gray-50 text-gray-500'
              )}
              title={tooltipText}
            >
              {inputDisplayValue}
            </div>
          ) : (
            <Input
              type="number"
              value={Number.isFinite(displayFontSize) ? displayFontSize : 24}
              onChange={(e) => {
                const next = sanitizeIntegerInput(
                  e.target.value,
                  settings.fontSize ?? 24,
                  { min: 24, max: 300, clampMin: false }
                );
                update('fontSize', next);
              }}
              min="24"
              max="300"
              disabled={primaryInstanceResizing}
              aria-label="Font size"
              className={cn('w-24', fieldClass, primaryInstanceResizing && 'cursor-not-allowed opacity-80')}
              title={tooltipText}
            />
          )}
          <Tooltip content="Enable adaptive text fitting with max lines limit" side="top">
            <button
              type="button"
              onClick={() => update('maxLinesEnabled', !settings.maxLinesEnabled)}
              aria-pressed={Boolean(settings.maxLinesEnabled)}
              aria-label="Fit text to max lines"
              className={outputToggleButtonClass(darkMode, settings.maxLinesEnabled)}
            >
              <ListStart className="h-3.5 w-3.5" aria-hidden />
            </button>
          </Tooltip>
        </SettingRow>
      )}
    >
      <SettingRow
        sub
        label="Max lines"
        tooltip="Lines a lyric may wrap to before the text shrinks to fit"
        darkMode={darkMode}
        disabled={!maxLinesEnabled}
      >
        <Input
          type="number"
          value={settings.maxLines ?? 3}
          onChange={(e) => update(
            'maxLines',
            sanitizeIntegerInput(e.target.value, settings.maxLines ?? 3, { min: 1, max: 10 })
          )}
          min="1"
          max="10"
          disabled={!maxLinesEnabled}
          aria-label="Max lines"
          className={cn('w-20', fieldClass)}
        />
      </SettingRow>

      <SettingRow
        sub
        label="Minimum font size"
        tooltip="Smallest size the text may shrink to while fitting"
        darkMode={darkMode}
        disabled={!maxLinesEnabled}
      >
        <Input
          type="number"
          value={settings.minFontSize ?? 24}
          onChange={(e) => update(
            'minFontSize',
            sanitizeIntegerInput(
              e.target.value,
              settings.minFontSize ?? 24,
              { min: 12, max: 100, clampMin: false }
            )
          )}
          min="12"
          max="100"
          disabled={!maxLinesEnabled}
          aria-label="Minimum font size"
          className={cn('w-20', fieldClass)}
        />
      </SettingRow>

      <SettingRow
        sub
        label="Translation size"
        tooltip="Bound keeps translation lines in proportion to the main text"
        darkMode={darkMode}
      >
        <Select
          value={translationFontSizeMode}
          onValueChange={handleTranslationFontSizeModeChange}
        >
          <SelectTrigger className={cn('w-28', fieldClass)} aria-label="Translation size mode">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className={outputMenuClass(darkMode)}>
            <SelectItem value="bound">Bound</SelectItem>
            <SelectItem value="custom">Custom</SelectItem>
          </SelectContent>
        </Select>

        {translationFontSizeMode === 'custom' && (
          <Tooltip content={`Translation font size (max: ${currentFontSize}px)`} side="top">
            <Input
              type="number"
              value={translationFontSize}
              onChange={(e) => handleTranslationFontSizeChange(e.target.value)}
              min="12"
              max={currentFontSize}
              aria-label="Translation font size"
              className={cn('w-20', fieldClass)}
            />
          </Tooltip>
        )}
      </SettingRow>
    </DisclosureSetting>
  );
};

export default FontSizeSettingsSection;
