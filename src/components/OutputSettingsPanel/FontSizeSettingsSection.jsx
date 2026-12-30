import { ListStart, Sparkles } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { DisclosureSetting, SettingRow, outputFieldClass, outputMenuClass, outputTextClass, outputToggleButtonClass } from '../OutputSettingsShared';
import { sanitizeIntegerInput } from '../../utils/numberInput';
import { t } from '../../lib/i18n';

// What the outputs are drawing while max lines shrinks a lyric, from their presence reports.
// The font size field keeps showing (and editing) the preferred size; this is read-only.
const getFitReadout = (settings) => {
  if (!settings.maxLinesEnabled) return null;

  const preferredSize = Number.isFinite(settings.fontSize) ? settings.fontSize : 48;
  const instances = Array.isArray(settings.allInstances) ? settings.allInstances : [];
  const isFitting = (instance) => instance?.autosizerActive === true && Number.isFinite(instance.adjustedFontSize);

  if (instances.length === 0) {
    return settings.autosizerActive
      ? { label: '', tooltip: `Shrinking long lines to fit ${settings.maxLines ?? 3} lines` }
      : null;
  }

  const fittedSizes = instances.filter(isFitting).map((instance) => instance.adjustedFontSize);
  if (fittedSizes.length === 0) return null;

  const smallest = Math.min(...fittedSizes);
  const largest = Math.max(...fittedSizes);
  const label = smallest === largest ? `${smallest}` : `${smallest}–${largest}`;
  const headline = `Current line shrunk to fit ${settings.maxLines ?? 3} lines (preferred ${preferredSize}px)`;

  if (instances.length === 1) {
    return { label, tooltip: `${headline}: ${smallest}px` };
  }

  const displayLines = instances.map((instance, index) => {
    const viewport = instance.viewportWidth && instance.viewportHeight
      ? ` (${instance.viewportWidth}x${instance.viewportHeight})`
      : '';
    const size = isFitting(instance) ? instance.adjustedFontSize : preferredSize;
    return t('Display {0}{1}: {2}px', [index + 1, viewport, size]);
  });
  return { label, tooltip: [headline, ...displayLines].join('\n') };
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
  const fitReadout = getFitReadout(settings);
  const fieldClass = outputFieldClass(darkMode);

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
          {fitReadout && (
            <span
              className={cn('inline-flex items-center gap-1 tabular-nums text-blue-400', outputTextClass)}
              title={fitReadout.tooltip}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden />
              <span className="sr-only">Shrunk to fit:</span>
              {fitReadout.label}
            </span>
          )}
          <Input
            type="number"
            value={Number.isFinite(settings.fontSize) ? settings.fontSize : 48}
            onChange={(e) => {
              const next = sanitizeIntegerInput(
                e.target.value,
                settings.fontSize ?? 48,
                { min: 24, max: 300, clampMin: false }
              );
              update('fontSize', next);
            }}
            min="24"
            max="300"
            aria-label="Font size"
            className={cn('w-24', fieldClass)}
            title={maxLinesEnabled ? 'Preferred font size; long lines shrink to fit max lines' : 'Font size in pixels'}
          />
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
