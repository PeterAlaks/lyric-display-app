import { Rows3 } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { SettingRow, outputFieldClass, outputMenuClass, outputToggleButtonClass } from '../OutputSettingsShared';
import { sanitizeIntegerInput } from '../../utils/numberInput';

// Sub-rows of the Background setting: how tall the band behind the lyrics is.
const BackgroundBandSettingsSection = ({
  applySettings,
  backgroundBandCustomLines,
  backgroundBandHeightMode,
  backgroundBandLockedToMaxLines,
  backgroundBandVerticalPadding,
  darkMode,
  handleBackgroundHeightModeChange,
  handleCustomLinesChange,
  maxLinesEnabled,
  maxLinesValue,
  settings,
  update,
}) => {
  const fieldClass = outputFieldClass(darkMode);
  const linesLocked = backgroundBandLockedToMaxLines && maxLinesEnabled;

  return (
    <>
      <SettingRow
        sub
        label="Band height"
        tooltip="Adaptive follows the lyrics; custom sets the band to a number of lines"
        darkMode={darkMode}
      >
        <Select
          value={backgroundBandHeightMode}
          onValueChange={handleBackgroundHeightModeChange}
        >
          <SelectTrigger className={cn('w-28', fieldClass)} aria-label="Band height">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className={outputMenuClass(darkMode)}>
            <SelectItem value="adaptive">Adaptive</SelectItem>
            <SelectItem value="custom">Custom</SelectItem>
          </SelectContent>
        </Select>
      </SettingRow>

      {backgroundBandHeightMode === 'custom' && (
        <SettingRow
          sub
          label="Band lines"
          tooltip="Number of lines for band height"
          darkMode={darkMode}
        >
          <Tooltip
            content={
              !maxLinesEnabled
                ? 'Turn on max lines to lock the band to it'
                : backgroundBandLockedToMaxLines
                  ? `Locked to Max Lines (${maxLinesValue}). Click to unlock`
                  : `Click to lock to Max Lines (${maxLinesValue})`
            }
            side="top"
          >
            <button
              type="button"
              onClick={() => {
                if (maxLinesEnabled) {
                  applySettings({
                    backgroundBandLockedToMaxLines: !backgroundBandLockedToMaxLines,
                    backgroundBandCustomLines: !backgroundBandLockedToMaxLines ? maxLinesValue : backgroundBandCustomLines
                  });
                }
              }}
              disabled={!maxLinesEnabled}
              aria-pressed={linesLocked}
              aria-label={backgroundBandLockedToMaxLines ? 'Unlock from max lines' : 'Lock to max lines'}
              className={outputToggleButtonClass(darkMode, linesLocked)}
            >
              <Rows3 className="h-3.5 w-3.5" aria-hidden />
            </button>
          </Tooltip>
          <Input
            type="number"
            value={backgroundBandCustomLines}
            onChange={(e) => handleCustomLinesChange(e.target.value)}
            min="1"
            max={maxLinesEnabled ? maxLinesValue : 10}
            disabled={linesLocked}
            aria-label="Band lines"
            className={cn('w-20', fieldClass)}
          />
        </SettingRow>
      )}

      <SettingRow
        sub
        label="Vertical padding"
        tooltip="Vertical padding for background band (in pixels)"
        darkMode={darkMode}
      >
        <Input
          type="number"
          value={backgroundBandVerticalPadding}
          onChange={(e) => update(
            'backgroundBandVerticalPadding',
            sanitizeIntegerInput(
              e.target.value,
              settings.backgroundBandVerticalPadding ?? 20,
              { min: 0, max: 100 }
            )
          )}
          min="0"
          max="100"
          aria-label="Band vertical padding"
          className={cn('w-20', fieldClass)}
        />
      </SettingRow>
    </>
  );
};

export default BackgroundBandSettingsSection;
