/**
 * UserPreferencesModal
 * Two-pane settings modal for user preferences
 * Uses customLayout mode - handles its own scrolling and footer
 */

import React, { useState } from 'react';
import {
  Settings, FileText, Radio, Play, Sliders,
  Loader2, HardDrive, Cast, Palette, Wand2, Wrench
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';
import useToast from '../hooks/useToast';
import useLyricsStore from '../context/LyricsStore';
import { listToastSoundOutputDevices, setToastSoundOutputDevice } from '../utils/toastSounds';
import useModal from '../hooks/useModal';
import { useLiveSafetyBridge } from '../hooks/useLiveSafetyBridge';
import {
  DEFAULT_SETLIST_ITEMS,
  MAX_SETLIST_ITEMS,
  MIN_SETLIST_ITEMS,
  SETLIST_PERFORMANCE_WARNING_ITEMS,
} from '../../shared/setlistLimits.js';
import { useMidiPreferences } from '../hooks/UserPreferencesModal/useMidiPreferences';
import { useNdiPreferences } from '../hooks/UserPreferencesModal/useNdiPreferences';
import { useNumberPreferenceDrafts } from '../hooks/UserPreferencesModal/useNumberPreferenceDrafts';
import { useOscPreferences } from '../hooks/UserPreferencesModal/useOscPreferences';
import { usePreferencesPersistence } from '../hooks/UserPreferencesModal/usePreferencesPersistence';
import { useSecurityPreferences } from '../hooks/UserPreferencesModal/useSecurityPreferences';
import AdvancedPreferencesSection from './UserPreferencesModal/AdvancedPreferencesSection';
import CapitalizedWordsPreferencesPage from './UserPreferencesModal/CapitalizedWordsPreferencesPage';
import DisplayTransitionsPreferencesPage from './UserPreferencesModal/DisplayTransitionsPreferencesPage';
import ExternalControlPreferencesSection from './UserPreferencesModal/ExternalControlPreferencesSection';
import IndexedLyricsFoldersPreferencesPage from './UserPreferencesModal/IndexedLyricsFoldersPreferencesPage';
import MidiMappingsPreferencesPage from './UserPreferencesModal/MidiMappingsPreferencesPage';
import PreviewPreferencesPage from './UserPreferencesModal/PreviewPreferencesPage';
import NdiPreferencesSection from './UserPreferencesModal/NdiPreferencesSection';
import NdiTelemetryPreferencesPage from './UserPreferencesModal/NdiTelemetryPreferencesPage';
import SectionTagPhrasesPreferencesPage from './UserPreferencesModal/SectionTagPhrasesPreferencesPage';
import UserPreferencesLayout from './UserPreferencesModal/UserPreferencesLayout';
import { SettingsGroup, SettingsLinkRow, SettingsNotice, SettingsRow } from '@/components/ui/settings-group';
import { normalizeLanguage, SUPPORTED_LANGUAGES, SYSTEM_LANGUAGE } from '../../shared/i18n.js';
import { getLanguage } from '../lib/i18n';
import { normalizeLineSplittingConfig } from '../../shared/lyricsParsing/preferenceOptions.js';
import { normalizeCcliNumber } from '../../shared/lyricsParsing/songMetadata.js';
import { DEFAULT_PASTE_LINES_PER_SLIDE, MAX_PASTE_LINES_PER_SLIDE } from '../utils/songDocumentEditing.js';
import {
  DEFAULT_CAPITALIZED_WORDS,
  normalizeCapitalizedWords,
} from '../../shared/capitalizedWords.js';
import {
  DEFAULT_SECTION_TAG_PHRASES,
  normalizeSectionTagPhrases,
} from '../../shared/sectionTagPhrases.js';

// Category definitions
const CATEGORIES = [
  { id: 'general', label: 'General', icon: Settings, group: 'Workspace' },
  { id: 'appearance', label: 'Appearance', icon: Palette, group: 'Workspace' },
  { id: 'fileHandling', label: 'File Handling', icon: HardDrive, group: 'Workspace' },
  { id: 'autoplay', label: 'Autoplay', icon: Play, group: 'Workspace' },
  {
    id: 'parsing',
    label: 'Lyrics Parsing',
    icon: FileText,
    group: 'Lyrics',
    info: 'Controls how imported lyrics are arranged for display. When line splitting is on, it runs first; eligible short lines can then be combined into groups using the limits below.',
  },
  { id: 'formatting', label: 'Lyrics Formatting', icon: Wand2, group: 'Lyrics' },
  {
    id: 'lineSplitting',
    label: 'Line Splitting',
    icon: Sliders,
    group: 'Lyrics',
    info: 'Breaks long imported lyrics at natural word boundaries for easier reading. Minimum sets when a break may happen, Target guides the preferred length, and Maximum prevents lines from running too long.',
  },
  { id: 'externalControl', label: 'External Control', icon: Radio, group: 'Connections' },
  { id: 'ndi', label: 'NDI', icon: Cast, group: 'Connections' },
  { id: 'advanced', label: 'Advanced', icon: Wrench, group: 'System' },
];

const UserPreferencesModal = ({ darkMode, onClose, initialCategory }) => {
  const [activeCategory, setActiveCategory] = useState(initialCategory || 'general');
  const [appearancePage, setAppearancePage] = useState('main');
  const [parsingPage, setParsingPage] = useState('main');
  const [formattingPage, setFormattingPage] = useState('main');
  const [fileHandlingPage, setFileHandlingPage] = useState('main');
  const [externalControlPage, setExternalControlPage] = useState('main');
  const [ndiPage, setNdiPage] = useState('main');
  const [contentDirection, setContentDirection] = useState(0);
  const [restoringAllDefaults, setRestoringAllDefaults] = useState(false);
  const [toastSoundDevices, setToastSoundDevices] = useState([]);

  React.useEffect(() => {
    if (activeCategory !== 'general') return undefined;
    let cancelled = false;
    const refresh = () => listToastSoundOutputDevices().then((devices) => {
      if (!cancelled) setToastSoundDevices(devices);
    });
    refresh();
    const mediaDevices = globalThis.navigator?.mediaDevices;
    mediaDevices?.addEventListener?.('devicechange', refresh);
    return () => {
      cancelled = true;
      mediaDevices?.removeEventListener?.('devicechange', refresh);
    };
  }, [activeCategory]);
  const [indexedFolderPersistence, setIndexedFolderPersistence] = useState({
    saving: false,
    saveError: false,
    lastSaved: null,
  });
  const { showToast } = useToast();
  const { showModal } = useModal();
  const { liveSafety, setLiveSafetyEnabled, isAuthenticated, ready } = useLiveSafetyBridge();
  const {
    handleResetAll,
    handleResetCategory,
    lastSaved,
    loading,
    midiStatus,
    oscStatus,
    preferences,
    runtimeInfo,
    saveError,
    saving,
    setMidiStatus,
    setOscStatus,
    updateNestedPreference,
    updatePreference,
    updatePreferenceGroup,
  } = usePreferencesPersistence({ showModal, showToast });

  const {
    getNumberPreferenceInputProps,
  } = useNumberPreferenceDrafts({ preferences, updatePreference });

  const {
    formatSecurityDate,
    handleRotateSecurityTokenKey,
    loadSecurityStatus,
    securityLoading,
    securityRotating,
    securityStatus,
  } = useSecurityPreferences({ activeCategory, showModal, showToast });

  const {
    handleMidiAssignAction,
    handleMidiLearn,
    handleMidiRefreshPorts,
    handleMidiResetMappings,
    handleMidiSelectPort,
    handleMidiToggle,
    lastLearnedMidi,
    midiAssigningAction,
    midiLearnActive,
    midiRefreshing,
  } = useMidiPreferences({ midiStatus, setMidiStatus, showToast, updateNestedPreference });

  const {
    handleOscFeedbackPortChange,
    handleOscFeedbackToggle,
    handleOscAllowedSourcesChange,
    handleOscPortChange,
    handleOscRateLimitChange,
    handleOscRemoteAccessToggle,
    handleOscToggle,
  } = useOscPreferences({ oscStatus, setOscStatus, updateNestedPreference, showToast });

  const {
    companionRunning,
    companionStarting,
    companionReady,
    companionBootstrapError,
    downloadProgress,
    handleNdiAutoLaunchToggle,
    handleNdiCancelDownload,
    handleNdiCheckForUpdate,
    handleNdiDownload,
    handleNdiInstallFromZip,
    handleNdiLaunch,
    handleNdiStop,
    handleNdiUninstall,
    handleNdiUpdate,
    isDownloading,
    ndiAutoLaunch,
    ndiCheckingUpdate,
    ndiStatus,
    ndiLastError,
    ndiTelemetry,
    ndiUpdateInfo,
    ndiUpdating,
  } = useNdiPreferences({ showModal, showToast });

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className={`w-8 h-8 animate-spin ${darkMode ? 'text-gray-400' : 'text-gray-500'}`} />
      </div>
    );
  }

  const findLanguage = (code) => SUPPORTED_LANGUAGES.find((language) => language.code === normalizeLanguage(code));
  const languagePreference = preferences?.general?.language || SYSTEM_LANGUAGE;
  const systemLanguage = findLanguage(window.electronAPI?.systemLanguage);
  const nextLanguage = languagePreference === SYSTEM_LANGUAGE ? systemLanguage : findLanguage(languagePreference);

  const restartToChangeLanguage = async () => {
    // Saving is delayed while someone is still changing settings, so make sure this one is stored first.
    await window.electronAPI?.preferences?.set?.('general.language', languagePreference);
    const result = await window.electronAPI?.restartApp?.();
    if (result?.success === false) {
      showToast({
        title: 'Restart Failed',
        message: result.error || 'LyricDisplay could not restart. Your language choice is saved.',
        variant: 'error',
      });
    }
  };

  const inputClass = darkMode
    ? 'border-white/10 bg-white/[0.04] text-gray-100'
    : 'border-black/15 bg-white';
  const selectContentClass = darkMode
    ? 'border-white/10 bg-[#232327] text-gray-100'
    : 'border-black/10 bg-white';

  const labelClass = darkMode ? 'text-gray-100' : 'text-gray-900';
  const mutedClass = darkMode ? 'text-gray-400' : 'text-gray-500';
  const preferenceFieldLabelClass = `block mb-1.5 text-sm font-medium ${labelClass}`;
  const numberFieldClass = `w-24 ${inputClass}`;
  const selectFieldClass = `w-56 ${inputClass}`;
  const previewLinesLocked = Boolean(liveSafety?.enabled);
  const splitMinimum = Number(preferences?.lineSplitting?.minLength ?? 40);
  const splitTarget = Number(preferences?.lineSplitting?.targetLength ?? 60);
  const splitMaximum = Number(preferences?.lineSplitting?.maxLength ?? 80);
  const hasInvalidSplitRelationship = splitMinimum > splitTarget || splitTarget > splitMaximum;
  const capitalizedWords = normalizeCapitalizedWords(
    preferences?.formatting?.capitalizedWords,
    DEFAULT_CAPITALIZED_WORDS,
  );
  const sectionTagPhrases = normalizeSectionTagPhrases(
    preferences?.parsing?.sectionTagPhrases,
    DEFAULT_SECTION_TAG_PHRASES,
  );
  const isDisplayTransitionsPage = activeCategory === 'appearance' && appearancePage === 'displayTransitions';
  const isPreviewPage = activeCategory === 'appearance' && appearancePage === 'preview';
  const isSectionTagPhrasesPage = activeCategory === 'parsing' && parsingPage === 'sectionTagPhrases';
  const isCapitalizedWordsPage = activeCategory === 'formatting' && formattingPage === 'capitalizedWords';
  const isIndexedLyricsFoldersPage = activeCategory === 'fileHandling' && fileHandlingPage === 'indexedFolders';
  const isMidiMappingsPage = activeCategory === 'externalControl' && externalControlPage === 'midiMappings';
  const isNdiTelemetryPage = activeCategory === 'ndi' && ndiPage === 'telemetry';
  const handleCategoryChange = (category) => {
    const isReturningFromNestedPage = (
      (category === 'appearance' && (isDisplayTransitionsPage || isPreviewPage))
      || (category === 'parsing' && isSectionTagPhrasesPage)
      || (category === 'formatting' && isCapitalizedWordsPage)
      || (category === 'fileHandling' && isIndexedLyricsFoldersPage)
      || (category === 'externalControl' && isMidiMappingsPage)
      || (category === 'ndi' && isNdiTelemetryPage)
    );
    setContentDirection(isReturningFromNestedPage ? -1 : 0);
    setAppearancePage('main');
    setParsingPage('main');
    setFormattingPage('main');
    setFileHandlingPage('main');
    setExternalControlPage('main');
    setNdiPage('main');
    setActiveCategory(category);
  };
  const openDisplayTransitionsPage = () => {
    setContentDirection(1);
    setAppearancePage('displayTransitions');
  };
  const closeDisplayTransitionsPage = () => {
    setContentDirection(-1);
    setAppearancePage('main');
  };
  const openPreviewPage = () => {
    setContentDirection(1);
    setAppearancePage('preview');
  };
  const closePreviewPage = () => {
    setContentDirection(-1);
    setAppearancePage('main');
  };
  const openSectionTagPhrasesPage = () => {
    setContentDirection(1);
    setParsingPage('sectionTagPhrases');
  };
  const closeSectionTagPhrasesPage = () => {
    setContentDirection(-1);
    setParsingPage('main');
  };
  const openCapitalizedWordsPage = () => {
    setContentDirection(1);
    setFormattingPage('capitalizedWords');
  };
  const closeCapitalizedWordsPage = () => {
    setContentDirection(-1);
    setFormattingPage('main');
  };
  const openIndexedLyricsFoldersPage = () => {
    setContentDirection(1);
    setFileHandlingPage('indexedFolders');
  };
  const closeIndexedLyricsFoldersPage = () => {
    setContentDirection(-1);
    setFileHandlingPage('main');
  };
  const handleIndexedFolderPersistenceChange = (phase) => {
    setIndexedFolderPersistence((current) => {
      if (phase === 'start') {
        return { saving: true, saveError: false, lastSaved: null };
      }
      if (phase === 'success') {
        return { saving: false, saveError: false, lastSaved: Date.now() };
      }
      if (phase === 'error') {
        return { saving: false, saveError: true, lastSaved: null };
      }
      return { ...current, saving: false };
    });
  };
  const openMidiMappingsPage = () => {
    setContentDirection(1);
    setExternalControlPage('midiMappings');
  };
  const closeMidiMappingsPage = () => {
    setContentDirection(-1);
    setExternalControlPage('main');
  };
  const openNdiTelemetryPage = () => {
    setContentDirection(1);
    setNdiPage('telemetry');
  };
  const closeNdiTelemetryPage = () => {
    setContentDirection(-1);
    setNdiPage('main');
  };
  const handleCapitalizedWordsChange = (words) => {
    const normalizedWords = normalizeCapitalizedWords(words);
    updatePreference('formatting', 'capitalizedWords', normalizedWords);
    useLyricsStore.getState().setFormattingCapitalizedWords(normalizedWords);
  };
  const handleSectionTagPhrasesChange = (phrases) => {
    updatePreference('parsing', 'sectionTagPhrases', normalizeSectionTagPhrases(phrases));
  };
  const commitLineSplittingPreference = (key, value) => {
    const normalized = normalizeLineSplittingConfig({
      ...(preferences?.lineSplitting || {}),
      [key]: value,
    });
    updatePreferenceGroup('lineSplitting', {
      targetLength: normalized.TARGET_LENGTH,
      minLength: normalized.MIN_LENGTH,
      maxLength: normalized.MAX_LENGTH,
      overflowTolerance: normalized.OVERFLOW_TOLERANCE,
    });
  };
  const handleRestoreAllDefaults = async () => {
    const confirmation = await showModal({
      title: 'Restore All Default Settings?',
      description: 'Every category in User Preferences will be restored to its original defaults.',
      body: 'Your lyric files, indexed folders, setlists, and system logs will not be removed. Settings marked as requiring a restart will take full effect after restarting LyricDisplay.',
      variant: 'warning',
      size: 'sm',
      actions: [
        { label: 'Cancel', value: 'cancel', variant: 'outline' },
        { label: 'Restore Defaults', value: 'restore', variant: 'destructive' },
      ],
    });
    if (confirmation !== 'restore') return;

    setRestoringAllDefaults(true);
    try {
      const restored = await handleResetAll();
      if (!restored) return;

      setLiveSafetyEnabled(false, { persistPreference: false });
      showToast({
        title: 'Default Settings Restored',
        message: 'All user preference categories have been restored to their defaults.',
        variant: 'success',
      });
    } finally {
      setRestoringAllDefaults(false);
    }
  };

  // Render category content
  const renderCategoryContent = () => {
    if (!preferences) return null;

    if (isDisplayTransitionsPage) {
      return (
        <DisplayTransitionsPreferencesPage
          darkMode={darkMode}
          getNumberPreferenceInputProps={getNumberPreferenceInputProps}
          inputClass={inputClass}
          labelClass={labelClass}
          mutedClass={mutedClass}
          onBack={closeDisplayTransitionsPage}
          preferences={preferences}
          selectContentClass={selectContentClass}
          updatePreference={updatePreference}
        />
      );
    }

    if (isPreviewPage) {
      return (
        <PreviewPreferencesPage
          darkMode={darkMode}
          inputClass={inputClass}
          labelClass={labelClass}
          mutedClass={mutedClass}
          onBack={closePreviewPage}
          preferences={preferences}
          selectContentClass={selectContentClass}
          updatePreference={updatePreference}
        />
      );
    }

    if (isSectionTagPhrasesPage) {
      return (
        <SectionTagPhrasesPreferencesPage
          darkMode={darkMode}
          labelClass={labelClass}
          mutedClass={mutedClass}
          onBack={closeSectionTagPhrasesPage}
          onPhrasesChange={handleSectionTagPhrasesChange}
          phrases={sectionTagPhrases}
          showModal={showModal}
        />
      );
    }

    if (isCapitalizedWordsPage) {
      return (
        <CapitalizedWordsPreferencesPage
          darkMode={darkMode}
          labelClass={labelClass}
          mutedClass={mutedClass}
          onBack={closeCapitalizedWordsPage}
          onWordsChange={handleCapitalizedWordsChange}
          showModal={showModal}
          words={capitalizedWords}
        />
      );
    }

    if (isIndexedLyricsFoldersPage) {
      return (
        <IndexedLyricsFoldersPreferencesPage
          darkMode={darkMode}
          labelClass={labelClass}
          mutedClass={mutedClass}
          onBack={closeIndexedLyricsFoldersPage}
          onPersistenceChange={handleIndexedFolderPersistenceChange}
          showModal={showModal}
          showToast={showToast}
        />
      );
    }

    if (isMidiMappingsPage) {
      return (
        <MidiMappingsPreferencesPage
          darkMode={darkMode}
          handleMidiAssignAction={handleMidiAssignAction}
          handleMidiLearn={handleMidiLearn}
          handleMidiResetMappings={handleMidiResetMappings}
          labelClass={labelClass}
          lastLearnedMidi={lastLearnedMidi}
          midiAssigningAction={midiAssigningAction}
          midiLearnActive={midiLearnActive}
          midiStatus={midiStatus}
          mutedClass={mutedClass}
          onBack={closeMidiMappingsPage}
        />
      );
    }

    if (isNdiTelemetryPage) {
      return (
        <NdiTelemetryPreferencesPage
          companionRunning={companionRunning}
          darkMode={darkMode}
          labelClass={labelClass}
          mutedClass={mutedClass}
          ndiTelemetry={ndiTelemetry}
          onBack={closeNdiTelemetryPage}
        />
      );
    }

    switch (activeCategory) {
      case 'general':
        return (
          <div className="space-y-8">
            <SettingsGroup title="Live operation" darkMode={darkMode}>
              <SettingsRow
                label="Live Safety Mode"
                description="Limit secondary controllers to line navigation during service"
                darkMode={darkMode}
              >
                <Switch
                  checked={Boolean(liveSafety?.enabled)}
                  disabled={!isAuthenticated || !ready}
                  onCheckedChange={(checked) => {
                    updatePreference('general', 'liveSafetyMode', checked);
                    setLiveSafetyEnabled(checked, { persistPreference: false });
                  }}
                  size="small"
                  variant="control"
                />
              </SettingsRow>

              <SettingsRow
                label="Preview Lyric Lines"
                description={`First click previews a lyric line; double-click or Enter sends it live.${previewLinesLocked ? ' Live Safety requires this setting.' : ''}`}
                disabled={previewLinesLocked}
                className={previewLinesLocked ? 'cursor-not-allowed' : ''}
                darkMode={darkMode}
              >
                <Switch
                  checked={previewLinesLocked || (preferences.general?.previewLines ?? false)}
                  disabled={previewLinesLocked}
                  onCheckedChange={(checked) => {
                    updatePreference('general', 'previewLines', checked);
                    useLyricsStore.getState().setPreviewLinesEnabled(checked);
                  }}
                  size="small"
                  variant="control"
                />
              </SettingsRow>

              <SettingsRow
                label="Skip Section Titles with Arrow Keys"
                description="Move between lyric lines while keeping section headers available in the editor"
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.general?.skipSectionTitlesOnKeyboard ?? true}
                  onCheckedChange={(checked) => {
                    updatePreference('general', 'skipSectionTitlesOnKeyboard', checked);
                    useLyricsStore.getState().setSkipSectionTitlesOnKeyboard(checked);
                  }}
                  size="small"
                  variant="control"
                />
              </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Application" darkMode={darkMode}>
              <SettingsRow
                label="Language"
                description={nextLanguage.code === getLanguage()
                  ? 'Used for menus, settings, and messages. Lyrics are never translated.'
                  : (
                    <span className={darkMode ? 'text-amber-300' : 'text-amber-700'}>
                      LyricDisplay will switch to {nextLanguage.name} after a restart.{' '}
                      <button
                        type="button"
                        className="font-medium underline underline-offset-2 hover:no-underline"
                        onClick={restartToChangeLanguage}
                      >
                        Restart now
                      </button>
                    </span>
                  )}
                darkMode={darkMode}
              >
                <Select value={languagePreference} onValueChange={(value) => updatePreference('general', 'language', value)}>
                  <SelectTrigger className={`w-64 ${inputClass}`} aria-label="Language">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className={selectContentClass}>
                    <SelectItem value={SYSTEM_LANGUAGE}>System default ({systemLanguage.name})</SelectItem>
                    {SUPPORTED_LANGUAGES.map(({ code, name }) => (
                      <SelectItem key={code} value={code} lang={code}>{name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </SettingsRow>

              <SettingsRow
                label="Confirm on Close"
                description="Show confirmation when closing with unsaved changes"
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.general?.confirmOnClose ?? true}
                  onCheckedChange={(checked) => updatePreference('general', 'confirmOnClose', checked)}
                  size="small"
                  variant="control"
                />
              </SettingsRow>

              <SettingsRow
                label="Check for Updates on Startup"
                description="Automatically check for all available updates"
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.general?.autoCheckForUpdates ?? true}
                  onCheckedChange={(checked) => updatePreference('general', 'autoCheckForUpdates', checked)}
                  size="small"
                  variant="control"
                />
              </SettingsRow>
            </SettingsGroup>

            <SettingsGroup
              title="Notifications"
              darkMode={darkMode}
              footer={(preferences.general?.toastSoundsMuted ?? false)
                ? null
                : "If your stream captures this computer's audio, send toast sounds to headphones or another device your stream does not capture."}
            >
              <SettingsRow
                label="Toast Sounds"
                description="Play notification sounds when toast messages appear"
                darkMode={darkMode}
              >
                <Switch
                  checked={!(preferences.general?.toastSoundsMuted ?? false)}
                  onCheckedChange={(checked) => {
                    const muted = !checked;
                    updatePreference('general', 'toastSoundsMuted', muted);

                    useLyricsStore.getState().setToastSoundsMuted(muted);
                  }}
                  size="small"
                  variant="control"
                />
              </SettingsRow>

              {!(preferences.general?.toastSoundsMuted ?? false) && (() => {
                const savedDeviceId = preferences.general?.toastSoundDeviceId || '';
                const savedDeviceAvailable = !savedDeviceId || toastSoundDevices.some((device) => device.deviceId === savedDeviceId);
                return (
                  <SettingsRow label="Toast Sound Output" darkMode={darkMode}>
                    <Select
                      value={savedDeviceId || 'default'}
                      onValueChange={(value) => {
                        const deviceId = value === 'default' ? '' : value;
                        updatePreference('general', 'toastSoundDeviceId', deviceId);
                        setToastSoundOutputDevice(deviceId);
                      }}
                    >
                      <SelectTrigger className={`w-64 ${inputClass}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className={selectContentClass}>
                        <SelectItem value="default">System default device</SelectItem>
                        {toastSoundDevices.map((device) => (
                          <SelectItem key={device.deviceId} value={device.deviceId}>{device.label}</SelectItem>
                        ))}
                        {!savedDeviceAvailable && (
                          <SelectItem value={savedDeviceId}>Unavailable device (using system default)</SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                  </SettingsRow>
                );
              })()}
            </SettingsGroup>

            <SettingsGroup title="Licensing" darkMode={darkMode}>
              <SettingsRow
                label="CCLI License Number"
                description="Added to song credits on outputs where Song Credits is turned on (Output settings → Song Credits)."
                darkMode={darkMode}
              >
                <Input
                  id="ccli-license-number"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="e.g. 1234567"
                  value={preferences.general?.ccliLicenseNumber ?? ''}
                  onChange={(event) => updatePreference('general', 'ccliLicenseNumber', normalizeCcliNumber(event.target.value))}
                  className={`w-40 ${inputClass}`}
                />
              </SettingsRow>
            </SettingsGroup>
          </div>
        );

      case 'appearance': {
        const currentThemeMode = useLyricsStore.getState().themeMode || 'light';

        const handleThemeModeChange = async (newMode) => {

          useLyricsStore.getState().setThemeMode(newMode);

          let effectiveDark;
          if (window.electronAPI?.syncNativeThemeSource) {
            const result = await window.electronAPI.syncNativeThemeSource(newMode);
            if (result?.success) {
              effectiveDark = result.shouldUseDarkColors;
            } else {
              effectiveDark = newMode === 'dark';
            }
          } else {
            effectiveDark = newMode === 'system'
              ? (window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ?? false)
              : newMode === 'dark';
          }

          useLyricsStore.getState().setDarkMode(effectiveDark);

          if (window.electronAPI?.setDarkMode) {
            window.electronAPI.setDarkMode(effectiveDark);
          }

          updatePreference('appearance', 'themeMode', newMode);
        };

        return (
          <div className="space-y-8">
            <SettingsGroup
              title="Theme"
              darkMode={darkMode}
              footer={currentThemeMode === 'system'
                ? 'While System Default is selected, the dark mode toggle in the control panel and the View menu are disabled and the app follows your operating system.'
                : null}
            >
              <SettingsRow
                label="App Theme"
                description="System Default follows your operating system's theme setting."
                darkMode={darkMode}
              >
                <Select
                  value={currentThemeMode}
                  onValueChange={handleThemeModeChange}
                >
                  <SelectTrigger className={`w-44 ${inputClass}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className={selectContentClass}>
                    <SelectItem value="light">Light</SelectItem>
                    <SelectItem value="dark">Dark</SelectItem>
                    <SelectItem value="system">System Default</SelectItem>
                  </SelectContent>
                </Select>
              </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Display" darkMode={darkMode}>
              <SettingsLinkRow
                label="Display Transitions"
                description="Configure timer, background media, and output visibility animations"
                onClick={openDisplayTransitionsPage}
                ariaLabel="Configure display transitions"
                darkMode={darkMode}
              />
              <SettingsLinkRow
                label="Preview"
                description="Arrange preview feeds and configure the operator grid"
                onClick={openPreviewPage}
                ariaLabel="Configure Preview"
                darkMode={darkMode}
              />
            </SettingsGroup>

            <SettingsGroup title="Guidance" darkMode={darkMode}>
              <SettingsRow
                label="Show Tooltips"
                description="Display helpful tooltips when hovering over controls"
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.appearance?.showTooltips ?? true}
                  onCheckedChange={(checked) => {
                    updatePreference('appearance', 'showTooltips', checked);
                    // Update the store immediately for runtime sync
                    useLyricsStore.getState().setShowTooltips(checked);
                  }}
                  size="small"
                  variant="control"
                />
              </SettingsRow>

              <SettingsRow
                label="Show Tutorial Popovers"
                description="Show short guidance popovers for helpful app markers and features"
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.appearance?.showTutorialPopovers ?? true}
                  onCheckedChange={(checked) => {
                    updatePreference('appearance', 'showTutorialPopovers', checked);
                    useLyricsStore.getState().setShowTutorialPopovers(checked);
                    window.dispatchEvent(new CustomEvent('tutorial-popovers-preference-updated', {
                      detail: { showTutorialPopovers: checked }
                    }));
                  }}
                  size="small"
                  variant="control"
                />
              </SettingsRow>

              <SettingsRow
                label="Show Canvas Quick Actions"
                description="Show Add Translation and Add Timestamp buttons near the cursor in the song editor"
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.appearance?.showCanvasFloatingToolbar ?? true}
                  onCheckedChange={(checked) => {
                    updatePreference('appearance', 'showCanvasFloatingToolbar', checked);
                    useLyricsStore.getState().setShowCanvasFloatingToolbar(checked);
                  }}
                  size="small"
                  variant="control"
                />
              </SettingsRow>
            </SettingsGroup>
          </div>
        );
      }

      case 'parsing':
        return (
          <div className="space-y-8">
            <SettingsGroup title="Line grouping" darkMode={darkMode}>
              <SettingsRow
                label="Auto Line Grouping"
                description="Automatically group consecutive short lines together"
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.parsing?.enableAutoLineGrouping ?? true}
                  onCheckedChange={(checked) => updatePreference('parsing', 'enableAutoLineGrouping', checked)}
                  size="small"
                  variant="control"
                />
              </SettingsRow>

              <SettingsRow
                label="Maximum Lines per Group"
                description="Used by automatic parsing and manual grouping in the lyrics list"
                darkMode={darkMode}
              >
                <Input
                  type="number"
                  min="2"
                  max="12"
                  {...getNumberPreferenceInputProps('parsing', 'maxLinesPerGroup', {
                    min: 2,
                    max: 12,
                    fallbackValue: 2,
                    parse: 'int',
                  })}
                  className={numberFieldClass}
                />
              </SettingsRow>

              <SettingsRow
                label="Max Line Length for Grouping"
                description="Eligibility limit for automatic parsing and manual grouping in the lyrics list"
                darkMode={darkMode}
              >
                <Input
                  type="number"
                  min="20"
                  max="100"
                  {...getNumberPreferenceInputProps('parsing', 'maxLineLength', {
                    min: 20,
                    max: 100,
                    fallbackValue: 45,
                    parse: 'int',
                  })}
                  className={numberFieldClass}
                />
              </SettingsRow>

              <SettingsRow
                label="Cross Blank Line Grouping"
                description="Allow grouping lines separated by blank lines"
                disabled={!(preferences.parsing?.enableAutoLineGrouping ?? true)}
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.parsing?.enableCrossBlankLineGrouping ?? true}
                  onCheckedChange={(checked) => updatePreference('parsing', 'enableCrossBlankLineGrouping', checked)}
                  disabled={!(preferences.parsing?.enableAutoLineGrouping ?? true)}
                  size="small"
                  variant="control"
                />
              </SettingsRow>

              <SettingsRow
                label="Translation Grouping"
                description="Group bracketed lines as translations with main lines"
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.parsing?.enableTranslationGrouping ?? true}
                  onCheckedChange={(checked) => updatePreference('parsing', 'enableTranslationGrouping', checked)}
                  size="small"
                  variant="control"
                />
              </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Section tags" darkMode={darkMode}>
              <SettingsRow
                label="Structure Tag Handling"
                description="How to handle [Verse], [Chorus], and similar tags"
                darkMode={darkMode}
              >
                <Select
                  value={preferences.parsing?.structureTagMode ?? 'isolate'}
                  onValueChange={(val) => updatePreference('parsing', 'structureTagMode', val)}
                >
                  <SelectTrigger className={selectFieldClass}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className={selectContentClass}>
                    <SelectItem value="isolate">Isolate (separate line)</SelectItem>
                    <SelectItem value="strip">Strip (remove tags)</SelectItem>
                    <SelectItem value="keep">Keep (leave as-is)</SelectItem>
                  </SelectContent>
                </Select>
              </SettingsRow>

              <SettingsLinkRow
                label="Recognized Section Tags"
                description="Choose phrases treated as Verse, Chorus, Bridge, and other headings"
                meta={sectionTagPhrases.length}
                onClick={openSectionTagPhrasesPage}
                ariaLabel={`Manage ${sectionTagPhrases.length} recognized section tag phrases`}
                darkMode={darkMode}
              />
            </SettingsGroup>
          </div>
        );

      case 'formatting':
        return (
          <div className="space-y-8">
            <SettingsGroup title="Pasting" darkMode={darkMode}>
              <SettingsRow
                label="Auto Cleanup on Paste"
                description="Automatically format and clean up lyrics when pasting into the song canvas"
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.formatting?.enableCleanupOnPaste ?? true}
                  onCheckedChange={(checked) => {
                    updatePreference('formatting', 'enableCleanupOnPaste', checked);
                    useLyricsStore.getState().setCanvasCleanupOnPaste(checked);
                  }}
                  size="small"
                  variant="control"
                />
              </SettingsRow>

              <SettingsRow
                label="Lines per Slide When Pasting"
                description="In the structured song editor, pasted lyrics fill each slide with up to this many lines. A blank line always starts a new slide."
                darkMode={darkMode}
              >
                <Input
                  type="number"
                  min="1"
                  max={String(MAX_PASTE_LINES_PER_SLIDE)}
                  {...getNumberPreferenceInputProps('formatting', 'pasteLinesPerSlide', {
                    min: 1,
                    max: MAX_PASTE_LINES_PER_SLIDE,
                    fallbackValue: DEFAULT_PASTE_LINES_PER_SLIDE,
                    parse: 'int',
                  }, (value) => {
                    updatePreference('formatting', 'pasteLinesPerSlide', value);
                    useLyricsStore.getState().setPasteLinesPerSlide(value);
                  })}
                  className={numberFieldClass}
                />
              </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Capitalization" darkMode={darkMode}>
              <SettingsRow
                label="Capitalize First Letter"
                description="Automatically capitalize the first letter of each lyric line during cleanup"
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.formatting?.capitalizeFirstLetter ?? true}
                  onCheckedChange={(checked) => {
                    updatePreference('formatting', 'capitalizeFirstLetter', checked);
                    useLyricsStore.getState().setFormattingCapitalizeFirstLetter(checked);
                  }}
                  size="small"
                  variant="control"
                />
              </SettingsRow>

              <SettingsRow
                label="Capitalize Religious Terms"
                description="Auto-capitalize words like Jesus, God, Holy Spirit, Hallelujah, etc."
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.formatting?.capitalizeReligiousTerms ?? true}
                  onCheckedChange={(checked) => {
                    updatePreference('formatting', 'capitalizeReligiousTerms', checked);
                    useLyricsStore.getState().setFormattingCapitalizeReligiousTerms(checked);
                  }}
                  size="small"
                  variant="control"
                />
              </SettingsRow>

              <SettingsLinkRow
                label="Capitalized Words"
                description="Choose the words and phrases this formatting rule applies to"
                meta={capitalizedWords.length}
                onClick={openCapitalizedWordsPage}
                ariaLabel={`Manage ${capitalizedWords.length} capitalized ${capitalizedWords.length === 1 ? 'word' : 'words'}`}
                darkMode={darkMode}
              />
            </SettingsGroup>

            <SettingsGroup title="Characters" darkMode={darkMode}>
              <SettingsRow
                label="Normalize Typographic Characters"
                description="Convert smart quotes, em dashes, and other typographic characters to plain equivalents"
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.formatting?.normalizeTypographicChars ?? true}
                  onCheckedChange={(checked) => {
                    updatePreference('formatting', 'normalizeTypographicChars', checked);
                    useLyricsStore.getState().setFormattingNormalizeTypographicChars(checked);
                  }}
                  size="small"
                  variant="control"
                />
              </SettingsRow>
            </SettingsGroup>
          </div>
        );

      case 'lineSplitting': {
        const lineSplittingDisabled = !preferences.lineSplitting?.enabled;
        return (
          <div className="space-y-8">
            {hasInvalidSplitRelationship && (
              <SettingsNotice tone="warning" darkMode={darkMode}>
                The current values overlap. Parsing will safely constrain the target between the configured minimum and maximum.
              </SettingsNotice>
            )}

            <SettingsGroup darkMode={darkMode}>
              <SettingsRow
                label="Enable Line Splitting"
                description="Automatically split long lines for better display"
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.lineSplitting?.enabled ?? true}
                  onCheckedChange={(checked) => updatePreference('lineSplitting', 'enabled', checked)}
                  size="small"
                  variant="control"
                />
              </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Line length" footer="All values are measured in characters." darkMode={darkMode}>
              <SettingsRow
                label="Target Line Length"
                description="Ideal character count per line; related limits are reconciled when changed"
                disabled={lineSplittingDisabled}
                darkMode={darkMode}
              >
                <Input
                  type="number"
                  min="30"
                  max="120"
                  {...getNumberPreferenceInputProps('lineSplitting', 'targetLength', {
                    min: 30,
                    max: 120,
                    fallbackValue: 60,
                    parse: 'int',
                  }, (value) => commitLineSplittingPreference('targetLength', value))}
                  className={numberFieldClass}
                  disabled={lineSplittingDisabled}
                />
              </SettingsRow>

              <SettingsRow
                label="Minimum Line Length"
                description="Minimum characters before allowing a line break"
                disabled={lineSplittingDisabled}
                darkMode={darkMode}
              >
                <Input
                  type="number"
                  min="20"
                  max="80"
                  {...getNumberPreferenceInputProps('lineSplitting', 'minLength', {
                    min: 20,
                    max: 80,
                    fallbackValue: 40,
                    parse: 'int',
                  }, (value) => commitLineSplittingPreference('minLength', value))}
                  className={numberFieldClass}
                  disabled={lineSplittingDisabled}
                />
              </SettingsRow>

              <SettingsRow
                label="Maximum Line Length"
                description="Maximum characters before forcing a line break"
                disabled={lineSplittingDisabled}
                darkMode={darkMode}
              >
                <Input
                  type="number"
                  min="50"
                  max="150"
                  {...getNumberPreferenceInputProps('lineSplitting', 'maxLength', {
                    min: 50,
                    max: 150,
                    fallbackValue: 80,
                    parse: 'int',
                  }, (value) => commitLineSplittingPreference('maxLength', value))}
                  className={numberFieldClass}
                  disabled={lineSplittingDisabled}
                />
              </SettingsRow>

              <SettingsRow
                label="Overflow Tolerance"
                description="Extra characters allowed when finding a good break point"
                disabled={lineSplittingDisabled}
                darkMode={darkMode}
              >
                <Input
                  type="number"
                  min="5"
                  max="30"
                  {...getNumberPreferenceInputProps('lineSplitting', 'overflowTolerance', {
                    min: 5,
                    max: 30,
                    fallbackValue: 15,
                    parse: 'int',
                  }, (value) => commitLineSplittingPreference('overflowTolerance', value))}
                  className={numberFieldClass}
                  disabled={lineSplittingDisabled}
                />
              </SettingsRow>
            </SettingsGroup>
          </div>
        );
      }

      case 'fileHandling':
        return (
          <div className="space-y-8">
            <SettingsGroup title="Library" darkMode={darkMode}>
              <SettingsLinkRow
                label="Indexed Lyrics Folders"
                description="Choose the folders searched by the Load Lyrics navigator"
                onClick={openIndexedLyricsFoldersPage}
                ariaLabel="Manage indexed lyrics folders"
                darkMode={darkMode}
              />
            </SettingsGroup>

            <SettingsGroup title="Limits" darkMode={darkMode}>
              <SettingsRow
                label="Max Recent Files"
                description="Maximum number of files to show in the recent files list"
                darkMode={darkMode}
              >
                <Input
                  type="number"
                  min="5"
                  max="50"
                  {...getNumberPreferenceInputProps('fileHandling', 'maxRecentFiles', {
                    min: 5,
                    max: 50,
                    fallbackValue: 10,
                    parse: 'int',
                  })}
                  className={numberFieldClass}
                />
              </SettingsRow>

              <SettingsRow
                label="Max Setlist Files"
                description={`Maximum number of songs allowed in a setlist (${MIN_SETLIST_ITEMS}-${MAX_SETLIST_ITEMS})`}
                darkMode={darkMode}
              >
                <Input
                  type="number"
                  min={MIN_SETLIST_ITEMS}
                  max={MAX_SETLIST_ITEMS}
                  {...getNumberPreferenceInputProps('fileHandling', 'maxSetlistFiles', {
                    min: MIN_SETLIST_ITEMS,
                    max: MAX_SETLIST_ITEMS,
                    fallbackValue: DEFAULT_SETLIST_ITEMS,
                    parse: 'int',
                  })}
                  className={numberFieldClass}
                />
              </SettingsRow>

              <SettingsRow
                label="Max File Size (MB)"
                description="Maximum size for lyrics files (larger files may slow down parsing)"
                darkMode={darkMode}
              >
                <Input
                  type="number"
                  min="1"
                  max="10"
                  step="0.5"
                  {...getNumberPreferenceInputProps('fileHandling', 'maxFileSize', {
                    min: 1,
                    max: 10,
                    fallbackValue: 2,
                    parse: 'float',
                  })}
                  className={numberFieldClass}
                />
              </SettingsRow>
            </SettingsGroup>

            {(preferences.fileHandling?.maxSetlistFiles ?? DEFAULT_SETLIST_ITEMS) > SETLIST_PERFORMANCE_WARNING_ITEMS && (
              <SettingsNotice tone="warning" darkMode={darkMode}>
                Large setlists may impact performance when loading or switching between songs.
              </SettingsNotice>
            )}
          </div>
        );

      case 'externalControl':
        return (
          <ExternalControlPreferencesSection
            darkMode={darkMode}
            handleMidiRefreshPorts={handleMidiRefreshPorts}
            handleMidiSelectPort={handleMidiSelectPort}
            handleMidiToggle={handleMidiToggle}
            handleOscFeedbackPortChange={handleOscFeedbackPortChange}
            handleOscFeedbackToggle={handleOscFeedbackToggle}
            handleOscAllowedSourcesChange={handleOscAllowedSourcesChange}
            handleOscPortChange={handleOscPortChange}
            handleOscRateLimitChange={handleOscRateLimitChange}
            handleOscRemoteAccessToggle={handleOscRemoteAccessToggle}
            handleOscToggle={handleOscToggle}
            getNumberPreferenceInputProps={getNumberPreferenceInputProps}
            inputClass={inputClass}
            labelClass={labelClass}
            midiRefreshing={midiRefreshing}
            midiStatus={midiStatus}
            mutedClass={mutedClass}
            onOpenMidiMappings={openMidiMappingsPage}
            oscStatus={oscStatus}
            preferenceFieldLabelClass={preferenceFieldLabelClass}
          />
        );
      case 'ndi':
        return (
          <NdiPreferencesSection
            companionRunning={companionRunning}
            companionStarting={companionStarting}
            companionReady={companionReady}
            companionBootstrapError={companionBootstrapError}
            darkMode={darkMode}
            downloadProgress={downloadProgress}
            handleNdiAutoLaunchToggle={handleNdiAutoLaunchToggle}
            handleNdiCancelDownload={handleNdiCancelDownload}
            handleNdiDownload={handleNdiDownload}
            handleNdiInstallFromZip={handleNdiInstallFromZip}
            handleNdiUpdate={handleNdiUpdate}
            inputClass={inputClass}
            isDownloading={isDownloading}
            labelClass={labelClass}
            mutedClass={mutedClass}
            ndiAutoLaunch={ndiAutoLaunch}
            ndiStatus={ndiStatus}
            ndiLastError={ndiLastError}
            ndiTelemetry={ndiTelemetry}
            ndiUpdateInfo={ndiUpdateInfo}
            ndiUpdating={ndiUpdating}
            onOpenTelemetry={openNdiTelemetryPage}
            preferenceFieldLabelClass={preferenceFieldLabelClass}
          />
        );
      case 'autoplay':
        // Helper to update both preferences file and store immediately
        const updateAutoplaySetting = (key, value) => {
          updatePreference('autoplay', key, value);
          // Also update the store immediately for runtime sync
          const currentSettings = useLyricsStore.getState().autoplaySettings;
          const storeKeyMap = {
            defaultInterval: 'interval',
            defaultLoop: 'loop',
            defaultStartFromFirst: 'startFromFirst',
            defaultSkipBlankLines: 'skipBlankLines'
          };
          const storeKey = storeKeyMap[key];
          if (storeKey) {
            useLyricsStore.getState().setAutoplaySettings({
              ...currentSettings,
              [storeKey]: value
            });
          }
        };

        return (
          <div className="space-y-8">
            <SettingsGroup title="Defaults" darkMode={darkMode}>
              <SettingsRow
                label="Default Interval (seconds)"
                description="Default time between automatic line transitions"
                darkMode={darkMode}
              >
                <Input
                  type="number"
                  min="1"
                  max="60"
                  {...getNumberPreferenceInputProps('autoplay', 'defaultInterval', {
                    min: 1,
                    max: 60,
                    fallbackValue: 5,
                    parse: 'int',
                  }, (value) => updateAutoplaySetting('defaultInterval', value))}
                  className={numberFieldClass}
                />
              </SettingsRow>

              <SettingsRow
                label="Loop at End"
                description="Return to first line after reaching the end"
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.autoplay?.defaultLoop ?? true}
                  onCheckedChange={(checked) => updateAutoplaySetting('defaultLoop', checked)}
                  size="small"
                  variant="control"
                />
              </SettingsRow>

              <SettingsRow
                label="Start from First Line"
                description="Begin autoplay and intelligent autoplay from the first line instead of the selected line"
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.autoplay?.defaultStartFromFirst ?? true}
                  onCheckedChange={(checked) => updateAutoplaySetting('defaultStartFromFirst', checked)}
                  size="small"
                  variant="control"
                />
              </SettingsRow>

              <SettingsRow
                label="Skip Blank Lines"
                description="Automatically skip empty lines during playback"
                darkMode={darkMode}
              >
                <Switch
                  checked={preferences.autoplay?.defaultSkipBlankLines ?? true}
                  onCheckedChange={(checked) => updateAutoplaySetting('defaultSkipBlankLines', checked)}
                  size="small"
                  variant="control"
                />
              </SettingsRow>
            </SettingsGroup>
          </div>
        );

      case 'advanced':
        return (
          <AdvancedPreferencesSection
            darkMode={darkMode}
            formatSecurityDate={formatSecurityDate}
            getNumberPreferenceInputProps={getNumberPreferenceInputProps}
            handleResetCategory={handleResetCategory}
            handleRestoreAllDefaults={handleRestoreAllDefaults}
            handleRotateSecurityTokenKey={handleRotateSecurityTokenKey}
            inputClass={inputClass}
            labelClass={labelClass}
            loadSecurityStatus={loadSecurityStatus}
            mutedClass={mutedClass}
            preferenceFieldLabelClass={preferenceFieldLabelClass}
            preferences={preferences}
            runtimeInfo={runtimeInfo}
            restoringAllDefaults={restoringAllDefaults}
            securityLoading={securityLoading}
            securityRotating={securityRotating}
            securityStatus={securityStatus}
            showModal={showModal}
            showToast={showToast}
            updatePreference={updatePreference}
            updatePreferenceGroup={updatePreferenceGroup}
          />
        );

      default:
        return null;
    }
  };

  return (
    <UserPreferencesLayout
      activeCategory={activeCategory}
      categories={CATEGORIES}
      companionRunning={companionRunning}
      companionStarting={companionStarting}
      contentDirection={contentDirection}
      contentKey={isDisplayTransitionsPage
        ? 'appearance-display-transitions'
        : (isPreviewPage
          ? 'appearance-preview'
          : (isSectionTagPhrasesPage
            ? 'parsing-section-tag-phrases'
            : (isCapitalizedWordsPage
              ? 'formatting-capitalized-words'
              : (isIndexedLyricsFoldersPage
                ? 'file-handling-indexed-folders'
                : (isMidiMappingsPage
                  ? 'external-control-midi-mappings'
                  : (isNdiTelemetryPage ? 'ndi-runtime-telemetry' : activeCategory))))))}
      darkMode={darkMode}
      handleNdiCheckForUpdate={handleNdiCheckForUpdate}
      handleNdiLaunch={handleNdiLaunch}
      handleNdiStop={handleNdiStop}
      handleNdiUninstall={handleNdiUninstall}
      labelClass={labelClass}
      lastSaved={indexedFolderPersistence.lastSaved || lastSaved}
      mutedClass={mutedClass}
      ndiCheckingUpdate={ndiCheckingUpdate}
      ndiStatus={ndiStatus}
      saveError={saveError || indexedFolderPersistence.saveError}
      saving={saving || indexedFolderPersistence.saving}
      setActiveCategory={handleCategoryChange}
      hideContentHeader={isDisplayTransitionsPage || isPreviewPage || isSectionTagPhrasesPage || isCapitalizedWordsPage || isIndexedLyricsFoldersPage || isMidiMappingsPage || isNdiTelemetryPage}
    >
      {renderCategoryContent()}
    </UserPreferencesLayout>
  );
};

export default UserPreferencesModal;
