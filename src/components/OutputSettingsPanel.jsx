import React from 'react';
import { createPortal } from 'react-dom';
import { useDarkModeState, useOutputSettings as useOutputSettingsSelector, useStageSettings, useIndividualOutputState, useOutputEnabled, useSetOutputEnabledAction } from '../hooks/useStoreSelectors';
import { useOptionalControlSocket } from '../context/ControlSocketProvider';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Tooltip } from '@/components/ui/tooltip';
import { ColorPicker, PickerPresentationContext } from "@/components/ui/color-picker";
import { Switch } from "@/components/ui/switch";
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
  outputButtonClass,
  outputFieldClass,
  outputMenuClass,
  outputSwatchClass,
  outputTextClass,
} from './OutputSettingsShared';
import SongCreditsSettingsSection from './OutputSettingsPanel/SongCreditsSettingsSection';
import { sanitizeIntegerInput, sanitizeNumberInput } from '../utils/numberInput';
import { outputTemplates } from '../utils/outputTemplates';
import { cn } from '@/lib/utils';
import { resolveBackendUrl } from '../utils/network';
import { getFormattingLocale } from '../lib/i18n';

// The dock shows the same rows as the desktop panel, always dark, with its pickers opening as sheets.
const DockSettingsCard = ({ children, note }) => (
  <PickerPresentationContext.Provider value="sheet">
    <div
      className="output-settings-panel output-settings-panel--compact"
      data-theme="dark"
      onKeyDown={blurInputOnEnter}
    >
      <OutputSettingsGroup darkMode>{children}</OutputSettingsGroup>
      <p className="px-1 pt-3 text-xs leading-5 text-gray-500">{note}</p>
    </div>
  </PickerPresentationContext.Provider>
);

const DockOutputRow = ({ enabled, onToggle }) => (
  <SettingRow label="Show this output" darkMode>
    <Switch checked={enabled} onCheckedChange={onToggle} size="small" variant="control" aria-label="Show this output" />
  </SettingRow>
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
      return (
        <DockSettingsCard note="Stage layout, timer and message controls are in the desktop app.">
          <DockOutputRow enabled={isOutputEnabled} onToggle={handleToggleOutput} />
          <SettingRow label="Fit text to screen" darkMode>
            <Switch
              checked={Boolean(settings.autoFit)}
              onCheckedChange={(checked) => updateStage('autoFit', checked)}
              size="small" variant="control"
              aria-label="Fit text to screen"
            />
          </SettingRow>
          <SettingRow label={settings.autoFit ? 'Live size (relative)' : 'Live size'} darkMode>
            <Input
              type="number"
              min="24"
              max="200"
              aria-label="Live line size"
              value={settings.liveFontSize ?? 120}
              onChange={(e) => updateStage('liveFontSize', sanitizeIntegerInput(e.target.value, settings.liveFontSize ?? 120, { min: 24, max: 200, clampMin: false }))}
              className={cn('w-20', outputFieldClass(true))}
            />
          </SettingRow>
          <SettingRow label="Live colour" darkMode>
            <ColorPicker
              value={settings.liveColor}
              onChange={(val) => updateStage('liveColor', val)}
              darkMode
              aria-label="Live colour"
              className={outputSwatchClass(true)}
            />
          </SettingRow>
          <SettingRow label="Next colour" darkMode>
            <ColorPicker
              value={settings.nextColor}
              onChange={(val) => updateStage('nextColor', val)}
              darkMode
              aria-label="Next colour"
              className={outputSwatchClass(true)}
            />
          </SettingRow>
        </DockSettingsCard>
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

  const settingRows = (
    <>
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
    </>
  );

  if (compact) {
    const formatTemplateDate = (timestamp) => {
      if (!timestamp) return '';
      try {
        return new Date(timestamp).toLocaleDateString(getFormattingLocale(), { month: 'short', day: 'numeric' });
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
        className="fixed inset-0 z-2350 bg-gray-900"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) setTemplatePopoverOpen(false);
        }}
      >
        <div className="flex h-full flex-col overflow-hidden text-gray-100">
          <div className="flex items-center justify-between border-b border-white/8 px-3 py-2.5">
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
      <DockSettingsCard note="Full screen backgrounds, NDI and saving templates are in the desktop app.">
        <DockOutputRow enabled={isOutputEnabled} onToggle={handleToggleOutput} />
        <SettingRow label="Template" darkMode>
          <button
            type="button"
            onClick={() => setTemplatePopoverOpen(true)}
            className={cn('inline-flex items-center gap-1.5 border', outputButtonClass(true))}
          >
            <LayoutGrid className="h-3.5 w-3.5 text-gray-400" aria-hidden />
            Choose
          </button>
          {templateSheet}
        </SettingRow>
        {settingRows}
      </DockSettingsCard>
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
        {settingRows}
      </OutputSettingsGroup>
    </div>
  );
};

export default OutputSettingsPanel;
