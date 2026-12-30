import { Input } from '@/components/ui/input';
import { ColorPicker } from '@/components/ui/color-picker';
import { cn } from '@/lib/utils';
import { SettingRow, SpacingSliderRow, outputFieldClass, outputSwatchClass } from '../OutputSettingsShared';
import { sanitizeIntegerInput } from '../../utils/numberInput';

const TypographySpacingSection = ({ darkMode, settings, update }) => (
  <>
    <SpacingSliderRow
      darkMode={darkMode}
      label="Letter spacing"
      tooltip="Adjust letter spacing (-5 to 20 pixels)"
      value={settings.letterSpacing ?? 0}
      min={-5}
      max={20}
      sliderStep={0.5}
      inputStep={0.5}
      onChange={(val) => update('letterSpacing', val)}
    />
    <SpacingSliderRow
      darkMode={darkMode}
      label="Line spacing"
      tooltip="Adjust line spacing (0.8 to 3.0)"
      value={settings.lineSpacing ?? 1}
      min={0.8}
      max={3}
      sliderStep={0.01}
      inputStep={0.1}
      onChange={(val) => update('lineSpacing', val)}
    />
  </>
);

export const TextBorderSetting = ({ darkMode, settings, update }) => (
  <SettingRow
    label="Text border"
    tooltip="Add an outline around text for better visibility (0-10px)"
    darkMode={darkMode}
  >
    <ColorPicker
      value={settings.borderColor ?? '#000000'}
      onChange={(val) => update('borderColor', val)}
      darkMode={darkMode}
      aria-label="Text border colour"
      className={outputSwatchClass(darkMode)}
    />
    <Input
      type="number"
      value={settings.borderSize ?? 0}
      onChange={(e) => update(
        'borderSize',
        sanitizeIntegerInput(e.target.value, settings.borderSize ?? 0, { min: 0, max: 10 })
      )}
      min="0"
      max="10"
      aria-label="Text border size"
      className={cn('w-20', outputFieldClass(darkMode))}
    />
  </SettingRow>
);

export default TypographySpacingSection;
