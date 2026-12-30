import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import useIsPackagedApp from '../../hooks/useIsPackagedApp';
import { SettingsGroup, SettingsLinkRow, SettingsNotice, SettingsRow } from '@/components/ui/settings-group';

const CopyErrorButton = ({ darkMode, text }) => {
  const [copied, setCopied] = useState(false);
  const resetTimerRef = useRef(null);

  useEffect(() => () => {
    if (resetTimerRef.current) {
      window.clearTimeout(resetTimerRef.current);
    }
  }, []);

  const handleCopy = async () => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (resetTimerRef.current) {
        window.clearTimeout(resetTimerRef.current);
      }
      resetTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        resetTimerRef.current = null;
      }, 1800);
    } catch (error) {
      console.warn('Failed to copy NDI error message:', error);
      setCopied(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 ${copied
        ? (darkMode ? 'bg-green-500/15 text-green-300 focus-visible:ring-green-400/60' : 'bg-green-100 text-green-700 focus-visible:ring-green-500/50')
        : (darkMode ? 'text-current/70 hover:bg-white/10 hover:text-current focus-visible:ring-white/40' : 'text-current/65 hover:bg-black/5 hover:text-current focus-visible:ring-black/30')
        }`}
      title={copied ? 'Error copied' : 'Copy error message'}
      aria-label={copied ? 'NDI error message copied' : 'Copy NDI error message'}
    >
      {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
    </button>
  );
};

const NdiPreferencesSection = ({
  companionRunning,
  companionStarting,
  companionReady,
  companionBootstrapError,
  darkMode,
  downloadProgress,
  handleNdiAutoLaunchToggle,
  handleNdiCancelDownload,
  handleNdiDownload,
  handleNdiInstallFromZip,
  handleNdiUpdate,
  inputClass,
  isDownloading,
  labelClass,
  mutedClass,
  ndiAutoLaunch,
  ndiStatus,
  ndiLastError,
  ndiTelemetry,
  ndiUpdateInfo,
  ndiUpdating,
  onOpenTelemetry,
}) => {
  const isPackagedApp = useIsPackagedApp();
  const telemetryWarnings = Array.isArray(ndiTelemetry?.health?.warning_flags)
    ? ndiTelemetry.health.warning_flags.length
    : 0;
  const ndiLastErrorMessage = typeof ndiLastError === 'string'
    ? ndiLastError
    : (ndiLastError?.error || ndiLastError?.message || 'Unknown NDI Companion error');
  const ndiLastErrorMetadata = typeof ndiLastError === 'object' && ndiLastError
    ? [ndiLastError.stage, ndiLastError.code, ndiLastError.host].filter(Boolean).join(' · ')
    : '';
  const ndiLastErrorCopyText = [ndiLastErrorMessage, ndiLastErrorMetadata].filter(Boolean).join('\n');

  const statusDotClass = (tone) => ({
    green: 'bg-green-500',
    blue: 'bg-blue-500',
    amber: 'bg-amber-500',
    gray: darkMode ? 'bg-gray-500' : 'bg-gray-400',
  }[tone]);
  const statusItems = [
    { label: ndiStatus.installed ? 'Installed' : 'Not installed', tone: ndiStatus.installed ? 'green' : 'gray' },
    ...(ndiStatus.installed
      ? [{ label: companionStarting ? 'Starting' : companionRunning ? 'Running' : 'Stopped', tone: companionRunning ? 'blue' : 'gray' }]
      : []),
    ...(ndiStatus.installed && companionRunning
      ? [{ label: companionReady ? 'Ready' : 'Syncing', tone: companionReady ? 'green' : 'amber' }]
      : []),
  ];

  return (
    <div className="space-y-8">
      <p className={`text-[13px] leading-5 ${mutedClass}`}>
        The NDI companion broadcasts your lyric outputs as NDI video sources, allowing integration with OBS, vMix, and other NDI-compatible software.
      </p>

      {ndiStatus.installed && companionBootstrapError && (
        <SettingsNotice tone="warning" darkMode={darkMode} className="relative pr-11">
          {companionBootstrapError}
          <CopyErrorButton darkMode={darkMode} text={String(companionBootstrapError)} />
        </SettingsNotice>
      )}

      {ndiLastError && (
        <SettingsNotice tone="danger" darkMode={darkMode} className="relative pr-11">
          <p className="font-medium">The last NDI Companion operation failed.</p>
          <p className="mt-1 wrap-break-word">{ndiLastErrorMessage}</p>
          {ndiLastErrorMetadata && (
            <p className="mt-1 opacity-75">{ndiLastErrorMetadata}</p>
          )}
          <CopyErrorButton darkMode={darkMode} text={ndiLastErrorCopyText} />
        </SettingsNotice>
      )}

      <SettingsGroup title="Companion" darkMode={darkMode}>
        <SettingsRow
          label="Status"
          description={ndiStatus.installed && ndiStatus.version ? `Version ${ndiStatus.version}` : null}
          darkMode={darkMode}
        >
          <div className="flex items-center gap-3 text-[13px]">
            {statusItems.map((item) => (
              <span key={item.label} className={`inline-flex items-center gap-1.5 font-medium ${labelClass}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass(item.tone)}`} aria-hidden />
                {item.label}
              </span>
            ))}
          </div>
        </SettingsRow>

        {ndiStatus.installed && ndiUpdateInfo?.updateAvailable && (
          <SettingsRow
            label={`Update available: v${ndiUpdateInfo.latestVersion}`}
            description={`You have v${ndiUpdateInfo.currentVersion}`}
            darkMode={darkMode}
          >
            <Button
              size="sm"
              onClick={handleNdiUpdate}
              disabled={ndiUpdating || isDownloading}
              className="bg-blue-600 text-white hover:bg-blue-700"
            >
              {ndiUpdating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              Update
            </Button>
          </SettingsRow>
        )}

        {(ndiUpdating || isDownloading) && downloadProgress && (
          <div className="space-y-2 px-4 py-3">
            <div className={`h-1.5 w-full overflow-hidden rounded-full ${darkMode ? 'bg-white/10' : 'bg-gray-200'}`}>
              <div
                className={`h-full rounded-full transition-all duration-300 ${downloadProgress.status === 'extracting' ? 'bg-amber-500' : 'bg-blue-500'}`}
                style={{ width: `${downloadProgress.percent || 0}%` }}
              />
            </div>
            <div className="flex items-center justify-between">
              <p className={`text-xs ${mutedClass}`}>
                {{
                  downloading: 'Downloading',
                  copying: 'Preparing local ZIP',
                  verifying: 'Verifying integrity',
                  extracting: 'Extracting',
                }[downloadProgress.status] || 'Preparing'}… {downloadProgress.percent || 0}%
              </p>
              <Button
                size="sm"
                variant="ghost"
                onClick={handleNdiCancelDownload}
                className="h-7 px-2 text-xs"
              >
                <X className="h-3 w-3" />
                Cancel
              </Button>
            </div>
          </div>
        )}

        {!ndiStatus.installed ? (
          <SettingsRow
            label="Download NDI Companion"
            description="Required to broadcast your lyric outputs as NDI video sources."
            darkMode={darkMode}
          >
            <Button
              size="sm"
              onClick={handleNdiDownload}
              disabled={isDownloading}
              className="bg-blue-600 text-white hover:bg-blue-700"
            >
              {isDownloading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              {isDownloading ? 'Downloading…' : 'Download'}
            </Button>
          </SettingsRow>
        ) : (
          <>
            <SettingsRow
              label="Start with LyricDisplay"
              description="Launch NDI companion when LyricDisplay opens"
              darkMode={darkMode}
            >
              <Switch
                checked={ndiAutoLaunch}
                onCheckedChange={handleNdiAutoLaunchToggle}
                size="small"
                variant="control"
              />
            </SettingsRow>

            <SettingsLinkRow
              label="Runtime Telemetry"
              description="View render timing, frame delivery, and NDI health"
              meta={!companionRunning ? 'Stopped' : telemetryWarnings > 0 ? `${telemetryWarnings} warning${telemetryWarnings === 1 ? '' : 's'}` : null}
              onClick={onOpenTelemetry}
              ariaLabel="View NDI runtime telemetry"
              darkMode={darkMode}
            />

            <SettingsRow
              label="Install Location"
              description={isPackagedApp
                ? 'Microsoft Store builds may map this logical AppData path to Windows-managed private package storage.'
                : null}
              layout="stacked"
              darkMode={darkMode}
            >
              <Input
                value={ndiStatus.installPath || ''}
                readOnly
                className={`${inputClass} cursor-default font-mono text-xs opacity-80 md:text-xs`}
              />
            </SettingsRow>
          </>
        )}

        {isPackagedApp && (
          <SettingsRow
            label={ndiStatus.installed ? 'Install or Update from ZIP' : 'Install from ZIP'}
            description="Select the latest official platform ZIP from the LyricDisplay NDI GitHub release."
            darkMode={darkMode}
          >
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleNdiInstallFromZip}
              disabled={isDownloading || ndiUpdating}
            >
              Choose ZIP…
            </Button>
          </SettingsRow>
        )}
      </SettingsGroup>

      <p className={`text-xs leading-5 ${darkMode ? 'text-gray-500' : 'text-gray-400'}`}>
        NDI is a registered trademark of Vizrt NDI AB. This application is not affiliated with or endorsed by Vizrt NDI AB. Learn more at{' '}
        <a
          href="https://ndi.video"
          target="_blank"
          rel="noopener noreferrer"
          className={`underline hover:no-underline ${darkMode ? 'text-gray-400 hover:text-gray-300' : 'text-gray-500 hover:text-gray-600'}`}
        >
          ndi.video
        </a>.
      </p>
    </div>
  );
};

export default NdiPreferencesSection;
