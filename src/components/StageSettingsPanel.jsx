import React from 'react';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tooltip } from '@/components/ui/tooltip';
import { ColorPicker } from "@/components/ui/color-picker";
import { PaintPicker } from "@/components/ui/paint-picker";
import useStageDisplayControls from '../hooks/OutputSettingsPanel/useStageDisplayControls';
import { CircleHelp, Palette, Power, Save } from 'lucide-react';
import { cn } from '@/lib/utils';
import FontSelect from './FontSelect';
import {
  AlignmentRow,
  DisclosureSetting,
  EmphasisRow,
  FontSettingsRow,
  OutputSettingsGroup,
  PanelHeader,
  PanelToolbarButton,
  PanelToolbarDivider,
  SettingRow,
  SpacingSliderRow,
  blurInputOnEnter,
  outputButtonClass,
  outputFieldClass,
  outputMenuClass,
  outputSwatchClass,
  outputTextClass,
} from './OutputSettingsShared';
import useToast from '../hooks/useToast';
import { sanitizeIntegerInput } from '../utils/numberInput';
import { MAX_STAGE_MESSAGES, MAX_STAGE_MESSAGE_LENGTH } from '../../shared/stageMessages.js';

const formatTimerValue = (remainingMs) => {
  const safeRemaining = Math.max(0, Number(remainingMs) || 0);
  const totalSeconds = Math.ceil(safeRemaining / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
};

const StageTimerValue = React.memo(({ timerRunning, timerPaused, timerEndTime, pausedRemainingMs, timeRemaining }) => {
  const [now, setNow] = React.useState(Date.now());

  React.useEffect(() => {
    if (!timerRunning || timerPaused || !timerEndTime) return;
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [timerEndTime, timerPaused, timerRunning]);

  if (timerRunning && timerPaused && Number.isFinite(pausedRemainingMs)) {
    return formatTimerValue(pausedRemainingMs);
  }

  if (timerRunning && timerEndTime) {
    return formatTimerValue(timerEndTime - now);
  }

  return timeRemaining || '0:00';
});

StageTimerValue.displayName = 'StageTimerValue';

const StageSettingsPanel = ({ settings, applySettings, update, darkMode, showModal, isOutputEnabled, handleToggleOutput }) => {
  const { showToast } = useToast();
  const {
    state,
    setters,
    handlers
  } = useStageDisplayControls({ settings, applySettings, update, showModal });

  const {
    customMessages,
    newMessage,
    timerDuration,
    timerRunning,
    timerPaused,
    timerEndTime,
    timeRemaining,
    pausedRemainingMs,
    customUpcomingSongName,
    upcomingSongAdvancedExpanded,
    hasUnsavedUpcomingSongName,
    timerAdvancedExpanded,
    customMessagesAdvancedExpanded
  } = state;

  const {
    setNewMessage,
    setCustomUpcomingSongName,
    setUpcomingSongAdvancedExpanded,
    setTimerAdvancedExpanded,
    setCustomMessagesAdvancedExpanded
  } = setters;

  const {
    handleCustomUpcomingSongNameChange,
    handleConfirmUpcomingSongName,
    handleFullScreenToggle,
    handleAddMessage,
    handleRemoveMessage,
    handleUpdateMessage,
    handleClearMessages,
    handleStartTimer,
    handlePauseTimer,
    handleResumeTimer,
    handleStopTimer,
    handleTimerDurationChange
  } = handlers;

  const [editingMessageId, setEditingMessageId] = React.useState(null);
  const [editingMessageText, setEditingMessageText] = React.useState('');
  const [backgroundAdvancedExpanded, setBackgroundAdvancedExpanded] = React.useState(false);

  React.useEffect(() => {
    if (settings.clearEmptyLyricsScreen) {
      setBackgroundAdvancedExpanded(true);
    }
  }, [settings.clearEmptyLyricsScreen]);

  React.useEffect(() => {
    if (!editingMessageId) return;
    const stillExists = customMessages.some((msg) => msg.id === editingMessageId);
    if (!stillExists) {
      setEditingMessageId(null);
      setEditingMessageText('');
    }
  }, [customMessages, editingMessageId]);

  const beginEditMessage = (message) => {
    setEditingMessageId(message.id);
    setEditingMessageText(message.text || '');
  };

  const cancelEditMessage = () => {
    setEditingMessageId(null);
    setEditingMessageText('');
  };

  const saveEditMessage = () => {
    if (!editingMessageId) return;
    const didSave = handleUpdateMessage(editingMessageId, editingMessageText);
    if (didSave) {
      setEditingMessageId(null);
      setEditingMessageText('');
    }
  };

  const fieldClass = outputFieldClass(darkMode);
  const menuClass = outputMenuClass(darkMode);
  const smallButtonClass = cn(outputButtonClass(darkMode), 'h-8 px-2.5 text-[13px]');
  const ghostButtonClass = cn(
    'h-8 rounded-lg px-2.5 text-[13px] font-medium shadow-none',
    darkMode ? 'text-gray-300 hover:bg-white/7 hover:text-white' : 'text-gray-600 hover:bg-black/4 hover:text-gray-900'
  );
  const dangerGhostButtonClass = cn(
    'h-8 rounded-lg px-2.5 text-[13px] font-medium shadow-none',
    darkMode ? 'text-red-300 hover:bg-red-500/15 hover:text-red-200' : 'text-red-600 hover:bg-red-50 hover:text-red-700'
  );

  const SettingsToggleRow = ({ label, checked, onChange, disabled, ariaLabel, tooltip }) => (
    <SettingRow sub label={label} tooltip={tooltip} darkMode={darkMode} disabled={disabled}>
      <Switch
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        aria-label={ariaLabel}
        size="small"
        variant="control"
      />
    </SettingRow>
  );

  const lineSections = [
    {
      title: 'Live line',
      sizeKey: 'liveFontSize',
      colorKey: 'liveColor',
      boldKey: 'liveBold',
      italicKey: 'liveItalic',
      underlineKey: 'liveUnderline',
      allCapsKey: 'liveAllCaps',
      alignKey: 'liveAlign',
      letterSpacingKey: 'liveLetterSpacing',
      lineSpacingKey: 'liveLineSpacing',
      tooltip: 'Font size and color for current lyric line',
      alignTooltip: 'Text alignment for current line',
      extra: () => (
        <SettingRow label="Translation colour" tooltip="Color for translation lines in grouped lyrics" darkMode={darkMode}>
          <ColorPicker
            value={settings.translationLineColor || '#FBBF24'}
            onChange={(val) => update('translationLineColor', val)}
            darkMode={darkMode}
            aria-label="Translation colour"
            className={outputSwatchClass(darkMode)}
          />
        </SettingRow>
      )
    },
    {
      title: 'Next line',
      settingsToggleKey: 'showNextLine',
      sizeKey: 'nextFontSize',
      colorKey: 'nextColor',
      boldKey: 'nextBold',
      italicKey: 'nextItalic',
      underlineKey: 'nextUnderline',
      allCapsKey: 'nextAllCaps',
      alignKey: 'nextAlign',
      letterSpacingKey: 'nextLetterSpacing',
      lineSpacingKey: 'nextLineSpacing',
      tooltip: 'Font size and color for upcoming lyric line',
      alignTooltip: 'Text alignment for upcoming line',
      extra: ({ sectionDisabled }) => (
        <SettingRow label="Arrow" tooltip="Show arrow indicator before upcoming line" darkMode={darkMode} disabled={sectionDisabled}>
          <Switch
            checked={settings.showNextArrow}
            onCheckedChange={(checked) => update('showNextArrow', checked)}
            disabled={sectionDisabled}
            aria-label="Toggle show arrow"
            size="small"
            variant="control"
          />
          <ColorPicker
            value={settings.nextArrowColor}
            onChange={(val) => update('nextArrowColor', val)}
            disabled={sectionDisabled}
            darkMode={darkMode}
            aria-label="Arrow colour"
            className={outputSwatchClass(darkMode)}
          />
        </SettingRow>
      )
    },
    {
      title: 'Previous line',
      settingsToggleKey: 'showPrevLine',
      sizeKey: 'prevFontSize',
      colorKey: 'prevColor',
      boldKey: 'prevBold',
      italicKey: 'prevItalic',
      underlineKey: 'prevUnderline',
      allCapsKey: 'prevAllCaps',
      alignKey: 'prevAlign',
      letterSpacingKey: 'prevLetterSpacing',
      lineSpacingKey: 'prevLineSpacing',
      tooltip: 'Font size and color for previous lyric line',
      alignTooltip: 'Text alignment for previous line'
    }
  ];

  const renderLineSection = (section) => {
    const sectionEnabled = section.settingsToggleKey ? (settings[section.settingsToggleKey] ?? true) : true;
    const sectionDisabled = Boolean(section.settingsToggleKey) && !sectionEnabled;
    const extraContent = typeof section.extra === 'function'
      ? section.extra({ sectionDisabled })
      : section.extra;
    const lineName = section.title.toLowerCase();

    return (
      <OutputSettingsGroup key={section.title} title={section.title} darkMode={darkMode}>
        {section.settingsToggleKey && (
          <SettingRow
            label={`Show ${lineName}`}
            tooltip={`Show or hide the ${lineName} and its styling on stage output`}
            darkMode={darkMode}
          >
            <Switch
              checked={sectionEnabled}
              onCheckedChange={(checked) => update(section.settingsToggleKey, checked)}
              aria-label={`Toggle ${lineName} visibility`}
              size="small"
              variant="control"
            />
          </SettingRow>
        )}

        <FontSettingsRow
          darkMode={darkMode}
          sizeValue={settings[section.sizeKey]}
          colorValue={settings[section.colorKey]}
          onSizeChange={(val) => update(section.sizeKey, val)}
          onColorChange={(val) => update(section.colorKey, val)}
          minSize={24}
          maxSize={200}
          tooltip={settings.autoFit ? `${section.tooltip}. With auto-fit on, the size is relative to the other lines` : section.tooltip}
          disabled={sectionDisabled}
        />

        <EmphasisRow
          darkMode={darkMode}
          boldValue={settings[section.boldKey]}
          italicValue={settings[section.italicKey]}
          underlineValue={settings[section.underlineKey]}
          allCapsValue={settings[section.allCapsKey]}
          onBoldChange={(val) => update(section.boldKey, val)}
          onItalicChange={(val) => update(section.italicKey, val)}
          onUnderlineChange={(val) => update(section.underlineKey, val)}
          onAllCapsChange={(val) => update(section.allCapsKey, val)}
          disabled={sectionDisabled}
        />

        <AlignmentRow
          darkMode={darkMode}
          value={settings[section.alignKey]}
          onChange={(val) => update(section.alignKey, val)}
          tooltip={section.alignTooltip || 'Text alignment'}
          disabled={sectionDisabled}
        />

        <SpacingSliderRow
          darkMode={darkMode}
          label="Letter spacing"
          tooltip="Adjust letter spacing (-5 to 20 pixels)"
          value={settings[section.letterSpacingKey] ?? 0}
          min={-5}
          max={20}
          sliderStep={0.5}
          inputStep={0.5}
          onChange={(val) => update(section.letterSpacingKey, val)}
          disabled={sectionDisabled}
        />

        <SpacingSliderRow
          darkMode={darkMode}
          label="Line spacing"
          tooltip="Adjust line spacing (0.8 to 3.0)"
          value={settings[section.lineSpacingKey] ?? 1}
          min={0.8}
          max={3}
          sliderStep={0.01}
          inputStep={0.1}
          onChange={(val) => update(section.lineSpacingKey, val)}
          disabled={sectionDisabled}
        />

        {extraContent}
      </OutputSettingsGroup>
    );
  };

  const openNdiSettings = async () => {
    const status = await window.electronAPI?.ndi?.checkInstalled();
    if (!status?.installed) {
      showToast({
        title: 'NDI Unavailable',
        message: 'Download the NDI companion to enable broadcasting.',
        variant: 'info',
        duration: 8000,
        actions: [{
          label: 'Download',
          onClick: () => {
            showModal({
              title: 'Preferences',
              component: 'UserPreferences',
              variant: 'info',
              size: 'lg',
              customLayout: true,
              initialCategory: 'ndi',
              actions: []
            });
          }
        }]
      });
      return;
    }
    showModal({
      title: 'NDI Output Settings',
      headerDescription: 'Configure NDI broadcast for Stage Display',
      component: 'NdiOutputSettings',
      variant: 'info',
      size: 'lg',
      outputKey: 'stage',
      customLayout: true,
      dismissLabel: 'Close',
    });
  };

  const openSaveTemplate = () => {
    showModal({
      title: 'Save as Template',
      headerDescription: 'Save your current stage display settings as a reusable template',
      component: 'SaveTemplate',
      variant: 'info',
      size: 'sm',
      actions: [],
      templateType: 'stage',
      settings: settings,
      onSave: (template) => {
        showToast({
          title: 'Template Saved',
          message: `"${template.name}" has been saved successfully`,
          variant: 'success',
        });
      }
    });
  };

  const openTemplates = () => {
    showModal({
      title: 'Choose a stage display look',
      headerDescription: 'Preview a layout, then apply it to the Stage Display',
      component: 'StageTemplates',
      variant: 'info',
      size: 'xl',
      icon: <Palette className="h-6 w-6" />,
      customLayout: true,
      actions: [],
      onApplyTemplate: (template) => {
        // Templates saved before auto-fit existed were designed with fixed sizes.
        applySettings({ autoFit: false, ...template.settings });
        showToast({
          title: 'Template Applied',
          message: `${template.title} template has been applied successfully`,
          variant: 'success',
        });
      }
    });
  };

  const openHelp = () => {
    showModal({
      title: 'Stage Display Help',
      component: 'StageDisplayHelp',
      variant: 'info',
      size: 'large',
      dismissLabel: 'Got it'
    });
  };

  const timerActive = timerRunning && !timerPaused;

  return (
    <div className="stage-settings-panel" data-theme={darkMode ? 'dark' : 'light'} onKeyDown={blurInputOnEnter}>
      <PanelHeader darkMode={darkMode} title="Stage">
        <Tooltip content={isOutputEnabled ? "Turn off Stage Display" : "Turn on Stage Display"} side="bottom">
          <PanelToolbarButton
            darkMode={darkMode}
            tone={isOutputEnabled ? 'default' : 'alert'}
            onClick={handleToggleOutput}
            aria-label={isOutputEnabled ? 'Turn off Stage Display' : 'Turn on Stage Display'}
            aria-pressed={!isOutputEnabled}
          >
            <Power />
          </PanelToolbarButton>
        </Tooltip>

        <Tooltip content="NDI Broadcasting" side="bottom">
          <PanelToolbarButton
            darkMode={darkMode}
            onClick={openNdiSettings}
            aria-label="NDI broadcasting"
            className="text-[11px] font-bold tracking-wide"
          >
            NDI
          </PanelToolbarButton>
        </Tooltip>

        <PanelToolbarDivider darkMode={darkMode} />

        <Tooltip content="Save current settings as a reusable template" side="bottom">
          <PanelToolbarButton darkMode={darkMode} onClick={openSaveTemplate} aria-label="Save as template">
            <Save />
          </PanelToolbarButton>
        </Tooltip>

        <Tooltip content="Choose from professionally designed stage display templates" side="bottom">
          <PanelToolbarButton darkMode={darkMode} onClick={openTemplates} aria-label="Stage templates">
            <Palette />
          </PanelToolbarButton>
        </Tooltip>

        <Tooltip content="Stage Settings Help" side="bottom">
          <PanelToolbarButton darkMode={darkMode} onClick={openHelp} aria-label="Stage settings help">
            <CircleHelp />
          </PanelToolbarButton>
        </Tooltip>
      </PanelHeader>

      <div className="space-y-6">
        <OutputSettingsGroup darkMode={darkMode}>
          <SettingRow
            label="Font"
            tooltip="Select font family for stage display"
            darkMode={darkMode}
            controlsClassName="w-56 min-w-0 shrink"
          >
            <FontSelect
              value={settings.fontStyle}
              onChange={(val) => update('fontStyle', val)}
              darkMode={darkMode}
              triggerClassName={cn('w-full rounded-lg', outputTextClass)}
              containerClassName="relative w-full"
            />
          </SettingRow>

          <SettingRow
            label="Auto-fit to screen"
            tooltip="Lyrics grow to fill the screen, wrapping between words. The line sizes below then set how large each line is next to the others."
            darkMode={darkMode}
          >
            <Switch
              checked={Boolean(settings.autoFit)}
              onCheckedChange={(checked) => update('autoFit', checked)}
              aria-label="Toggle auto-fit to screen"
              size="small"
              variant="control"
            />
          </SettingRow>

          <DisclosureSetting
            expanded={backgroundAdvancedExpanded}
            darkMode={darkMode}
            row={(
              <SettingRow
                label="Background"
                tooltip="Set background color or gradient for stage display"
                darkMode={darkMode}
                disclosure={{
                  expanded: backgroundAdvancedExpanded,
                  onToggle: () => setBackgroundAdvancedExpanded(!backgroundAdvancedExpanded),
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
                  darkMode={darkMode}
                  aria-label="Stage background fill"
                  className={outputSwatchClass(darkMode)}
                />
              </SettingRow>
            )}
          >
            <SettingsToggleRow
              label="Clear empty lyrics screen"
              checked={settings.clearEmptyLyricsScreen || false}
              onChange={(checked) => update('clearEmptyLyricsScreen', checked)}
              ariaLabel="Toggle clear empty lyrics screen"
            />
          </DisclosureSetting>

          <DisclosureSetting
            expanded={upcomingSongAdvancedExpanded}
            darkMode={darkMode}
            row={(
              <SettingRow
                label="Upcoming song"
                tooltip="Configure upcoming song display mode"
                darkMode={darkMode}
                disclosure={{
                  expanded: upcomingSongAdvancedExpanded,
                  onToggle: () => setUpcomingSongAdvancedExpanded(!upcomingSongAdvancedExpanded),
                }}
              >
                <Select
                  value={settings.upcomingSongMode || 'automatic'}
                  onValueChange={(val) => update('upcomingSongMode', val)}
                >
                  <SelectTrigger className={cn('w-36', fieldClass)} aria-label="Upcoming song mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className={menuClass}>
                    <SelectItem value="automatic">Automatic</SelectItem>
                    <SelectItem value="custom">Custom</SelectItem>
                  </SelectContent>
                </Select>
              </SettingRow>
            )}
          >
            <SettingRow
              sub
              label="Custom name"
              darkMode={darkMode}
              disabled={settings.upcomingSongMode !== 'custom'}
              controlsClassName="w-52 min-w-0 shrink"
            >
              <Input
                type="text"
                value={customUpcomingSongName}
                onChange={(e) => handleCustomUpcomingSongNameChange(e.target.value)}
                placeholder="Song name"
                disabled={settings.upcomingSongMode !== 'custom'}
                onKeyPress={(e) => {
                  if (e.key === 'Enter' && hasUnsavedUpcomingSongName && settings.upcomingSongMode === 'custom') {
                    handleConfirmUpcomingSongName();
                  }
                }}
                aria-label="Custom upcoming song name"
                className={cn('min-w-0 flex-1', fieldClass)}
              />
              {hasUnsavedUpcomingSongName && settings.upcomingSongMode === 'custom' && (
                <Button
                  size="sm"
                  onClick={handleConfirmUpcomingSongName}
                  className={cn('h-9 rounded-lg bg-green-600 px-3 text-white shadow-none hover:bg-green-700', outputTextClass)}
                >
                  OK
                </Button>
              )}
            </SettingRow>

            <SettingsToggleRow
              label="Send full screen"
              checked={settings.upcomingSongFullScreen || false}
              onChange={(checked) => handleFullScreenToggle('upcomingSong', checked)}
              disabled={settings.timerFullScreen || settings.customMessagesFullScreen}
              ariaLabel="Toggle upcoming song full screen"
            />
          </DisclosureSetting>
        </OutputSettingsGroup>

        {lineSections.map(renderLineSection)}

        <OutputSettingsGroup title="Top bar" darkMode={darkMode}>
          <FontSettingsRow
            darkMode={darkMode}
            sizeValue={settings.currentSongSize}
            colorValue={settings.currentSongColor}
            onSizeChange={(val) => update('currentSongSize', val)}
            onColorChange={(val) => update('currentSongColor', val)}
            minSize={12}
            maxSize={48}
            label="Current song"
            tooltip="Font size and color for current song name"
          />

          <FontSettingsRow
            darkMode={darkMode}
            sizeValue={settings.upcomingSongSize}
            colorValue={settings.upcomingSongColor}
            onSizeChange={(val) => update('upcomingSongSize', val)}
            onColorChange={(val) => update('upcomingSongColor', val)}
            minSize={12}
            maxSize={48}
            label="Upcoming song"
            tooltip="Font size and color for upcoming song name"
          />
        </OutputSettingsGroup>

        <OutputSettingsGroup title="Bottom bar" darkMode={darkMode}>
          <SettingRow label="Show time" tooltip="Display current real-world time" darkMode={darkMode}>
            <Switch
              checked={settings.showTime}
              onCheckedChange={(checked) => update('showTime', checked)}
              aria-label="Toggle show time"
              size="small"
              variant="control"
            />
          </SettingRow>

          <DisclosureSetting
            expanded={timerAdvancedExpanded}
            darkMode={darkMode}
            row={(
              <SettingRow
                label="Countdown (min)"
                tooltip="Set countdown timer duration in minutes"
                darkMode={darkMode}
                disclosure={{
                  expanded: timerAdvancedExpanded,
                  onToggle: () => setTimerAdvancedExpanded(!timerAdvancedExpanded),
                }}
              >
                <Input
                  type="number"
                  value={timerDuration}
                  onChange={(e) => handleTimerDurationChange(e.target.value)}
                  min="0"
                  max="180"
                  placeholder="Minutes"
                  disabled={timerRunning}
                  aria-label="Countdown minutes"
                  className={cn('w-24', fieldClass)}
                />
              </SettingRow>
            )}
          >
            <SettingsToggleRow
              label="Send full screen"
              checked={settings.timerFullScreen || false}
              onChange={(checked) => handleFullScreenToggle('timer', checked)}
              disabled={settings.upcomingSongFullScreen || settings.customMessagesFullScreen}
              ariaLabel="Toggle timer full screen"
            />
          </DisclosureSetting>

          <div className="flex min-h-14 items-center justify-between gap-4 px-4 py-3" data-output-setting-row>
            <div
              className={cn(
                'font-mono text-xl font-semibold tabular-nums',
                timerActive
                  ? (darkMode ? 'text-green-400' : 'text-green-600')
                  : (darkMode ? 'text-gray-400' : 'text-gray-500')
              )}
            >
              <StageTimerValue
                timerRunning={timerRunning}
                timerPaused={timerPaused}
                timerEndTime={timerEndTime}
                pausedRemainingMs={pausedRemainingMs}
                timeRemaining={timeRemaining}
              />
            </div>

            <div className="flex items-center gap-2">
              {!timerRunning ? (
                <Button
                  size="sm"
                  onClick={handleStartTimer}
                  disabled={timerDuration <= 0}
                  className={cn('h-9 rounded-lg bg-green-600 px-4 text-white shadow-none hover:bg-green-700', outputTextClass)}
                >
                  Start
                </Button>
              ) : (
                <>
                  {timerPaused ? (
                    <Button
                      size="sm"
                      onClick={handleResumeTimer}
                      className={cn('h-9 rounded-lg bg-green-600 px-4 text-white shadow-none hover:bg-green-700', outputTextClass)}
                    >
                      Resume
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      onClick={handlePauseTimer}
                      className={cn('h-9 rounded-lg bg-amber-600 px-4 text-white shadow-none hover:bg-amber-700', outputTextClass)}
                    >
                      Pause
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleStopTimer}
                    className={outputButtonClass(darkMode)}
                  >
                    Stop
                  </Button>
                </>
              )}
            </div>
          </div>

          <FontSettingsRow
            darkMode={darkMode}
            sizeValue={settings.bottomBarSize}
            colorValue={settings.bottomBarColor}
            onSizeChange={(val) => update('bottomBarSize', val)}
            onColorChange={(val) => update('bottomBarColor', val)}
            minSize={12}
            maxSize={36}
            label="Text"
            tooltip="Font size and color for bottom bar text"
          />
        </OutputSettingsGroup>

        <OutputSettingsGroup
          title="Custom messages"
          meta={`${customMessages.length}/${MAX_STAGE_MESSAGES}`}
          darkMode={darkMode}
        >
          <DisclosureSetting
            expanded={customMessagesAdvancedExpanded}
            darkMode={darkMode}
            row={(
              <SettingRow
                label="Duration (ms)"
                tooltip="How long each message remains visible (1000-10000ms)"
                darkMode={darkMode}
                disclosure={{
                  expanded: customMessagesAdvancedExpanded,
                  onToggle: () => setCustomMessagesAdvancedExpanded(!customMessagesAdvancedExpanded),
                }}
              >
                <Input
                  type="number"
                  value={settings.messageScrollSpeed}
                  onChange={(e) => update(
                    'messageScrollSpeed',
                    sanitizeIntegerInput(
                      e.target.value,
                      settings.messageScrollSpeed ?? 3000,
                      { min: 1000, max: 10000, clampMin: false }
                    )
                  )}
                  min="1000"
                  max="10000"
                  step="500"
                  aria-label="Message duration in milliseconds"
                  className={cn('w-24', fieldClass)}
                />
              </SettingRow>
            )}
          >
            <SettingsToggleRow
              label="Send full screen"
              checked={settings.customMessagesFullScreen || false}
              onChange={(checked) => handleFullScreenToggle('customMessages', checked)}
              disabled={settings.upcomingSongFullScreen || settings.timerFullScreen}
              ariaLabel="Toggle custom messages full screen"
            />
          </DisclosureSetting>

          <div className="space-y-2 px-4 py-3">
            <div className="flex gap-2">
              <Input
                type="text"
                value={newMessage}
                onChange={(e) => setNewMessage(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddMessage()}
                placeholder="New message"
                maxLength={MAX_STAGE_MESSAGE_LENGTH}
                aria-label="New custom message"
                className={cn('min-w-0 flex-1', fieldClass)}
              />
              <Button
                onClick={handleAddMessage}
                className={cn(
                  'h-9 rounded-lg px-3 font-medium shadow-none',
                  outputTextClass,
                  darkMode ? 'bg-white text-gray-900 hover:bg-gray-200' : 'bg-gray-900 text-white hover:bg-gray-800'
                )}
              >
                Add
              </Button>
              <Button
                variant="outline"
                onClick={handleClearMessages}
                disabled={customMessages.length === 0}
                className={outputButtonClass(darkMode)}
              >
                Clear
              </Button>
            </div>
            <div className={cn('text-xs tabular-nums', darkMode ? 'text-gray-400' : 'text-gray-500')}>
              {newMessage.length}/{MAX_STAGE_MESSAGE_LENGTH} characters
            </div>
          </div>

          {customMessages.map((msg) => (
            <div key={msg.id} className="flex min-h-12 items-center justify-between gap-2 px-4 py-2">
              {editingMessageId === msg.id ? (
                <>
                  <Input
                    type="text"
                    value={editingMessageText}
                    onChange={(e) => setEditingMessageText(e.target.value)}
                    maxLength={MAX_STAGE_MESSAGE_LENGTH}
                    aria-label="Edit message"
                    className={cn('h-8 min-w-0 flex-1', fieldClass)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveEditMessage();
                      if (e.key === 'Escape') cancelEditMessage();
                    }}
                  />
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      size="sm"
                      onClick={saveEditMessage}
                      className="h-8 rounded-lg bg-green-600 px-2.5 text-[13px] text-white shadow-none hover:bg-green-700"
                    >
                      Save
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={cancelEditMessage}
                      className={smallButtonClass}
                    >
                      Cancel
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <span className={cn('min-w-0 flex-1 truncate', outputTextClass, darkMode ? 'text-gray-200' : 'text-gray-800')}>
                    {msg.text}
                  </span>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => beginEditMessage(msg)}
                      className={ghostButtonClass}
                    >
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleRemoveMessage(msg.id)}
                      className={dangerGhostButtonClass}
                    >
                      Remove
                    </Button>
                  </div>
                </>
              )}
            </div>
          ))}
        </OutputSettingsGroup>

        <OutputSettingsGroup title="Transition" darkMode={darkMode}>
          <SettingRow label="Animation" tooltip="Choose animation style when lyrics change" darkMode={darkMode}>
            <Select value={settings.transitionAnimation} onValueChange={(val) => update('transitionAnimation', val)}>
              <SelectTrigger className={cn('w-36', fieldClass)} aria-label="Stage transition animation">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={menuClass}>
                <SelectItem value="none">None</SelectItem>
                <SelectItem value="fade">Fade</SelectItem>
                <SelectItem value="slide">Slide (Wheel)</SelectItem>
              </SelectContent>
            </Select>
          </SettingRow>

          {settings.transitionAnimation !== 'none' && (
            <SettingRow label="Speed (ms)" tooltip="Animation duration (100-1000ms)" darkMode={darkMode}>
              <Input
                type="number"
                value={settings.transitionSpeed}
                onChange={(e) => update(
                  'transitionSpeed',
                  sanitizeIntegerInput(
                    e.target.value,
                    settings.transitionSpeed ?? 300,
                    { min: 100, max: 1000, clampMin: false }
                  )
                )}
                min="100"
                max="1000"
                step="50"
                aria-label="Stage transition speed in milliseconds"
                className={cn('w-24', fieldClass)}
              />
            </SettingRow>
          )}
        </OutputSettingsGroup>
      </div>
    </div>
  );
};

export default StageSettingsPanel;
