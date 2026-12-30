import React from 'react';
import { Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip } from '@/components/ui/tooltip';
import { PaintPicker } from '@/components/ui/paint-picker';
import { cn } from '@/lib/utils';
import {
  DisclosureSetting,
  OutputSettingsGroup,
  SettingNote,
  SettingRow,
  outputButtonClass,
  outputFieldClass,
  outputMenuClass,
  outputSwatchClass,
} from '../OutputSettingsShared';
import { sanitizeIntegerInput, sanitizeNumberInput } from '../../utils/numberInput';

const FULLSCREEN_ELEMENT_POSITIONS = [
  ['top-left', 'Top left'],
  ['top-center', 'Top centre'],
  ['top-right', 'Top right'],
  ['center-left', 'Centre left'],
  ['center', 'Centre'],
  ['center-right', 'Centre right'],
  ['bottom-left', 'Bottom left'],
  ['bottom-center', 'Bottom centre'],
  ['bottom-right', 'Bottom right'],
];

const LoadedMediaNote = ({ darkMode, name, sub = false }) => (
  <SettingNote darkMode={darkMode} sub={sub}>
    <span className="block truncate" title={name}>
      <span className={darkMode ? 'text-gray-300' : 'text-gray-700'}>Loaded:</span> {name}
    </span>
  </SettingNote>
);

const FullscreenBackgroundOpacityInput = ({ darkMode, settings, update }) => {
  const currentOpacity = settings.fullScreenBackgroundOpacity ?? 10;
  const [opacityInput, setOpacityInput] = React.useState(() => String(currentOpacity));

  React.useEffect(() => {
    const currentNumeric = Number.parseFloat(opacityInput);
    if (Number.isFinite(currentNumeric) && currentNumeric === currentOpacity) return;
    setOpacityInput(String(currentOpacity));
  }, [currentOpacity, opacityInput]);

  const handleChange = (value) => {
    setOpacityInput(value);
    const parsed = sanitizeNumberInput(value, currentOpacity, {
      min: 0,
      max: 10,
      clampMin: false,
    });
    if (Number.isFinite(parsed) && parsed !== currentOpacity) {
      update('fullScreenBackgroundOpacity', parsed);
    }
  };

  const handleBlur = () => {
    const parsed = sanitizeNumberInput(opacityInput, currentOpacity, { min: 0, max: 10 });
    setOpacityInput(String(parsed));
    update('fullScreenBackgroundOpacity', parsed);
  };

  return (
    <Tooltip content="Full screen background opacity (0–10)" side="top">
      <Input
        type="number"
        value={opacityInput}
        onChange={(event) => handleChange(event.target.value)}
        onBlur={handleBlur}
        min="0"
        max="10"
        step="0.1"
        inputMode="decimal"
        aria-label="Full screen background opacity"
        className={cn('w-20', outputFieldClass(darkMode))}
      />
    </Tooltip>
  );
};

const FullscreenSettingsSection = ({
  darkMode,
  fullScreenAdvancedExpanded,
  setFullScreenAdvancedExpanded,
  fullScreenBackgroundTypeValue,
  handleFullScreenBackgroundTypeChange,
  fullScreenBackgroundColorValue,
  fullScreenBackgroundPaintValue,
  handleFullScreenPaintChange,
  openMediaLibrary,
  hasBackgroundMedia,
  uploadedMediaName,
  settings,
  update,
  openFullScreenElementMediaLibrary,
  hasFullScreenElementMedia,
  fullScreenElementMediaName,
  handleFullScreenElementToggle,
  openVisualizerSettings,
}) => {
  const fieldClass = outputFieldClass(darkMode);
  const elementEnabled = Boolean(settings.fullScreenElementEnabled);

  return (
    <OutputSettingsGroup darkMode={darkMode}>
      <DisclosureSetting
        expanded={fullScreenAdvancedExpanded}
        darkMode={darkMode}
        row={(
          <SettingRow
            label="Full screen"
            tooltip="Configure full screen background and overlay settings"
            darkMode={darkMode}
            disclosure={{
              expanded: fullScreenAdvancedExpanded,
              onToggle: () => setFullScreenAdvancedExpanded(!fullScreenAdvancedExpanded),
            }}
          />
        )}
      >
        <SettingRow sub label="Background" tooltip="What fills the screen behind the lyrics" darkMode={darkMode}>
          <Select
            value={fullScreenBackgroundTypeValue}
            onValueChange={handleFullScreenBackgroundTypeChange}
          >
            <SelectTrigger className={cn('w-36', fieldClass)} aria-label="Full screen background type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className={outputMenuClass(darkMode)}>
              <SelectItem value="color">Colour</SelectItem>
              <SelectItem value="media">Image / Video</SelectItem>
              <SelectItem value="visualizer">Visualizer</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>

        {fullScreenBackgroundTypeValue === 'color' ? (
          <SettingRow sub label="Fill" tooltip="Solid colour or gradient" darkMode={darkMode}>
            <PaintPicker
              value={fullScreenBackgroundPaintValue}
              fallbackColor={fullScreenBackgroundColorValue}
              onChange={handleFullScreenPaintChange}
              darkMode={darkMode}
              aria-label="Full screen background fill"
              className={outputSwatchClass(darkMode)}
            />
          </SettingRow>
        ) : fullScreenBackgroundTypeValue === 'media' ? (
          <div>
            <SettingRow sub label="Media" darkMode={darkMode}>
              <Button variant="outline" onClick={openMediaLibrary} className={outputButtonClass(darkMode)}>
                {hasBackgroundMedia ? 'Change Media' : 'Choose Media'}
              </Button>
            </SettingRow>
            {hasBackgroundMedia && (
              <div className="-mt-2">
                <LoadedMediaNote darkMode={darkMode} name={uploadedMediaName} sub />
              </div>
            )}
          </div>
        ) : (
          <SettingRow sub label="Visualizer" darkMode={darkMode}>
            <Tooltip content="Configure visualizer" side="top">
              <Button
                variant="outline"
                onClick={openVisualizerSettings}
                aria-label="Configure visualizer"
                className={cn(outputButtonClass(darkMode), 'gap-1.5 [&_svg]:size-3.5')}
              >
                <Settings2 aria-hidden />
                Configure
              </Button>
            </Tooltip>
          </SettingRow>
        )}

        <SettingRow sub label="Opacity" tooltip="Full screen background opacity (0–10)" darkMode={darkMode}>
          <FullscreenBackgroundOpacityInput
            darkMode={darkMode}
            settings={settings}
            update={update}
          />
        </SettingRow>

        <SettingRow
          sub
          label="Always show background"
          tooltip="Show fullscreen background even when the output is toggled off"
          darkMode={darkMode}
        >
          <Switch
            checked={Boolean(settings.alwaysShowBackground)}
            onCheckedChange={(checked) => update('alwaysShowBackground', checked)}
            aria-label="Toggle always show background"
            size="small"
            variant="control"
          />
        </SettingRow>

        <DisclosureSetting
          expanded={elementEnabled}
          darkMode={darkMode}
          row={(
            <SettingRow
              sub
              label="Image overlay"
              tooltip="Add an image element over the full screen background and under the lyrics"
              darkMode={darkMode}
            >
              {elementEnabled && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => openFullScreenElementMediaLibrary()}
                  className={outputButtonClass(darkMode)}
                >
                  {hasFullScreenElementMedia ? 'Change Media' : 'Choose Media'}
                </Button>
              )}
              <Switch
                checked={elementEnabled}
                onCheckedChange={handleFullScreenElementToggle}
                aria-label="Toggle full screen image element"
                size="small"
                variant="control"
              />
            </SettingRow>
          )}
        >
          {hasFullScreenElementMedia && (
            <LoadedMediaNote darkMode={darkMode} name={fullScreenElementMediaName} sub />
          )}

          <SettingRow sub label="Position" darkMode={darkMode}>
            <Select
              value={settings.fullScreenElementPosition ?? 'center'}
              onValueChange={(val) => update('fullScreenElementPosition', val)}
            >
              <SelectTrigger className={cn('w-36', fieldClass)} aria-label="Image overlay position">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={outputMenuClass(darkMode)}>
                {FULLSCREEN_ELEMENT_POSITIONS.map(([value, label]) => (
                  <SelectItem key={value} value={value}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>

          <SettingRow sub label="Scale (%)" darkMode={darkMode}>
            <Input
              type="number"
              value={settings.fullScreenElementScale ?? 25}
              onChange={(e) => update(
                'fullScreenElementScale',
                sanitizeNumberInput(e.target.value, settings.fullScreenElementScale ?? 25, { min: 1, max: 100 })
              )}
              min="1"
              max="100"
              step="1"
              aria-label="Image overlay scale"
              className={cn('w-20', fieldClass)}
            />
          </SettingRow>

          <SettingRow sub label="Opacity" darkMode={darkMode}>
            <Input
              type="number"
              value={settings.fullScreenElementOpacity ?? 2.5}
              onChange={(e) => update(
                'fullScreenElementOpacity',
                sanitizeNumberInput(e.target.value, settings.fullScreenElementOpacity ?? 2.5, { min: 1, max: 10 })
              )}
              min="1"
              max="10"
              step="0.1"
              inputMode="decimal"
              aria-label="Image overlay opacity"
              className={cn('w-20', fieldClass)}
            />
          </SettingRow>

          <SettingRow sub label="Blur" darkMode={darkMode}>
            <Input
              type="number"
              value={settings.fullScreenElementBlur ?? 0}
              onChange={(e) => update(
                'fullScreenElementBlur',
                sanitizeNumberInput(e.target.value, settings.fullScreenElementBlur ?? 0, { min: 0, max: 100 })
              )}
              min="0"
              max="100"
              step="0.5"
              aria-label="Image overlay blur"
              className={cn('w-20', fieldClass)}
            />
          </SettingRow>

          <SettingRow sub label="X & Y margins" darkMode={darkMode}>
            <Input
              type="number"
              value={settings.fullScreenElementPaddingX ?? 0}
              onChange={(e) => update(
                'fullScreenElementPaddingX',
                sanitizeIntegerInput(e.target.value, settings.fullScreenElementPaddingX ?? 0, { min: 0, max: 500 })
              )}
              min="0"
              max="500"
              aria-label="Image element X margin"
              className={cn('w-20', fieldClass)}
            />
            <Input
              type="number"
              value={settings.fullScreenElementPaddingY ?? 0}
              onChange={(e) => update(
                'fullScreenElementPaddingY',
                sanitizeIntegerInput(e.target.value, settings.fullScreenElementPaddingY ?? 0, { min: 0, max: 500 })
              )}
              min="0"
              max="500"
              aria-label="Image element Y margin"
              className={cn('w-20', fieldClass)}
            />
          </SettingRow>
        </DisclosureSetting>
      </DisclosureSetting>
    </OutputSettingsGroup>
  );
};

export default FullscreenSettingsSection;
