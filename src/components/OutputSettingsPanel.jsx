import React from 'react';
import { createPortal } from 'react-dom';
import { useDarkModeState, useOutputSettings as useOutputSettingsSelector, useStageSettings, useIndividualOutputState, useOutputEnabled, useSetOutputEnabledAction } from '../hooks/useStoreSelectors';
import { useOptionalControlSocket } from '../context/ControlSocketProvider';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Tooltip } from '@/components/ui/tooltip';
import { ColorPicker } from "@/components/ui/color-picker";
import { PaintPicker } from "@/components/ui/paint-picker";
import useToast from '../hooks/useToast';
import useModal from '../hooks/useModal';
import useOutputToggle from '../hooks/OutputSettingsPanel/useOutputToggle';
import useFullscreenBackground from '../hooks/OutputSettingsPanel/useFullscreenBackground';
import useAdvancedSectionPersistence from '../hooks/OutputSettingsPanel/useAdvancedSectionPersistence';
import useTypographyAndBands from '../hooks/OutputSettingsPanel/useTypographyAndBands';
import useFullscreenModeState from '../hooks/OutputSettingsPanel/useFullscreenModeState';
import useFullscreenElementMedia from '../hooks/OutputSettingsPanel/useFullscreenElementMedia';
import { Clock, LayoutGrid, User, X } from 'lucide-react';
import FontSelect from './FontSelect';
import StageSettingsPanel from './StageSettingsPanel';
import BackgroundBandSettingsSection from './OutputSettingsPanel/BackgroundBandSettingsSection';
import DropShadowSettingsSection from './OutputSettingsPanel/DropShadowSettingsSection';
import FontSizeSettingsSection from './OutputSettingsPanel/FontSizeSettingsSection';
import FullscreenSettingsSection from './OutputSettingsPanel/FullscreenSettingsSection';
import PanelHeaderActions from './OutputSettingsPanel/PanelHeaderActions';
import TransitionSettingsSection from './OutputSettingsPanel/TransitionSettingsSection';
import TypographySpacingSection, { TextBorderSetting } from './OutputSettingsPanel/TypographySpacingSection';
import ButterchurnVisualizerSettings from './ButterchurnVisualizerSettings';
import {
  AdvancedCollapse,
  AlignmentRow,
  DisclosureSetting,
  EmphasisRow,
  OutputSettingsGroup,
  SettingRow,
  blurInputOnEnter,
  outputFieldClass,
  outputMenuClass,
  outputSwatchClass,
  outputTextClass,
} from './OutputSettingsShared';
import SongCreditsSettingsSection from './OutputSettingsPanel/SongCreditsSettingsSection';
import { sanitizeIntegerInput, sanitizeNumberInput } from '../utils/numberInput';
import { outputTemplates } from '../utils/outputTemplates';
import { formatOutputLabel } from '../utils/outputLabels';
import { cn } from '@/lib/utils';
import { resolveBackendUrl } from '../utils/network';
import { LYRIC_TRANSITION_ANIMATION_OPTIONS } from '../../shared/transitionSettings.js';
import {
  KINETIC_INTENSITY_OPTIONS,
  KINETIC_TRANSITION,
  normalizeKineticSettings,
} from '../../shared/kineticTypography.js';

// These wrappers intentionally live at module scope. Dock settings receive live
// updates while their portal-based pickers are open, so changing a wrapper's
// component identity during a render would remount the picker and close it.
// The dock always renders the panel dark.
const CompactSettingField = ({ label, children }) => (
  <div className="min-w-0 space-y-1.5" data-output-compact-setting-field>
    <div className="text-xs font-medium text-gray-400">{label}</div>
    {children}
  </div>
);

const CompactSettingSection = ({ title, children }) => (
  <section className="space-y-2.5 text-gray-100">
    <h4 className="text-[13px] font-semibold text-gray-200">{title}</h4>
    {children}
  </section>
);

const CompactSettingsGrid = ({ children }) => (
  <div
    className="grid gap-x-2 gap-y-3"
    style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(128px, 1fr))' }}
  >
    {children}
  </div>
);

const CompactToggleButton = ({ active, disabled = false, onClick, children, className = '' }) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    aria-pressed={Boolean(active)}
    className={cn(
      'h-8 rounded-lg border px-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
      active
        ? 'border-white bg-white text-gray-900'
        : 'border-white/10 bg-white/4 text-gray-300 hover:bg-white/8 hover:text-white',
      className
    )}
  >
    {children}
  </button>
);

const CompactOutputHeader = ({ label, enabled, onToggle }) => (
  <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/8 bg-white/2 px-3.5 py-2.5">
    <div className="min-w-0">
      <div className="truncate text-sm font-semibold leading-5 text-gray-100">{label}</div>
      <div className="text-xs text-gray-400">{enabled ? 'Enabled' : 'Disabled'}</div>
    </div>
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={enabled}
      className={cn(
        'h-8 shrink-0 rounded-lg px-3 text-xs font-semibold transition-colors',
        enabled
          ? 'bg-green-600 text-white hover:bg-green-700'
          : 'border border-white/10 bg-white/4 text-gray-300 hover:bg-white/8'
      )}
    >
      {enabled ? 'On' : 'Off'}
    </button>
  </div>
);

const LyricsPositionSection = ({
  darkMode,
  lyricsPositionValue,
  handleLyricsPositionChange,
}) => (
  <SettingRow
    label="Lyrics position"
    tooltip="Choose where lyrics appear vertically on screen"
    darkMode={darkMode}
  >
    <Select
      value={lyricsPositionValue}
      onValueChange={handleLyricsPositionChange}
    >
      <SelectTrigger className={cn('w-40', outputFieldClass(darkMode))} aria-label="Lyrics position">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className={outputMenuClass(darkMode)}>
        <SelectItem value="upper">Upper third</SelectItem>
        <SelectItem value="center">Centre</SelectItem>
        <SelectItem value="lower">Lower third</SelectItem>
      </SelectContent>
    </Select>
  </SettingRow>
);

const FontStyleSection = ({ darkMode, fontStyle, onChange }) => (
  <SettingRow
    label="Font"
    tooltip="Select font family for lyric display"
    darkMode={darkMode}
    controlsClassName="w-56 min-w-0 shrink"
  >
    <FontSelect
      value={fontStyle}
      onChange={onChange}
      darkMode={darkMode}
      triggerClassName={cn('w-full rounded-lg', outputTextClass)}
      containerClassName="relative w-full"
    />
  </SettingRow>
);

const FontColorSection = ({
  darkMode,
  fontColor,
  onChange,
  translationLineColor,
  onTranslationColorChange,
  fontColorAdvancedExpanded,
  setFontColorAdvancedExpanded
}) => (
  <DisclosureSetting
    expanded={fontColorAdvancedExpanded}
    darkMode={darkMode}
    row={(
      <SettingRow
        label="Font colour"
        tooltip="Choose the color of your lyrics text"
        darkMode={darkMode}
        disclosure={{
          expanded: fontColorAdvancedExpanded,
          onToggle: () => setFontColorAdvancedExpanded(!fontColorAdvancedExpanded),
        }}
      >
        <ColorPicker
          value={fontColor}
          onChange={onChange}
          darkMode={darkMode}
          aria-label="Font colour"
          className={outputSwatchClass(darkMode)}
        />
      </SettingRow>
    )}
  >
    <SettingRow sub label="Translation colour" tooltip="Colour of translation lines in grouped lyrics" darkMode={darkMode}>
      <ColorPicker
        value={translationLineColor}
        onChange={onTranslationColorChange}
        darkMode={darkMode}
        aria-label="Translation colour"
        className={outputSwatchClass(darkMode)}
      />
    </SettingRow>
  </DisclosureSetting>
);

const BackgroundSection = ({
  applySettings,
  darkMode,
  settings,
  update,
  backgroundAdvancedExpanded,
  setBackgroundAdvancedExpanded,
  fullScreenModeChecked,
  backgroundDisabledTooltip
}) => {
  const [opacityInput, setOpacityInput] = React.useState(() => String(settings.backgroundOpacity ?? 0));

  React.useEffect(() => {
    const normalized = settings.backgroundOpacity ?? 0;
    const currentNumeric = parseFloat(opacityInput);
    if (!Number.isNaN(currentNumeric) && currentNumeric === normalized) {
      return;
    }
    setOpacityInput(String(normalized));
  }, [opacityInput, settings.backgroundOpacity]);

  const handleOpacityChange = (value) => {
    setOpacityInput(value);
    const parsed = sanitizeNumberInput(
      value,
      settings.backgroundOpacity ?? 0,
      { min: 0, max: 10, clampMin: false }
    );
    if (Number.isFinite(parsed) && parsed !== settings.backgroundOpacity) {
      update('backgroundOpacity', parsed);
    }
  };

  const handleOpacityBlur = () => {
    const parsed = sanitizeNumberInput(opacityInput, settings.backgroundOpacity ?? 0, { min: 0, max: 10 });
    setOpacityInput(String(parsed));
    update('backgroundOpacity', parsed);
  };

  return (
    <SettingRow
      label="Background"
      tooltip={fullScreenModeChecked
        ? backgroundDisabledTooltip
        : 'Set background band with custom color and opacity behind lyrics'}
      darkMode={darkMode}
      disabled={fullScreenModeChecked}
      disclosure={{
        expanded: backgroundAdvancedExpanded && !fullScreenModeChecked,
        onToggle: () => setBackgroundAdvancedExpanded(!backgroundAdvancedExpanded),
        disabled: fullScreenModeChecked,
      }}
    >
      <PaintPicker
        value={settings.backgroundPaint}
        fallbackColor={settings.backgroundColor ?? '#000000'}
        onChange={(val) => {
          applySettings({
            backgroundPaint: val,
            ...(val?.type === 'solid' ? { backgroundColor: val.color } : {}),
          });
        }}
        disabled={fullScreenModeChecked}
        darkMode={darkMode}
        aria-label="Background band fill"
        className={outputSwatchClass(darkMode)}
      />
      <Tooltip content="Background opacity (0-10)" side="top" disabled={fullScreenModeChecked}>
        <Input
          type="number"
          value={opacityInput}
          onChange={(e) => handleOpacityChange(e.target.value)}
          onBlur={handleOpacityBlur}
          min="0"
          max="10"
          step="0.1"
          inputMode="decimal"
          disabled={fullScreenModeChecked}
          aria-label="Background opacity"
          className={cn('w-20', outputFieldClass(darkMode))}
          title={fullScreenModeChecked ? backgroundDisabledTooltip : undefined}
        />
      </Tooltip>
    </SettingRow>
  );
};

const MarginsSection = ({ darkMode, settings, update }) => (
  <SettingRow
    label="X & Y margins"
    tooltip="Adjust horizontal and vertical positioning offset"
    darkMode={darkMode}
  >
    <Input
      type="number"
      value={settings.xMargin}
      onChange={(e) => update(
        'xMargin',
        sanitizeNumberInput(e.target.value, settings.xMargin ?? 0)
      )}
      aria-label="Horizontal margin"
      className={cn('w-20', outputFieldClass(darkMode))}
    />
    <Input
      type="number"
      value={settings.yMargin}
      onChange={(e) => update(
        'yMargin',
        sanitizeNumberInput(e.target.value, settings.yMargin ?? 0)
      )}
      aria-label="Vertical margin"
      className={cn('w-20', outputFieldClass(darkMode))}
    />
  </SettingRow>
);

const DOCK_TEMPLATE_OMIT_KEYS = new Set([
  'fullScreenBackgroundMedia',
  'fullScreenBackgroundMediaName',
  'fullScreenElementMedia',
  'fullScreenElementMediaName',
]);

const sanitizeDockTemplateSettings = (rawSettings) => {
  const source = rawSettings?.settings && typeof rawSettings.settings === 'object'
    ? rawSettings.settings
    : rawSettings;

  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return null;
  }

  return Object.fromEntries(
    Object.entries(source).filter(([key]) => (
      !key.startsWith('fullScreen') && !DOCK_TEMPLATE_OMIT_KEYS.has(key)
    ))
  );
};

const noop = () => {};

const OutputSettingsPanel = ({
  outputKey,
  onDeleteOutput,
  compact = false,
  settings: controlledSettings,
  onSettingsChange,
  localMode = false,
  hideFullScreenSettings = false,
  hideBackgroundSettings = false,
  title,
}) => {
  const { darkMode: storedDarkMode } = useDarkModeState();
  const darkMode = compact ? true : storedDarkMode;
  const [templatePopoverOpen, setTemplatePopoverOpen] = React.useState(false);
  const [templateTab, setTemplateTab] = React.useState('presets');
  const [userTemplates, setUserTemplates] = React.useState([]);
  const [userTemplatesLoading, setUserTemplatesLoading] = React.useState(false);
  const globalSetOutputEnabled = useSetOutputEnabledAction();
  const controlSocket = useOptionalControlSocket();
  const emitStyleUpdate = controlSocket?.emitStyleUpdate || noop;
  const emitIndividualOutputToggle = controlSocket?.emitIndividualOutputToggle || noop;
  const { showToast } = useToast();
  const { showModal } = useModal();

  const { output1Enabled, output2Enabled, stageEnabled, setOutput1Enabled, setOutput2Enabled, setStageEnabled } = useIndividualOutputState();

  const stageSettingsHook = useStageSettings();
  const genericOutputHook = useOutputSettingsSelector(outputKey);

  const storeBackedSettingsHook =
    outputKey === 'stage'
      ? stageSettingsHook
      : genericOutputHook;

  const settings = controlledSettings || storeBackedSettingsHook.settings;
  const updateSettings = onSettingsChange || storeBackedSettingsHook.updateSettings;

  const outputEnabledFromStore = useOutputEnabled(outputKey);

  const isOutputEnabled = outputKey === 'stage' ? stageEnabled : (outputEnabledFromStore ?? true);

  const setOutputEnabled = outputKey === 'output1' ? setOutput1Enabled
    : outputKey === 'output2' ? setOutput2Enabled
      : outputKey === 'stage' ? setStageEnabled
        : (enabled) => globalSetOutputEnabled(outputKey, enabled);

  const { handleToggleOutput } = useOutputToggle({
    outputKey,
    isOutputEnabled,
    setOutputEnabled,
    emitIndividualOutputToggle,
    showToast
  });

  const getPresetSettings = React.useCallback((template) => (
    template?.getSettings ? template.getSettings(outputKey) : template?.settings
  ), [outputKey]);

  const loadUserTemplates = React.useCallback(async () => {
    if (!compact || outputKey === 'stage') return;

    setUserTemplatesLoading(true);
    try {
      if (window.electronAPI?.templates?.load) {
        const result = await window.electronAPI.templates.load('output');
        if (result?.success) {
          setUserTemplates(result.templates || []);
          return;
        }
      }

      const response = await fetch(resolveBackendUrl('/api/templates/output'), {
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = await response.json();
      setUserTemplates(result?.templates || []);
    } catch (error) {
      console.warn('Failed to load output templates:', error);
      setUserTemplates([]);
    } finally {
      setUserTemplatesLoading(false);
    }
  }, [compact, outputKey]);

  React.useEffect(() => {
    if (!templatePopoverOpen) return;
    loadUserTemplates();
  }, [loadUserTemplates, templatePopoverOpen]);

  if (outputKey === 'stage') {
    const applyStageSettings = React.useCallback((partial) => {
      const newSettings = { ...settings, ...partial };
      updateSettings(partial);
      emitStyleUpdate('stage', newSettings);
    }, [settings, updateSettings, emitStyleUpdate]);

    const updateStage = React.useCallback((key, value) => {
      applyStageSettings({ [key]: value });
    }, [applyStageSettings]);

    if (compact) {
      const compactInputClass = 'h-8 rounded-lg border-white/10 bg-white/4 text-xs text-gray-100 shadow-none md:text-xs';
      const CompactField = CompactSettingField;

      return (
        <div className="space-y-4" onKeyDown={blurInputOnEnter}>
          <CompactOutputHeader label="Stage" enabled={isOutputEnabled} onToggle={handleToggleOutput} />

          <div className="grid grid-cols-2 gap-2">
            <CompactField label="Auto-fit to screen">
              <CompactToggleButton className="w-full" active={Boolean(settings.autoFit)} onClick={() => updateStage('autoFit', !settings.autoFit)}>
                {settings.autoFit ? 'On' : 'Off'}
              </CompactToggleButton>
            </CompactField>
            <CompactField label={settings.autoFit ? 'Live size (relative)' : 'Live size'}>
              <Input
                type="number"
                min="24"
                max="200"
                aria-label="Live line size"
                value={settings.liveFontSize ?? 120}
                onChange={(e) => updateStage('liveFontSize', sanitizeIntegerInput(e.target.value, settings.liveFontSize ?? 120, { min: 24, max: 200, clampMin: false }))}
                className={compactInputClass}
              />
            </CompactField>
            <CompactField label="Live colour">
              <ColorPicker
                value={settings.liveColor}
                onChange={(val) => updateStage('liveColor', val)}
                darkMode={darkMode}
                presentation="sheet"
                className={compactInputClass}
              />
            </CompactField>
            <CompactField label="Next colour">
              <ColorPicker
                value={settings.nextColor}
                onChange={(val) => updateStage('nextColor', val)}
                darkMode={darkMode}
                presentation="sheet"
                className={compactInputClass}
              />
            </CompactField>
          </div>

          <p className="text-xs leading-5 text-gray-500">
            Full stage template controls are available in the desktop settings panel.
          </p>
        </div>
      );
    }

    return (
      <StageSettingsPanel
        settings={settings}
        applySettings={applyStageSettings}
        update={updateStage}
        darkMode={darkMode}
        showModal={showModal}
        isOutputEnabled={isOutputEnabled}
        handleToggleOutput={handleToggleOutput}
      />
    );
  }

  const applySettings = React.useCallback((partial) => {
    const newSettings = { ...settings, ...partial };
    updateSettings(partial);
    if (!localMode) {
      emitStyleUpdate(outputKey, newSettings);
    }
  }, [settings, updateSettings, emitStyleUpdate, outputKey, localMode]);

  const update = React.useCallback((key, value) => {
    applySettings({ [key]: value });
  }, [applySettings]);

  const {
    openMediaLibrary,
    hasBackgroundMedia,
    uploadedMediaName,
    validateExistingMedia
  } = useFullscreenBackground({
    outputKey,
    settings,
    applySettings,
    showModal,
    showToast
  });

  React.useEffect(() => {
    if (settings.fullScreenMode) {
      validateExistingMedia();
    }
  }, [settings.fullScreenMode, settings.fullScreenBackgroundMedia?.url, validateExistingMedia]);

  const {
    fontSizeAdvancedExpanded,
    setFontSizeAdvancedExpanded,
    fontColorAdvancedExpanded,
    setFontColorAdvancedExpanded,
    dropShadowAdvancedExpanded,
    setDropShadowAdvancedExpanded,
    backgroundAdvancedExpanded,
    setBackgroundAdvancedExpanded,
    transitionAdvancedExpanded,
    setTransitionAdvancedExpanded,
    fullScreenAdvancedExpanded,
    setFullScreenAdvancedExpanded
  } = useAdvancedSectionPersistence(outputKey, {
    autoOpenTriggers: {
      fontSizeAdvancedExpanded: settings.maxLinesEnabled,
      fullScreenAdvancedExpanded: settings.fullScreenMode,
    }
  });

  const {
    fullScreenModeChecked,
    lyricsPositionValue,
    fullScreenBackgroundTypeValue,
    fullScreenBackgroundColorValue,
    fullScreenBackgroundPaintValue,
    backgroundDisabledTooltip,
    handleLyricsPositionChange,
    handleFullScreenToggle,
    handleFullScreenBackgroundTypeChange,
    handleFullScreenPaintChange
  } = useFullscreenModeState({ settings, applySettings });

  const {
    translationFontSizeMode,
    translationFontSize,
    currentFontSize,
    translationLineColor,
    dropShadowOffsetX,
    dropShadowOffsetY,
    dropShadowBlur,
    backgroundBandVerticalPadding,
    backgroundBandHeightMode,
    backgroundBandLockedToMaxLines,
    maxLinesValue,
    maxLinesEnabled,
    backgroundBandCustomLines,
    handleBackgroundHeightModeChange,
    handleCustomLinesChange,
    handleTranslationFontSizeModeChange,
    handleTranslationFontSizeChange
  } = useTypographyAndBands({ settings, applySettings });

  const {
    fullScreenElementMediaName,
    handleFullScreenElementToggle,
    hasFullScreenElementMedia,
    openFullScreenElementMediaLibrary,
  } = useFullscreenElementMedia({
    applySettings,
    outputKey,
    settings,
    showModal,
    showToast,
  });

  React.useEffect(() => {
    if (!fullScreenModeChecked && !fullScreenAdvancedExpanded) {
      setFullScreenAdvancedExpanded(true);
    }
  }, [fullScreenAdvancedExpanded, fullScreenModeChecked, setFullScreenAdvancedExpanded]);

  const handleFullScreenHeaderToggle = React.useCallback((checked) => {
    handleFullScreenToggle(checked);
  }, [handleFullScreenToggle]);

  const openVisualizerSettings = React.useCallback(() => {
    showModal({
      title: 'MilkDrop Visualizer',
      headerDescription: 'Choose a specific preset or a seeded random preset for this output.',
      variant: 'info',
      size: 'lg',
      modalKey: `fullscreen-visualizer-${outputKey}`,
      body: (
        <ButterchurnVisualizerSettings
          value={settings.fullScreenVisualizer}
          onChange={(fullScreenVisualizer) => applySettings({
            fullScreenVisualizer,
            fullScreenVisualizerInitialized: true,
          })}
          darkMode={darkMode}
          layout="two-column"
        />
      ),
      actions: [
        {
          label: 'Done',
          value: 'done',
          variant: 'default',
        },
      ],
    });
  }, [applySettings, darkMode, outputKey, settings.fullScreenVisualizer, showModal]);

  const applyDockTemplateSettings = React.useCallback((templateSettings, sourceLabel = 'Template') => {
    const sanitized = sanitizeDockTemplateSettings(templateSettings);
    if (!sanitized || Object.keys(sanitized).length === 0) {
      showToast({
        type: 'error',
        message: 'Template could not be applied',
        description: 'This file does not contain output settings LyricDisplay Dock can use.'
      });
      return;
    }

    applySettings(sanitized);
    showToast({
      type: 'success',
      message: `${sourceLabel} applied`,
      description: 'Output settings were updated.'
    });
  }, [applySettings, showToast]);

  const handlePresetTemplateApply = React.useCallback((template) => {
    if (!template) return;
    applyDockTemplateSettings(getPresetSettings(template), template.title || 'Template');
    setTemplatePopoverOpen(false);
  }, [applyDockTemplateSettings, getPresetSettings]);

  const handleUserTemplateApply = React.useCallback((template) => {
    if (!template) return;
    applyDockTemplateSettings(template.settings, template.name || template.title || 'Template');
    setTemplatePopoverOpen(false);
  }, [applyDockTemplateSettings]);

  if (compact) {
    const compactInputClass = 'h-8 rounded-lg border-white/10 bg-white/4 text-xs text-gray-100 shadow-none md:text-xs';
    const compactSelectClass = 'h-8 rounded-lg border-white/10 bg-white/4 text-xs leading-4 text-gray-100 shadow-none';
    const CompactField = CompactSettingField;
    const CompactSection = CompactSettingSection;
    const CompactGrid = CompactSettingsGrid;
    const ToggleButton = CompactToggleButton;
    const compactContentClass = outputMenuClass(true);
    const compactItemClass = 'py-1.5 text-xs leading-4';
    const compactSelectContentProps = {
      className: compactContentClass
    };
    const formatTemplateDate = (timestamp) => {
      if (!timestamp) return '';
      try {
        return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      } catch {
        return '';
      }
    };
    const TemplateCard = ({ template, saved = false }) => {
      const settingsPreview = saved ? template.settings : getPresetSettings(template);
      const title = saved ? template.name : template.title;
      const meta = saved
        ? formatTemplateDate(template.createdAt)
        : template.description;
      const Icon = saved ? User : null;

      return (
        <button
          type="button"
          onClick={() => (saved ? handleUserTemplateApply(template) : handlePresetTemplateApply(template))}
          className="w-full rounded-xl border border-white/8 bg-white/2 px-3 py-2.5 text-left transition-colors hover:border-white/15 hover:bg-white/5"
        >
          <div className="flex min-w-0 items-start gap-2">
            {Icon && <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-400" />}
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold text-gray-100">{title || 'Template'}</div>
              {meta && (
                <div className="mt-0.5 truncate text-xs text-gray-400">{saved ? `Saved ${meta}` : meta}</div>
              )}
              <div className="mt-1.5 flex flex-wrap gap-1">
                {settingsPreview?.fontStyle && (
                  <span className="rounded bg-white/6 px-1.5 py-0.5 text-[11px] text-gray-300">{settingsPreview.fontStyle}</span>
                )}
                {settingsPreview?.fontSize && (
                  <span className="rounded bg-white/6 px-1.5 py-0.5 text-[11px] text-gray-300">{settingsPreview.fontSize}px</span>
                )}
                {settingsPreview?.lyricsPosition && (
                  <span className="rounded bg-white/6 px-1.5 py-0.5 text-[11px] text-gray-300">{settingsPreview.lyricsPosition}</span>
                )}
                {settingsPreview?.maxLinesEnabled && (
                  <span className="rounded bg-white/6 px-1.5 py-0.5 text-[11px] text-gray-300">{settingsPreview.maxLines} lines</span>
                )}
              </div>
            </div>
          </div>
        </button>
      );
    };
    const templateSheet = templatePopoverOpen && typeof document !== 'undefined' ? createPortal(
      <div
        className="fixed inset-0 z-2350 bg-black/45 p-2"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) setTemplatePopoverOpen(false);
        }}
      >
        <div className="flex h-full flex-col overflow-hidden rounded-lg border border-white/10 bg-[#1c1c1f] text-gray-100 shadow-xl">
          <div className="flex items-center justify-between border-b border-white/8 px-4 py-3">
            <div className="min-w-0">
              <div className="text-sm font-semibold">Output templates</div>
              <div className="text-xs text-gray-400">Apply saved or preset output settings.</div>
            </div>
            <button
              type="button"
              onClick={() => setTemplatePopoverOpen(false)}
              className="ml-3 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-400 hover:bg-white/7 hover:text-gray-100"
              aria-label="Close templates"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="border-b border-white/8 p-3">
            <div
              className="grid h-9 grid-cols-2 gap-1 rounded-lg bg-[#2e2e33] p-1"
              role="tablist"
              aria-label="Template sources"
            >
              <button
                type="button"
                role="tab"
                aria-selected={templateTab === 'presets'}
                onClick={() => setTemplateTab('presets')}
                className={`flex items-center justify-center gap-1.5 rounded-md px-2 text-xs font-semibold transition-colors ${templateTab === 'presets' ? 'bg-white text-gray-900 shadow' : 'text-gray-400 hover:text-gray-200'}`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Presets
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={templateTab === 'saved'}
                onClick={() => setTemplateTab('saved')}
                className={`flex items-center justify-center gap-1.5 rounded-md px-2 text-xs font-semibold transition-colors ${templateTab === 'saved' ? 'bg-white text-gray-900 shadow' : 'text-gray-400 hover:text-gray-200'}`}
              >
                <User className="h-3.5 w-3.5" />
                My Templates
                {userTemplates.length > 0 && (
                  <span className="rounded bg-black/10 px-1.5 text-[11px] tabular-nums">{userTemplates.length}</span>
                )}
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3">
            {templateTab === 'presets' ? (
              <div className="space-y-1.5">
                {outputTemplates.map((template) => (
                  <TemplateCard key={template.id} template={template} />
                ))}
              </div>
            ) : userTemplatesLoading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-gray-400">
                <Clock className="h-3.5 w-3.5 animate-pulse" />
                Loading templates...
              </div>
            ) : userTemplates.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/10 px-3 py-10 text-center text-[13px] text-gray-400">
                Saved output templates will appear here.
              </div>
            ) : (
              <div className="space-y-1.5">
                {userTemplates.map((template) => (
                  <TemplateCard key={template.id} template={template} saved />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>,
      document.body
    ) : null;

    return (
      <div className="output-settings-panel output-settings-panel--compact space-y-6" data-theme={darkMode ? 'dark' : 'light'} onKeyDown={blurInputOnEnter}>
        <CompactOutputHeader label={formatOutputLabel(outputKey)} enabled={isOutputEnabled} onToggle={handleToggleOutput} />

        <CompactSection title="Templates">
          <button
            type="button"
            onClick={() => setTemplatePopoverOpen(true)}
            className="flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/4 px-3 text-[13px] font-medium text-gray-100 transition-colors hover:bg-white/8"
          >
            <LayoutGrid className="h-3.5 w-3.5 text-gray-400" />
            Load template
          </button>
          {templateSheet}
        </CompactSection>

        <CompactSection title="Typography">
          <CompactGrid>
            <CompactField label="Font">
              <FontSelect
                value={settings.fontStyle}
                onChange={(val) => update('fontStyle', val)}
                darkMode={darkMode}
                triggerClassName={compactSelectClass}
                containerClassName="relative w-full"
              />
            </CompactField>
            <CompactField label="Position">
              <Select value={lyricsPositionValue} onValueChange={handleLyricsPositionChange}>
                <SelectTrigger className={compactSelectClass}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent {...compactSelectContentProps}>
                  <SelectItem value="upper" className={compactItemClass}>Upper</SelectItem>
                  <SelectItem value="center" className={compactItemClass}>Centre</SelectItem>
                  <SelectItem value="lower" className={compactItemClass}>Lower</SelectItem>
                </SelectContent>
              </Select>
            </CompactField>
            <CompactField label="Font Size">
              <Input
                type="number"
                min="12"
                max="200"
                value={currentFontSize}
                onChange={(e) => update('fontSize', sanitizeIntegerInput(e.target.value, currentFontSize ?? 48, { min: 12, max: 300, clampMin: false }))}
                className={compactInputClass}
              />
            </CompactField>
            <CompactField label="Min Size">
              <Input
                type="number"
                min="12"
                max="100"
                disabled={!maxLinesEnabled}
                value={settings.minFontSize ?? 24}
                onChange={(e) => update('minFontSize', sanitizeIntegerInput(e.target.value, settings.minFontSize ?? 24, { min: 12, max: 100, clampMin: false }))}
                className={`${compactInputClass} ${!maxLinesEnabled ? 'opacity-50 cursor-not-allowed' : ''}`}
              />
            </CompactField>
            <CompactField label="Max Lines">
              <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
                <ToggleButton active={maxLinesEnabled} onClick={() => update('maxLinesEnabled', !maxLinesEnabled)}>
                  {maxLinesEnabled ? 'On' : 'Off'}
                </ToggleButton>
                <Input
                  type="number"
                  min="1"
                  max="10"
                  disabled={!maxLinesEnabled}
                  value={maxLinesValue}
                  onChange={(e) => update('maxLines', sanitizeIntegerInput(e.target.value, maxLinesValue ?? 3, { min: 1, max: 10 }))}
                  className={`${compactInputClass} ${!maxLinesEnabled ? 'opacity-50 cursor-not-allowed' : ''}`}
                />
              </div>
            </CompactField>
            <CompactField label="Translation">
              <div className="grid grid-cols-[minmax(0,1fr)_4rem] gap-2">
                <Select value={translationFontSizeMode} onValueChange={handleTranslationFontSizeModeChange}>
                  <SelectTrigger className={compactSelectClass}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent {...compactSelectContentProps}>
                    <SelectItem value="bound" className={compactItemClass}>Bound</SelectItem>
                    <SelectItem value="custom" className={compactItemClass}>Custom</SelectItem>
                  </SelectContent>
                </Select>
                <Input
                  type="number"
                  min="12"
                  max={currentFontSize}
                  disabled={translationFontSizeMode !== 'custom'}
                  value={translationFontSize}
                  onChange={(e) => handleTranslationFontSizeChange(e.target.value)}
                  className={`${compactInputClass} ${translationFontSizeMode !== 'custom' ? 'opacity-50 cursor-not-allowed' : ''}`}
                />
              </div>
            </CompactField>
          </CompactGrid>
        </CompactSection>

        <CompactSection title="Colour & Style">
          <CompactGrid>
            <CompactField label="Text">
              <ColorPicker
                value={settings.fontColor}
                onChange={(val) => update('fontColor', val)}
                darkMode={darkMode}
                showHex
                presentation="sheet"
                className={compactSelectClass}
              />
            </CompactField>
            <CompactField label="Translation">
              <ColorPicker
                value={translationLineColor}
                onChange={(val) => update('translationLineColor', val)}
                darkMode={darkMode}
                showHex
                presentation="sheet"
                className={compactSelectClass}
              />
            </CompactField>
            <CompactField label="Border">
              <ColorPicker
                value={settings.borderColor}
                onChange={(val) => update('borderColor', val)}
                darkMode={darkMode}
                showHex
                presentation="sheet"
                className={compactSelectClass}
              />
            </CompactField>
            <CompactField label="Border Size">
              <Input
                type="number"
                min="0"
                max="12"
                value={settings.borderSize ?? 0}
                onChange={(e) => update('borderSize', sanitizeIntegerInput(e.target.value, settings.borderSize ?? 0, { min: 0, max: 12 }))}
                className={compactInputClass}
              />
            </CompactField>
            <CompactField label="Align">
              <Select value={settings.textAlign || 'center'} onValueChange={(val) => update('textAlign', val)}>
                <SelectTrigger className={compactSelectClass}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent {...compactSelectContentProps}>
                  <SelectItem value="left" className={compactItemClass}>Left</SelectItem>
                  <SelectItem value="center" className={compactItemClass}>Centre</SelectItem>
                  <SelectItem value="right" className={compactItemClass}>Right</SelectItem>
                </SelectContent>
              </Select>
            </CompactField>
            <CompactField label="Emphasis">
              <div className="grid grid-cols-4 gap-1">
                <ToggleButton className="px-1.5 text-[11px]" active={settings.bold} onClick={() => update('bold', !settings.bold)}>B</ToggleButton>
                <ToggleButton className="px-1.5 text-[11px]" active={settings.italic} onClick={() => update('italic', !settings.italic)}>I</ToggleButton>
                <ToggleButton className="px-1.5 text-[11px]" active={settings.underline} onClick={() => update('underline', !settings.underline)}>U</ToggleButton>
                <ToggleButton className="px-1.5 text-[11px]" active={settings.allCaps} onClick={() => update('allCaps', !settings.allCaps)}>AA</ToggleButton>
              </div>
            </CompactField>
          </CompactGrid>
        </CompactSection>

        <CompactSection title="Background Band">
          <CompactGrid>
            <CompactField label="Paint">
              <PaintPicker
                value={settings.backgroundPaint}
                fallbackColor={settings.backgroundColor ?? '#000000'}
                onChange={(val) => {
                  applySettings({
                    backgroundPaint: val,
                    ...(val?.type === 'solid' ? { backgroundColor: val.color } : {}),
                  });
                }}
                darkMode={darkMode}
                showValue
                presentation="sheet"
                className={compactSelectClass}
              />
            </CompactField>
            <CompactField label="Opacity">
              <Input
                type="number"
                min="0"
                max="10"
                step="0.1"
                value={settings.backgroundOpacity ?? 0}
                onChange={(e) => update('backgroundOpacity', sanitizeNumberInput(e.target.value, settings.backgroundOpacity ?? 0, { min: 0, max: 10, clampMin: false }))}
                className={compactInputClass}
              />
            </CompactField>
            <CompactField label="Height">
              <Select value={backgroundBandHeightMode} onValueChange={handleBackgroundHeightModeChange}>
                <SelectTrigger className={compactSelectClass}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent {...compactSelectContentProps}>
                  <SelectItem value="adaptive" className={compactItemClass}>Adaptive</SelectItem>
                  <SelectItem value="custom" className={compactItemClass}>Custom</SelectItem>
                </SelectContent>
              </Select>
            </CompactField>
            <CompactField label="Padding">
              <Input
                type="number"
                min="0"
                max="100"
                value={backgroundBandVerticalPadding}
                onChange={(e) => update('backgroundBandVerticalPadding', sanitizeIntegerInput(e.target.value, settings.backgroundBandVerticalPadding ?? 20, { min: 0, max: 100 }))}
                className={compactInputClass}
              />
            </CompactField>
            {backgroundBandHeightMode === 'custom' && (
              <>
                <CompactField label="Band Lines">
                  <Input
                    type="number"
                    min="1"
                    max={maxLinesEnabled ? maxLinesValue : 10}
                    disabled={backgroundBandLockedToMaxLines && maxLinesEnabled}
                    value={backgroundBandCustomLines}
                    onChange={(e) => handleCustomLinesChange(e.target.value)}
                    className={`${compactInputClass} ${backgroundBandLockedToMaxLines && maxLinesEnabled ? 'opacity-50 cursor-not-allowed' : ''}`}
                  />
                </CompactField>
                <CompactField label="Lock Lines">
                  <ToggleButton
                    active={backgroundBandLockedToMaxLines && maxLinesEnabled}
                    disabled={!maxLinesEnabled}
                    onClick={() => applySettings({
                      backgroundBandLockedToMaxLines: !backgroundBandLockedToMaxLines,
                      backgroundBandCustomLines: !backgroundBandLockedToMaxLines ? maxLinesValue : backgroundBandCustomLines
                    })}
                  >
                    {backgroundBandLockedToMaxLines && maxLinesEnabled ? 'Locked' : 'Free'}
                  </ToggleButton>
                </CompactField>
              </>
            )}
          </CompactGrid>
        </CompactSection>

        <CompactSection title="Shadow">
          <CompactGrid>
            <CompactField label="Colour">
              <ColorPicker
                value={settings.dropShadowColor}
                onChange={(val) => update('dropShadowColor', val)}
                darkMode={darkMode}
                showHex
                presentation="sheet"
                className={compactSelectClass}
              />
            </CompactField>
            <CompactField label="Opacity">
              <Input
                type="number"
                min="0"
                max="10"
                value={settings.dropShadowOpacity ?? 0}
                onChange={(e) => update('dropShadowOpacity', sanitizeIntegerInput(e.target.value, settings.dropShadowOpacity ?? 0, { min: 0, max: 10 }))}
                className={compactInputClass}
              />
            </CompactField>
            <CompactField label="Offset X">
              <Input
                type="number"
                min="-50"
                max="50"
                value={dropShadowOffsetX}
                onChange={(e) => update('dropShadowOffsetX', sanitizeIntegerInput(e.target.value, dropShadowOffsetX ?? 0, { min: -50, max: 50 }))}
                className={compactInputClass}
              />
            </CompactField>
            <CompactField label="Offset Y">
              <Input
                type="number"
                min="-50"
                max="50"
                value={dropShadowOffsetY}
                onChange={(e) => update('dropShadowOffsetY', sanitizeIntegerInput(e.target.value, dropShadowOffsetY ?? 0, { min: -50, max: 50 }))}
                className={compactInputClass}
              />
            </CompactField>
            <CompactField label="Blur">
              <Input
                type="number"
                min="0"
                max="60"
                value={dropShadowBlur}
                onChange={(e) => update('dropShadowBlur', sanitizeIntegerInput(e.target.value, dropShadowBlur ?? 0, { min: 0, max: 60 }))}
                className={compactInputClass}
              />
            </CompactField>
          </CompactGrid>
        </CompactSection>

        <CompactSection title="Layout & Motion">
          <CompactGrid>
            <CompactField label="Line Spacing">
              <Input
                type="number"
                min="0.8"
                max="3"
                step="0.05"
                value={settings.lineSpacing ?? 1}
                onChange={(e) => update('lineSpacing', sanitizeNumberInput(e.target.value, settings.lineSpacing ?? 1, { min: 0.8, max: 3 }))}
                className={compactInputClass}
              />
            </CompactField>
            <CompactField label="Letter Space">
              <Input
                type="number"
                min="-5"
                max="20"
                step="0.5"
                value={settings.letterSpacing ?? 0}
                onChange={(e) => update('letterSpacing', sanitizeNumberInput(e.target.value, settings.letterSpacing ?? 0, { min: -5, max: 20 }))}
                className={compactInputClass}
              />
            </CompactField>
            <CompactField label="X Margin">
              <Input
                type="number"
                value={settings.xMargin ?? 0}
                onChange={(e) => update('xMargin', sanitizeNumberInput(e.target.value, settings.xMargin ?? 0))}
                className={compactInputClass}
              />
            </CompactField>
            <CompactField label="Y Margin">
              <Input
                type="number"
                value={settings.yMargin ?? 0}
                onChange={(e) => update('yMargin', sanitizeNumberInput(e.target.value, settings.yMargin ?? 0))}
                className={compactInputClass}
              />
            </CompactField>
            <CompactField label="Transition">
              <Select value={settings.transitionAnimation ?? 'none'} onValueChange={(val) => update('transitionAnimation', val)}>
                <SelectTrigger className={compactSelectClass}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent {...compactSelectContentProps}>
                  {LYRIC_TRANSITION_ANIMATION_OPTIONS.map(({ value, label }) => (
                    <SelectItem key={value} value={value} className={compactItemClass}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CompactField>
            {settings.transitionAnimation === KINETIC_TRANSITION ? (
              <CompactField label="Intensity">
                <Select
                  value={normalizeKineticSettings(settings).intensity}
                  onValueChange={(val) => update('kineticIntensity', val)}
                >
                  <SelectTrigger className={compactSelectClass}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent {...compactSelectContentProps}>
                    {KINETIC_INTENSITY_OPTIONS.map(({ value, label }) => (
                      <SelectItem key={value} value={value} className={compactItemClass}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </CompactField>
            ) : (
              <CompactField label="Speed">
                <Input
                  type="number"
                  min="100"
                  max="2000"
                  step="50"
                  disabled={(settings.transitionAnimation ?? 'none') === 'none'}
                  value={settings.transitionSpeed ?? 150}
                  onChange={(e) => update('transitionSpeed', sanitizeIntegerInput(e.target.value, settings.transitionSpeed ?? 150, { min: 100, max: 2000, clampMin: false }))}
                  className={`${compactInputClass} ${(settings.transitionAnimation ?? 'none') === 'none' ? 'opacity-50 cursor-not-allowed' : ''}`}
                />
              </CompactField>
            )}
          </CompactGrid>
        </CompactSection>

        <p className="text-xs leading-5 text-gray-500">
          Fullscreen media and background controls are available in the desktop app.
        </p>
      </div>
    );
  }

  return (
    <div className="output-settings-panel" data-theme={darkMode ? 'dark' : 'light'} onKeyDown={blurInputOnEnter}>
      <PanelHeaderActions
        applySettings={applySettings}
        darkMode={darkMode}
        hideLiveActions={localMode}
        handleToggleOutput={handleToggleOutput}
        handleFullScreenToggle={handleFullScreenHeaderToggle}
        fullScreenModeChecked={fullScreenModeChecked}
        isOutputEnabled={isOutputEnabled}
        onDeleteOutput={onDeleteOutput}
        outputKey={outputKey}
        title={title}
        settings={settings}
        showModal={showModal}
        showToast={showToast}
      />
      {!hideFullScreenSettings && (
        <AdvancedCollapse expanded={fullScreenModeChecked} openMarginTop={0}>
          <div className="pb-3">
            <FullscreenSettingsSection
              darkMode={darkMode}
              fullScreenAdvancedExpanded={fullScreenAdvancedExpanded}
              setFullScreenAdvancedExpanded={setFullScreenAdvancedExpanded}
              fullScreenBackgroundTypeValue={fullScreenBackgroundTypeValue}
              handleFullScreenBackgroundTypeChange={handleFullScreenBackgroundTypeChange}
              fullScreenBackgroundColorValue={fullScreenBackgroundColorValue}
              fullScreenBackgroundPaintValue={fullScreenBackgroundPaintValue}
              handleFullScreenPaintChange={handleFullScreenPaintChange}
              openMediaLibrary={openMediaLibrary}
              hasBackgroundMedia={hasBackgroundMedia}
              uploadedMediaName={uploadedMediaName}
              settings={settings}
              update={update}
              openFullScreenElementMediaLibrary={openFullScreenElementMediaLibrary}
              hasFullScreenElementMedia={hasFullScreenElementMedia}
              fullScreenElementMediaName={fullScreenElementMediaName}
              handleFullScreenElementToggle={handleFullScreenElementToggle}
              openVisualizerSettings={openVisualizerSettings}
            />
          </div>
        </AdvancedCollapse>
      )}
      <OutputSettingsGroup darkMode={darkMode}>
        <LyricsPositionSection
          darkMode={darkMode}
          lyricsPositionValue={lyricsPositionValue}
          handleLyricsPositionChange={handleLyricsPositionChange}
        />
        <FontStyleSection
          darkMode={darkMode}
          fontStyle={settings.fontStyle}
          onChange={(val) => update('fontStyle', val)}
        />
        <FontSizeSettingsSection
          currentFontSize={currentFontSize}
          darkMode={darkMode}
          fontSizeAdvancedExpanded={fontSizeAdvancedExpanded}
          handleTranslationFontSizeChange={handleTranslationFontSizeChange}
          handleTranslationFontSizeModeChange={handleTranslationFontSizeModeChange}
          maxLinesEnabled={maxLinesEnabled}
          setFontSizeAdvancedExpanded={setFontSizeAdvancedExpanded}
          settings={settings}
          translationFontSize={translationFontSize}
          translationFontSizeMode={translationFontSizeMode}
          update={update}
        />
        <FontColorSection
          darkMode={darkMode}
          fontColor={settings.fontColor}
          onChange={(val) => update('fontColor', val)}
          translationLineColor={translationLineColor}
          onTranslationColorChange={(val) => update('translationLineColor', val)}
          fontColorAdvancedExpanded={fontColorAdvancedExpanded}
          setFontColorAdvancedExpanded={setFontColorAdvancedExpanded}
        />
        <EmphasisRow
          darkMode={darkMode}
          boldValue={settings.bold}
          italicValue={settings.italic}
          underlineValue={settings.underline}
          allCapsValue={settings.allCaps}
          onBoldChange={(val) => update('bold', val)}
          onItalicChange={(val) => update('italic', val)}
          onUnderlineChange={(val) => update('underline', val)}
          onAllCapsChange={(val) => update('allCaps', val)}
        />
        <AlignmentRow
          darkMode={darkMode}
          value={settings.textAlign}
          onChange={(val) => update('textAlign', val)}
          tooltip="Text alignment for lyrics display"
        />
        <TypographySpacingSection
          darkMode={darkMode}
          settings={settings}
          update={update}
        />
        <TextBorderSetting
          darkMode={darkMode}
          settings={settings}
          update={update}
        />
        <DropShadowSettingsSection
          darkMode={darkMode}
          dropShadowAdvancedExpanded={dropShadowAdvancedExpanded}
          dropShadowBlur={dropShadowBlur}
          dropShadowOffsetX={dropShadowOffsetX}
          dropShadowOffsetY={dropShadowOffsetY}
          setDropShadowAdvancedExpanded={setDropShadowAdvancedExpanded}
          settings={settings}
          update={update}
        />
        {!hideBackgroundSettings && (
          <DisclosureSetting
            expanded={backgroundAdvancedExpanded && !fullScreenModeChecked}
            darkMode={darkMode}
            row={(
              <BackgroundSection
                applySettings={applySettings}
                darkMode={darkMode}
                settings={settings}
                update={update}
                backgroundAdvancedExpanded={backgroundAdvancedExpanded}
                setBackgroundAdvancedExpanded={setBackgroundAdvancedExpanded}
                fullScreenModeChecked={fullScreenModeChecked}
                backgroundDisabledTooltip={backgroundDisabledTooltip}
              />
            )}
          >
            <BackgroundBandSettingsSection
              applySettings={applySettings}
              backgroundBandCustomLines={backgroundBandCustomLines}
              backgroundBandHeightMode={backgroundBandHeightMode}
              backgroundBandLockedToMaxLines={backgroundBandLockedToMaxLines}
              backgroundBandVerticalPadding={backgroundBandVerticalPadding}
              darkMode={darkMode}
              handleBackgroundHeightModeChange={handleBackgroundHeightModeChange}
              handleCustomLinesChange={handleCustomLinesChange}
              maxLinesEnabled={maxLinesEnabled}
              maxLinesValue={maxLinesValue}
              settings={settings}
              update={update}
            />
          </DisclosureSetting>
        )}
        <MarginsSection
          darkMode={darkMode}
          settings={settings}
          update={update}
        />
        <TransitionSettingsSection
          darkMode={darkMode}
          setTransitionAdvancedExpanded={setTransitionAdvancedExpanded}
          settings={settings}
          transitionAdvancedExpanded={transitionAdvancedExpanded}
          update={update}
        />
        <SongCreditsSettingsSection
          darkMode={darkMode}
          settings={settings}
          update={update}
        />
      </OutputSettingsGroup>
    </div>
  );
};

export default OutputSettingsPanel;
