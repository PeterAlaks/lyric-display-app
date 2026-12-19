import { Input } from '@/components/ui/input';
import { Tooltip } from '@/components/ui/tooltip';
import { ColorPicker } from '@/components/ui/color-picker';
import { cn } from '@/lib/utils';
import { DisclosureSetting, SettingRow, outputFieldClass, outputSwatchClass } from '../OutputSettingsShared';
import { sanitizeIntegerInput } from '../../utils/numberInput';

const DropShadowSettingsSection = ({
  darkMode,
  dropShadowAdvancedExpanded,
  dropShadowBlur,
  dropShadowOffsetX,
  dropShadowOffsetY,
  setDropShadowAdvancedExpanded,
  settings,
  update,
}) => {
  const fieldClass = outputFieldClass(darkMode);

  return (
    <DisclosureSetting
      expanded={dropShadowAdvancedExpanded}
      darkMode={darkMode}
      row={(
        <SettingRow
          label="Drop shadow"
          tooltip="Add shadow behind text for depth (0-10 opacity)"
          darkMode={darkMode}
          disclosure={{
            expanded: dropShadowAdvancedExpanded,
            onToggle: () => setDropShadowAdvancedExpanded(!dropShadowAdvancedExpanded),
          }}
        >
          <ColorPicker
            value={settings.dropShadowColor}
            onChange={(val) => update('dropShadowColor', val)}
            darkMode={darkMode}
            aria-label="Drop shadow colour"
            className={outputSwatchClass(darkMode)}
          />
          <Tooltip content="Shadow opacity (0-10)" side="top">
            <Input
              type="number"
              value={settings.dropShadowOpacity}
              onChange={(e) => update(
                'dropShadowOpacity',
                sanitizeIntegerInput(e.target.value, settings.dropShadowOpacity ?? 0, { min: 0, max: 10 })
              )}
              min="0"
              max="10"
              aria-label="Drop shadow opacity"
              className={cn('w-20', fieldClass)}
            />
          </Tooltip>
        </SettingRow>
      )}
    >
      <SettingRow
        sub
        label="Offset X / Y"
        tooltip="Shadow offset in pixels: negative moves it left or up, positive moves it right or down"
        darkMode={darkMode}
      >
        <Input
          type="number"
          value={dropShadowOffsetX}
          onChange={(e) => update(
            'dropShadowOffsetX',
            sanitizeIntegerInput(e.target.value, settings.dropShadowOffsetX ?? 0, { min: -50, max: 50 })
          )}
          min="-50"
          max="50"
          aria-label="Horizontal shadow offset"
          className={cn('w-20', fieldClass)}
        />
        <Input
          type="number"
          value={dropShadowOffsetY}
          onChange={(e) => update(
            'dropShadowOffsetY',
            sanitizeIntegerInput(e.target.value, settings.dropShadowOffsetY ?? 8, { min: -50, max: 50 })
          )}
          min="-50"
          max="50"
          aria-label="Vertical shadow offset"
          className={cn('w-20', fieldClass)}
        />
      </SettingRow>

      <SettingRow
        sub
        label="Blur"
        tooltip="Shadow blur radius in pixels (0 = sharp, higher = softer)"
        darkMode={darkMode}
      >
        <Input
          type="number"
          value={dropShadowBlur}
          onChange={(e) => update(
            'dropShadowBlur',
            sanitizeIntegerInput(e.target.value, settings.dropShadowBlur ?? 10, { min: 0, max: 50 })
          )}
          min="0"
          max="50"
          aria-label="Shadow blur"
          className={cn('w-20', fieldClass)}
        />
      </SettingRow>
    </DisclosureSetting>
  );
};

export default DropShadowSettingsSection;
