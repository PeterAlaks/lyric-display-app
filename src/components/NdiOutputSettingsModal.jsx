/**
 * NdiOutputSettingsModal
 * Per-output NDI broadcast settings: enable/disable, source name, resolution, framerate.
 * Opened from the NDI button in OutputSettingsPanel and StageSettingsPanel.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { Cast, Info, Settings, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';
import useToast from '../hooks/useToast';
import useModal from '../hooks/useModal';
import useNdiStore from '../context/NdiStore';
import { formatOutputLabel } from '../utils/outputLabels';
import { getNdiOutputHealth } from '../../shared/productionReadiness';

const RESOLUTION_PRESETS = [
  { value: '720p', label: '720p (1280x720)' },
  { value: '1080p', label: '1080p (1920x1080)' },
  { value: '4k', label: '4K (3840x2160)' },
  { value: 'custom', label: 'Custom' },
];

const FULL_HD_PIXELS = 1920 * 1080;
const CUSTOM_WIDTH_RANGE = { min: 320, max: 7680, fallback: 1920 };
const CUSTOM_HEIGHT_RANGE = { min: 240, max: 4320, fallback: 1080 };

const clampDimension = (value, { min, max, fallback }) => {
  const numeric = parseInt(value, 10);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(min, Math.min(max, numeric));
};

// Commit text fields on blur/Enter instead of per keystroke: each committed
// change rebuilds the NDI source, which receivers see as a source swap.
const commitOnEnter = (event) => {
  if (event.key === 'Enter') event.currentTarget.blur();
};

const BADGE_STYLES = {
  live: { label: 'Live', dark: 'bg-green-900/40 text-green-400', light: 'bg-green-100 text-green-700', dot: 'bg-green-400 animate-pulse' },
  degraded: { label: 'Degraded', dark: 'bg-amber-900/40 text-amber-300', light: 'bg-amber-100 text-amber-800', dot: 'bg-amber-400' },
  down: { label: 'No Signal', dark: 'bg-red-900/40 text-red-300', light: 'bg-red-100 text-red-700', dot: 'bg-red-500' },
  pending: { label: 'Starting', dark: 'bg-gray-700 text-gray-300', light: 'bg-gray-100 text-gray-600', dot: 'bg-gray-400 animate-pulse' },
  off: { label: 'Off', dark: 'bg-gray-700 text-gray-400', light: 'bg-gray-100 text-gray-500', dot: 'bg-gray-400' },
};

const FRAMERATE_OPTIONS = [
  { value: 15, label: '15 fps' },
  { value: 24, label: '24 fps' },
  { value: 25, label: '25 fps' },
  { value: 30, label: '30 fps' },
  { value: 50, label: '50 fps' },
  { value: 60, label: '60 fps' },
];

const NdiOutputSettingsModal = ({ darkMode, outputKey, onClose }) => {
  const [settings, setSettings] = useState(null);
  const [drafts, setDrafts] = useState({ sourceName: '', customWidth: '', customHeight: '' });
  const companionRunning = useNdiStore((s) => s.companionRunning);
  const companionReady = useNdiStore((s) => s.companionReady);
  const telemetry = useNdiStore((s) => s.telemetry);
  const [loading, setLoading] = useState(true);
  const { showToast } = useToast();
  const { showModal } = useModal();

  const outputLabel = formatOutputLabel(outputKey);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const result = await window.electronAPI?.ndi?.getOutputSettings(outputKey);
        if (result?.settings) {
          setSettings(result.settings);
          setDrafts({
            sourceName: result.settings.sourceName || '',
            customWidth: String(result.settings.customWidth || CUSTOM_WIDTH_RANGE.fallback),
            customHeight: String(result.settings.customHeight || CUSTOM_HEIGHT_RANGE.fallback),
          });
        }
      } catch (error) {
        console.error('Failed to load NDI output settings:', error);
      } finally {
        setLoading(false);
      }
    };

    load();
  }, [outputKey]);

  const updateSetting = useCallback(async (key, value) => {
    setSettings((prev) => ({ ...prev, [key]: value }));

    try {
      switch (key) {
        case 'enabled':
          await window.electronAPI?.ndi?.setOutputEnabled(outputKey, value);
          break;
        case 'sourceName':
          await window.electronAPI?.ndi?.setSourceName(outputKey, value);
          break;
        case 'resolution':
          await window.electronAPI?.ndi?.setResolution(outputKey, value);
          break;
        case 'framerate':
          await window.electronAPI?.ndi?.setFramerate(outputKey, value);
          break;
      }
    } catch (error) {
      console.error(`Failed to update NDI setting ${key}:`, error);
      showToast({ title: 'Setting Failed', message: `Could not update ${key}.`, variant: 'error' });
    }
  }, [outputKey, showToast]);

  const commitSourceName = useCallback(() => {
    const trimmed = drafts.sourceName.replace(/\s+/g, ' ').trim();
    if (!trimmed) {
      setDrafts((prev) => ({ ...prev, sourceName: settings?.sourceName || '' }));
      return;
    }
    if (trimmed !== drafts.sourceName) {
      setDrafts((prev) => ({ ...prev, sourceName: trimmed }));
    }
    if (trimmed !== settings?.sourceName) {
      updateSetting('sourceName', trimmed);
    }
  }, [drafts.sourceName, settings?.sourceName, updateSetting]);

  const updateCustomResolution = useCallback(async (width, height) => {
    setSettings((prev) => ({
      ...prev,
      resolution: 'custom',
      customWidth: width,
      customHeight: height,
    }));

    try {
      await window.electronAPI?.ndi?.setCustomResolution(outputKey, width, height);
    } catch (error) {
      console.error('Failed to update custom resolution:', error);
      showToast({ title: 'Setting Failed', message: 'Could not update custom resolution.', variant: 'error' });
    }
  }, [outputKey, showToast]);

  const commitCustomResolution = useCallback(() => {
    const width = clampDimension(drafts.customWidth, CUSTOM_WIDTH_RANGE);
    const height = clampDimension(drafts.customHeight, CUSTOM_HEIGHT_RANGE);
    setDrafts((prev) => ({ ...prev, customWidth: String(width), customHeight: String(height) }));
    if (width !== settings?.customWidth || height !== settings?.customHeight) {
      updateCustomResolution(width, height);
    }
  }, [drafts.customHeight, drafts.customWidth, settings?.customHeight, settings?.customWidth, updateCustomResolution]);

  const handleOpenNdiPreferences = useCallback(() => {
    const openPreferences = () => showModal({
      title: 'Preferences',
      component: 'UserPreferences',
      variant: 'info',
      size: 'lg',
      customLayout: true,
      initialCategory: 'ndi',
      actions: []
    });

    if (onClose) {
      onClose();
      window.setTimeout(openPreferences, 240);
      return;
    }

    openPreferences();
  }, [onClose, showModal]);

  if (loading || !settings) {
    return (
      <div className="flex items-center justify-center h-50">
        <div className={`w-6 h-6 border-2 border-t-transparent rounded-full animate-spin ${darkMode ? 'border-gray-400' : 'border-gray-500'}`} />
      </div>
    );
  }

  const inputClass = darkMode ? 'bg-gray-700 border-gray-600 text-gray-200' : 'bg-white border-gray-300';
  const selectContentClass = darkMode ? 'bg-gray-700 border-gray-600 text-gray-200' : 'bg-white border-gray-300';
  const labelClass = darkMode ? 'text-gray-200' : 'text-gray-700';
  const mutedClass = darkMode ? 'text-gray-400' : 'text-gray-500';
  const isBroadcasting = settings.enabled && companionRunning && companionReady;
  const routeHealth = isBroadcasting ? getNdiOutputHealth({ outputId: outputKey, telemetry }) : null;
  const badgeKey = !isBroadcasting
    ? (settings.enabled && companionRunning ? 'pending' : 'off')
    : routeHealth.status === 'unknown' ? 'pending' : routeHealth.status;
  const badge = BADGE_STYLES[badgeKey];
  const renderPixels = settings.resolution === '4k'
    ? 3840 * 2160
    : settings.resolution === 'custom'
      ? (settings.customWidth || 0) * (settings.customHeight || 0)
      : 0;
  const isAboveFullHd = renderPixels > FULL_HD_PIXELS;
  const statusText = isBroadcasting
    ? routeHealth.status === 'live' || routeHealth.status === 'unknown'
      ? `Broadcasting as "${settings.sourceName}"`
      : `"${settings.sourceName}": ${routeHealth.reason}`
    : settings.enabled && companionRunning && !companionReady
      ? 'Enabled while companion is syncing'
      : settings.enabled && !companionRunning
        ? 'Enabled but companion is not running'
        : 'Not broadcasting';

  return (
    <div className="overflow-y-auto px-6 py-5" style={{ maxHeight: 'calc(100vh - 260px)' }}>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Cast className={`w-5 h-5 ${badgeKey === 'live' ? (darkMode ? 'text-green-400' : 'text-green-600') : (darkMode ? 'text-gray-500' : 'text-gray-400')}`} />
          <div className="min-w-0">
            <p className={`text-sm font-medium ${labelClass}`}>NDI Broadcast - {outputLabel}</p>
            <p className={`text-xs ${mutedClass}`}>{statusText}</p>
          </div>
          <span className={`ml-auto inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${darkMode ? badge.dark : badge.light}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
            {badge.label}
          </span>
        </div>

        <div className="flex items-center justify-between">
          <div>
            <label className={`text-sm font-medium ${labelClass}`}>Enable NDI Output</label>
            <p className={`text-xs ${mutedClass}`}>Broadcast this output as an NDI source</p>
          </div>
          <Switch
            checked={settings.enabled || false}
            onCheckedChange={(checked) => updateSetting('enabled', checked)}
            size="medium"
            variant="control"
          />
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 md:gap-6">
          <div className="space-y-2">
            <label className={`text-sm font-medium ${labelClass}`}>Source Name</label>
            <Input
              value={drafts.sourceName}
              onChange={(e) => setDrafts((prev) => ({ ...prev, sourceName: e.target.value }))}
              onBlur={commitSourceName}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setDrafts((prev) => ({ ...prev, sourceName: settings.sourceName || '' }));
                  return;
                }
                commitOnEnter(e);
              }}
              maxLength={96}
              placeholder={`LyricDisplay ${outputLabel}`}
              className={inputClass}
            />
            <p className={`text-xs ${mutedClass}`}>This name appears in NDI receivers (OBS, vMix, etc.). Changes apply when you press Enter or leave the field.</p>
          </div>

          <div className="space-y-4">
            <div className="space-y-2">
              <label className={`text-sm font-medium ${labelClass}`}>Resolution</label>
              <Select
                value={settings.resolution || '1080p'}
                onValueChange={(val) => updateSetting('resolution', val)}
              >
                <SelectTrigger className={inputClass}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className={selectContentClass}>
                  {RESOLUTION_PRESETS.map((preset) => (
                    <SelectItem key={preset.value} value={preset.value}>
                      {preset.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {settings.resolution === 'custom' && (
                <div className="flex gap-3 items-center mt-2">
                  <div className="flex-1">
                    <label className={`text-xs ${mutedClass} mb-1 block`}>Width</label>
                    <Input
                      type="number"
                      min={CUSTOM_WIDTH_RANGE.min}
                      max={CUSTOM_WIDTH_RANGE.max}
                      value={drafts.customWidth}
                      onChange={(e) => setDrafts((prev) => ({ ...prev, customWidth: e.target.value }))}
                      onBlur={commitCustomResolution}
                      onKeyDown={commitOnEnter}
                      className={inputClass}
                    />
                  </div>
                  <span className={`text-sm ${mutedClass} mt-5`}>x</span>
                  <div className="flex-1">
                    <label className={`text-xs ${mutedClass} mb-1 block`}>Height</label>
                    <Input
                      type="number"
                      min={CUSTOM_HEIGHT_RANGE.min}
                      max={CUSTOM_HEIGHT_RANGE.max}
                      value={drafts.customHeight}
                      onChange={(e) => setDrafts((prev) => ({ ...prev, customHeight: e.target.value }))}
                      onBlur={commitCustomResolution}
                      onKeyDown={commitOnEnter}
                      className={inputClass}
                    />
                  </div>
                </div>
              )}

              {isAboveFullHd && (
                <div className={`flex items-start gap-2 rounded-lg p-2.5 text-xs ${darkMode ? 'bg-blue-900/20 text-blue-200' : 'bg-blue-50 text-blue-800'}`}>
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    NDI outputs render on the CPU. Above 1080p, animated transitions and video backgrounds can drop well below the selected frame rate. 1080p is recommended; let your switcher scale it up.
                  </span>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <label className={`text-sm font-medium ${labelClass}`}>Framerate</label>
              <Select
                value={String(settings.framerate || 30)}
                onValueChange={(val) => updateSetting('framerate', parseInt(val, 10))}
              >
                <SelectTrigger className={inputClass}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className={selectContentClass}>
                  {FRAMERATE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={String(opt.value)}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className={`text-xs ${mutedClass}`}>Higher framerates use more CPU. 30fps is recommended for lyrics.</p>
            </div>
          </div>
        </div>

        {settings.enabled && !companionRunning && (
          <div className={`flex items-start gap-2 p-3 rounded-lg ${darkMode ? 'bg-yellow-900/20 border border-yellow-600/30' : 'bg-yellow-50 border border-yellow-200'}`}>
            <Zap className={`w-4 h-4 mt-0.5 shrink-0 ${darkMode ? 'text-yellow-400' : 'text-yellow-600'}`} />
            <div className="min-w-0 flex-1 space-y-2">
              <p className={`text-xs ${darkMode ? 'text-yellow-300' : 'text-yellow-700'}`}>
                The NDI companion is not running. Launch it from Preferences -&gt; NDI to start broadcasting.
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleOpenNdiPreferences}
                className={`h-8 rounded-lg px-3 text-xs ${darkMode
                  ? 'border-yellow-500/40 bg-yellow-500/10 text-yellow-200 hover:bg-yellow-500/20 hover:text-yellow-100'
                  : 'border-yellow-300 bg-white text-yellow-800 hover:bg-yellow-100 hover:text-yellow-900'
                  }`}
              >
                <Settings className="h-3.5 w-3.5" />
                Open NDI Preferences
              </Button>
            </div>
          </div>
        )}

        <div className="h-4" />
      </div>
    </div>
  );
};

export default NdiOutputSettingsModal;
