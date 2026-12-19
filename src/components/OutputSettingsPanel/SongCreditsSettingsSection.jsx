import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ColorPicker } from '@/components/ui/color-picker';
import { cn } from '@/lib/utils';
import { DisclosureSetting, SettingRow, outputFieldClass, outputMenuClass, outputSwatchClass } from '../OutputSettingsShared';
import { sanitizeIntegerInput } from '../../utils/numberInput';
import { DEFAULT_SONG_CREDITS_SETTINGS } from '../../context/lyricsStore/outputSlice';

const MODE_OPTIONS = [
  { value: 'off', label: 'Off' },
  { value: 'first', label: 'First line' },
  { value: 'last', label: 'Last line' },
  { value: 'first-last', label: 'First & last' },
  { value: 'always', label: 'Every line' },
];

const POSITION_OPTIONS = [
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'bottom-center', label: 'Bottom centre' },
  { value: 'bottom-right', label: 'Bottom right' },
  { value: 'top-left', label: 'Top left' },
  { value: 'top-center', label: 'Top centre' },
  { value: 'top-right', label: 'Top right' },
];

const SongCreditsSettingsSection = ({ darkMode, settings, update }) => {
  const [expanded, setExpanded] = useState(false);
  const mode = settings.songCreditsMode ?? DEFAULT_SONG_CREDITS_SETTINGS.songCreditsMode;
  const disabled = mode === 'off';
  const fieldClass = outputFieldClass(darkMode);
  const menuClass = outputMenuClass(darkMode);
  const fontSize = settings.songCreditsFontSize ?? DEFAULT_SONG_CREDITS_SETTINGS.songCreditsFontSize;
  const opacity = settings.songCreditsOpacity ?? DEFAULT_SONG_CREDITS_SETTINGS.songCreditsOpacity;

  return (
    <DisclosureSetting
      expanded={expanded}
      darkMode={darkMode}
      row={(
        <SettingRow
          label="Song credits"
          tooltip="Show the song title, writers, copyright, and CCLI numbers (add your CCLI licence number in Preferences > General)"
          darkMode={darkMode}
          disclosure={{ expanded, onToggle: () => setExpanded(!expanded) }}
        >
          <Select value={mode} onValueChange={(value) => update('songCreditsMode', value)}>
            <SelectTrigger className={cn('w-36', fieldClass)} aria-label="Show song credits">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className={menuClass}>
              {MODE_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
      )}
    >
      <SettingRow sub label="Position" darkMode={darkMode} disabled={disabled}>
        <Select
          value={settings.songCreditsPosition ?? DEFAULT_SONG_CREDITS_SETTINGS.songCreditsPosition}
          onValueChange={(value) => update('songCreditsPosition', value)}
          disabled={disabled}
        >
          <SelectTrigger className={cn('w-36', fieldClass)} aria-label="Credits position">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className={menuClass}>
            {POSITION_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingRow>

      <SettingRow sub label="Text size (px)" darkMode={darkMode} disabled={disabled}>
        <Input
          type="number"
          min="10"
          max="72"
          value={fontSize}
          disabled={disabled}
          onChange={(event) => update('songCreditsFontSize', sanitizeIntegerInput(event.target.value, fontSize, { min: 10, max: 72 }))}
          aria-label="Credits text size"
          className={cn('w-20', fieldClass)}
        />
      </SettingRow>

      <SettingRow sub label="Colour" darkMode={darkMode} disabled={disabled}>
        <ColorPicker
          value={settings.songCreditsColor ?? DEFAULT_SONG_CREDITS_SETTINGS.songCreditsColor}
          onChange={(value) => update('songCreditsColor', value)}
          darkMode={darkMode}
          aria-label="Credits colour"
          className={outputSwatchClass(darkMode)}
        />
      </SettingRow>

      <SettingRow sub label="Opacity (%)" darkMode={darkMode} disabled={disabled}>
        <Input
          type="number"
          min="10"
          max="100"
          step="5"
          value={opacity}
          disabled={disabled}
          onChange={(event) => update('songCreditsOpacity', sanitizeIntegerInput(event.target.value, opacity, { min: 10, max: 100 }))}
          aria-label="Credits opacity"
          className={cn('w-20', fieldClass)}
        />
      </SettingRow>
    </DisclosureSetting>
  );
};

export default SongCreditsSettingsSection;
