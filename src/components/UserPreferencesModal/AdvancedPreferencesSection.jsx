import { useEffect, useState } from 'react';
import { FileText, Info, Loader2, Play, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import useIsPackagedApp from '../../hooks/useIsPackagedApp';
import { SettingsGroup, SettingsNotice, SettingsRow } from '@/components/ui/settings-group';
import { setDebugLogging } from '../../utils/logger';
import { confirmAndLaunchHeadlessMode, createLyricDisplayDockSetupActions } from '../../utils/lyricDisplayDock';

const AdvancedPreferencesSection = ({
  darkMode,
  formatSecurityDate,
  getNumberPreferenceInputProps,
  handleResetCategory,
  handleRestoreAllDefaults,
  handleRotateSecurityTokenKey,
  inputClass,
  labelClass,
  loadSecurityStatus,
  mutedClass,
  preferences,
  runtimeInfo,
  restoringAllDefaults,
  securityLoading,
  securityRotating,
  securityStatus,
  showModal,
  showToast,
  updatePreference,
  updatePreferenceGroup,
}) => {
  const isDevMode = import.meta.env.MODE === 'development';
  const isPackagedApp = useIsPackagedApp();
  const [obsDockStartup, setObsDockStartup] = useState(null);
  const [obsDockStartupSaving, setObsDockStartupSaving] = useState(false);
  const [clearingSystemLogs, setClearingSystemLogs] = useState(false);
  const [resettingApp, setResettingApp] = useState(false);
  const configuredServerPort = preferences.advanced?.serverPort ?? 4000;
  const runningServerPort = runtimeInfo?.backendPort ?? 4000;
  const serverPortPendingRestart = isPackagedApp
    && runtimeInfo?.pendingRestart === true
    && Number(runtimeInfo?.configuredPort) === Number(configuredServerPort);

  const restartApp = async () => {
    const result = await window.electronAPI?.restartApp?.();
    if (result?.success === false) {
      showToast?.({
        title: 'Restart Failed',
        message: result.error || 'LyricDisplay could not restart. Your port change is still saved.',
        variant: 'error',
      });
    }
  };

  const loadObsDockStartup = async () => {
    if (!window.electronAPI?.obsDockStartup?.get) return;
    const status = await window.electronAPI.obsDockStartup.get();
    setObsDockStartup(status);
  };

  useEffect(() => {
    loadObsDockStartup().catch((error) => {
      console.warn('Failed to load LyricDisplay Dock startup status:', error);
    });
  }, []);

  const handleObsDockStartupToggle = async (checked) => {
    if (!window.electronAPI?.obsDockStartup?.set) return;

    setObsDockStartupSaving(true);
    try {
      const status = await window.electronAPI.obsDockStartup.set(checked);
      setObsDockStartup(status);
      showToast?.({
        title: checked ? 'Dock Mode Will Start at Sign-In' : 'Dock Mode Sign-In Start Disabled',
        message: checked
          ? 'LyricDisplay Dock will be ready after you sign in, without opening the desktop window.'
          : 'LyricDisplay Dock will no longer start automatically when you sign in.',
        variant: status?.success === false ? 'error' : 'success',
      });
    } catch (error) {
      showToast?.({
        title: 'Startup Setting Failed',
        message: error.message || 'Could not update Start at Sign-In for LyricDisplay Dock.',
        variant: 'error',
      });
    } finally {
      setObsDockStartupSaving(false);
    }
  };

  const handleLaunchHeadlessMode = () => confirmAndLaunchHeadlessMode({ showModal, showToast });

  const openObsDockInfo = () => {
    showModal?.({
      title: 'LyricDisplay Dock Setup',
      headerDescription: 'Copy the OBS dock URL and review Dock Mode startup options',
      component: 'ObsDockInfo',
      variant: 'info',
      size: 'lg',
      scrollBehavior: 'scroll',
      actions: isDevMode
        ? [{ label: 'Close', variant: 'outline' }]
        : createLyricDisplayDockSetupActions(handleLaunchHeadlessMode),
    });
  };

  const handleClearSystemLogs = async () => {
    const confirmation = await showModal?.({
      title: 'Clear All System Logs?',
      description: 'This permanently deletes all troubleshooting logs stored in LyricDisplay’s user-data logs folder.',
      body: 'The current session will continue with a fresh, empty log. This action cannot be undone.',
      variant: 'warning',
      size: 'sm',
      actions: [
        { label: 'Cancel', value: 'cancel', variant: 'outline' },
        { label: 'Clear Logs', value: 'clear', variant: 'destructive' },
      ],
    });

    if (confirmation !== 'clear') return;
    if (!window.electronAPI?.clearSystemLogs) {
      showToast?.({
        title: 'Log Cleanup Unavailable',
        message: 'This build does not expose system log cleanup.',
        variant: 'error',
      });
      return;
    }

    setClearingSystemLogs(true);
    try {
      const result = await window.electronAPI.clearSystemLogs();
      if (!result?.success) {
        throw new Error(result?.error || 'Could not clear the system logs.');
      }
      showToast?.({
        title: 'System Logs Cleared',
        message: 'All saved system logs were removed. A fresh session log is now active.',
        variant: 'success',
      });
    } catch (error) {
      showToast?.({
        title: 'Log Cleanup Failed',
        message: error?.message || 'Could not clear the system logs.',
        variant: 'error',
      });
    } finally {
      setClearingSystemLogs(false);
    }
  };

  const handleResetApp = async () => {
    const confirmation = await showModal?.({
      title: 'Reset LyricDisplay?',
      description: 'This permanently deletes the entire LyricDisplay user-data folder.',
      body: 'All preferences, templates, indexes, cached data, local app content, and logs will be removed. Lyric files and other documents stored outside the user-data folder will not be deleted. LyricDisplay will restart as a fresh installation. This action cannot be undone.',
      variant: 'warning',
      size: 'sm',
      dismissible: false,
      actions: [
        { label: 'Cancel', value: 'cancel', variant: 'outline', autoFocus: true },
        { label: 'Reset and Restart', value: 'reset', variant: 'destructive' },
      ],
    });

    if (confirmation !== 'reset') return;
    if (!window.electronAPI?.resetAppData) {
      showToast?.({
        title: 'App Reset Unavailable',
        message: 'This build does not expose app-data reset.',
        variant: 'error',
      });
      return;
    }

    setResettingApp(true);
    try {
      const result = await window.electronAPI.resetAppData();
      if (!result?.success) {
        throw new Error(result?.error || 'Could not prepare the app reset.');
      }
    } catch (error) {
      setResettingApp(false);
      showToast?.({
        title: 'App Reset Failed',
        message: error?.message || 'Could not reset LyricDisplay.',
        variant: 'error',
      });
    }
  };

  const securityKnown = Boolean(securityStatus) && !securityStatus.error && securityStatus.exists;
  const securityBadgeClass = !securityKnown
    ? (darkMode ? 'bg-white/[0.06] text-gray-300' : 'bg-gray-100 text-gray-600')
    : securityStatus.needsRotation
      ? (darkMode ? 'bg-amber-400/10 text-amber-200' : 'bg-amber-50 text-amber-700')
      : (darkMode ? 'bg-green-400/10 text-green-300' : 'bg-green-50 text-green-700');
  const securityBadgeLabel = securityLoading ? 'Checking' : !securityKnown ? 'Unknown' : securityStatus.needsRotation ? 'Rotation due' : 'Healthy';
  const numberFieldClass = `w-32 ${inputClass}`;
  const securityDetails = [
    { label: 'Last rotated', value: formatSecurityDate(securityStatus?.lastRotated) },
    {
      label: 'Age',
      value: Number.isFinite(securityStatus?.daysSinceRotation)
        ? `${securityStatus.daysSinceRotation} days of ${securityStatus.rotationMaxAgeDays || 180}`
        : 'Not available',
    },
    {
      label: 'Grace period',
      value: securityStatus?.graceActive ? `Active until ${formatSecurityDate(securityStatus.previousSecretExpiry)}` : 'Inactive',
    },
    { label: 'Storage', value: securityStatus?.storageBackend || 'Not available' },
  ];

  return (
    <div className="space-y-8">
      <SettingsNotice darkMode={darkMode}>
        These settings are for advanced users. Changing them may affect application stability.
      </SettingsNotice>

      {isPackagedApp && (
        <SettingsGroup title="Privacy" darkMode={darkMode}>
          <SettingsRow
            label="Share minimal app activity"
            description="Share a random installation ID, platform, app version, and successful launch or update events for analytics."
            darkMode={darkMode}
          >
            <Switch
              checked={preferences.advanced?.shareAnonymousUsageData ?? false}
              onCheckedChange={(checked) => updatePreferenceGroup('advanced', {
                shareAnonymousUsageData: checked,
                telemetryConsentDecided: true,
              })}
              size="small"
              variant="control"
            />
          </SettingsRow>
        </SettingsGroup>
      )}

      <SettingsGroup title="Server and connection" darkMode={darkMode}>
        <SettingsRow
          label="Production Server Port"
          description={serverPortPendingRestart ? (
            <span className={darkMode ? 'text-amber-300' : 'text-amber-700'}>
              Port {configuredServerPort} is saved, but LyricDisplay is still using port {runningServerPort}.{' '}
              <button
                type="button"
                className="font-medium underline underline-offset-2 hover:no-underline"
                onClick={restartApp}
              >
                Restart now
              </button>
            </span>
          ) : (isPackagedApp
            ? 'Port 4000 is the default. Changes apply to every LyricDisplay URL after restart.'
            : 'Production port changes are disabled in Electron development.')}
          disabled={!isPackagedApp}
          darkMode={darkMode}
        >
          <Input
            type="number"
            min="1024"
            max="65535"
            {...getNumberPreferenceInputProps('advanced', 'serverPort', {
              min: 1024,
              max: 65535,
              fallbackValue: 4000,
              parse: 'int',
              persistOnBlurOnly: true,
            })}
            className={numberFieldClass}
            disabled={!isPackagedApp}
          />
        </SettingsRow>

        <SettingsRow label="Connection Timeout (ms)" description="How long a connection attempt waits before it fails" darkMode={darkMode}>
          <Input
            type="number"
            min="5000"
            max="60000"
            step="1000"
            {...getNumberPreferenceInputProps('advanced', 'connectionTimeout', {
              min: 5000,
              max: 60000,
              fallbackValue: 10000,
              parse: 'int',
            })}
            className={numberFieldClass}
          />
        </SettingsRow>

        <SettingsRow label="Heartbeat Interval (ms)" description="How often connected controllers confirm they are still reachable" darkMode={darkMode}>
          <Input
            type="number"
            min="10000"
            max="120000"
            step="5000"
            {...getNumberPreferenceInputProps('advanced', 'heartbeatInterval', {
              min: 10000,
              max: 120000,
              fallbackValue: 30000,
              parse: 'int',
            })}
            className={numberFieldClass}
          />
        </SettingsRow>

        <SettingsRow
          label="Connection Attempts per Retry Cycle"
          description="After each cycle, LyricDisplay waits briefly and continues retrying so long outages recover automatically."
          darkMode={darkMode}
        >
          <Input
            type="number"
            min="3"
            max="20"
            {...getNumberPreferenceInputProps('advanced', 'maxConnectionAttempts', {
              min: 3,
              max: 20,
              fallbackValue: 10,
              parse: 'int',
            })}
            className={numberFieldClass}
          />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup
        title={(
          <span className="inline-flex items-center gap-2">
            LyricDisplay Dock
            <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium leading-none ${darkMode ? 'bg-white/[0.08] text-gray-300' : 'bg-gray-100 text-gray-600'}`}>
              Beta
            </span>
          </span>
        )}
        footer={isDevMode ? 'In development, start Dock Mode with npm run electron-dev:headless from the app folder.' : null}
        darkMode={darkMode}
      >
        <SettingsRow
          label="Dock Mode"
          description="Control LyricDisplay from an OBS dock while it runs quietly in the background."
          darkMode={darkMode}
        >
          <Button type="button" variant="outline" size="sm" onClick={openObsDockInfo}>
            <Info className="h-4 w-4" />
            Setup
          </Button>
          {!isDevMode && (
            <Button type="button" variant="outline" size="sm" onClick={handleLaunchHeadlessMode}>
              <Play className="h-4 w-4" />
              Switch to Dock
            </Button>
          )}
        </SettingsRow>

        {!isDevMode && (
          <SettingsRow
            label="Start at Sign In"
            description={obsDockStartup?.success === false ? (
              <span className={darkMode ? 'text-red-300' : 'text-red-600'}>
                {obsDockStartup.error || 'Startup registration is not available on this system.'}
              </span>
            ) : 'Make LyricDisplay Dock ready automatically after you sign in.'}
            darkMode={darkMode}
          >
            {obsDockStartupSaving && <Loader2 className={`h-4 w-4 animate-spin ${mutedClass}`} />}
            <Switch
              checked={obsDockStartup?.enabled ?? false}
              disabled={obsDockStartupSaving || obsDockStartup?.supported === false}
              onCheckedChange={handleObsDockStartupToggle}
              size="small"
              variant="control"
            />
          </SettingsRow>
        )}
      </SettingsGroup>

      <SettingsGroup title="Security" darkMode={darkMode}>
        <SettingsRow
          label={(
            <span className="inline-flex items-center gap-2">
              Security Token Key
              <span className={`rounded px-1.5 py-0.5 text-xs font-medium leading-none ${securityBadgeClass}`}>
                {securityBadgeLabel}
              </span>
            </span>
          )}
          description="Used by this app to sign local authentication tokens. Stale keys rotate automatically on startup."
          darkMode={darkMode}
        >
          <Button
            variant="outline"
            size="sm"
            onClick={loadSecurityStatus}
            disabled={securityLoading || securityRotating}
          >
            {securityLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            Refresh
          </Button>
        </SettingsRow>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 px-4 py-3 text-[13px]">
          {securityDetails.map((detail) => (
            <div key={detail.label} className="min-w-0">
              <dt className={mutedClass}>{detail.label}</dt>
              <dd className={`mt-0.5 truncate font-medium ${labelClass}`}>{detail.value}</dd>
            </div>
          ))}
          {securityStatus?.error && (
            <p className={`col-span-2 ${darkMode ? 'text-red-300' : 'text-red-600'}`}>
              {securityStatus.error}
            </p>
          )}
        </dl>

        <SettingsRow
          label="Rotate Key"
          description="Issue a new signing key and restart. Connected controllers will need to sign in again."
          darkMode={darkMode}
        >
          <Button
            variant="outline"
            size="sm"
            onClick={handleRotateSecurityTokenKey}
            disabled={securityLoading || securityRotating}
          >
            {securityRotating ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
            Rotate and Restart
          </Button>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="Diagnostics" darkMode={darkMode}>
        <SettingsRow
          label="Operator Action Log"
          description="Review recent line, setlist, output, stage, safety, and remote controller actions."
          darkMode={darkMode}
        >
          <Button
            variant="outline"
            size="sm"
            onClick={() => showModal?.({
              title: 'Operator Action Log',
              headerDescription: 'Review recent live-control actions and export a text copy',
              component: 'OperatorActionLog',
              variant: 'info',
              size: 'lg',
              customLayout: true,
              actions: [{ label: 'Close', variant: 'outline' }],
            })}
          >
            <FileText className="h-4 w-4" />
            View Log
          </Button>
        </SettingsRow>

        <SettingsRow label="Debug Logging" description="Enable verbose logging for troubleshooting" darkMode={darkMode}>
          <Switch
            checked={preferences.advanced?.enableDebugLogging ?? false}
            onCheckedChange={(checked) => {
              updatePreference('advanced', 'enableDebugLogging', checked);
              setDebugLogging(checked);
            }}
            size="small"
            variant="control"
          />
        </SettingsRow>

        <SettingsRow
          label="Disable Hardware Acceleration"
          description="Force rendering on the CPU instead of the GPU (requires restart)"
          darkMode={darkMode}
        >
          <Switch
            checked={preferences.advanced?.disableHardwareAcceleration ?? false}
            onCheckedChange={(checked) => {
              updatePreference('advanced', 'disableHardwareAcceleration', checked);
              showToast({
                title: 'Restart Required',
                message: 'Changes to hardware acceleration require restarting the app.',
                variant: 'info',
                actions: [
                  {
                    label: 'Restart',
                    onClick: () => {
                      if (window.electronAPI?.restartApp) {
                        window.electronAPI.restartApp();
                      }
                    }
                  }
                ]
              });
            }}
            size="small"
            variant="control"
          />
        </SettingsRow>

        <SettingsRow
          label="Clear All System Logs"
          description="Delete troubleshooting logs stored in the user-data logs folder"
          darkMode={darkMode}
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleClearSystemLogs}
            disabled={clearingSystemLogs}
          >
            {clearingSystemLogs
              ? <Loader2 className="h-4 w-4 animate-spin" />
              : <Trash2 className="h-4 w-4" />}
            Clear Logs
          </Button>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="Reset" darkMode={darkMode}>
        <SettingsRow
          label="Reset Advanced Settings"
          description="Return only the settings on this page to their defaults"
          darkMode={darkMode}
        >
          <Button
            variant="outline"
            size="sm"
            onClick={() => handleResetCategory('advanced')}
            disabled={restoringAllDefaults}
          >
            <RotateCcw className="h-4 w-4" />
            Reset
          </Button>
        </SettingsRow>

        <SettingsRow
          label="Restore All Default Settings"
          description="Reset every User Preferences category without deleting your lyrics or indexed folders"
          darkMode={darkMode}
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRestoreAllDefaults}
            disabled={restoringAllDefaults}
          >
            {restoringAllDefaults
              ? <Loader2 className="h-4 w-4 animate-spin" />
              : <RotateCcw className="h-4 w-4" />}
            {restoringAllDefaults ? 'Restoring…' : 'Restore Defaults'}
          </Button>
        </SettingsRow>

        <SettingsRow
          label={<span className={darkMode ? 'text-red-300' : 'text-red-700'}>Reset App</span>}
          description="Delete the entire user-data folder and restart LyricDisplay as a fresh installation"
          darkMode={darkMode}
        >
          <Button
            type="button"
            variant="destructiveOutline"
            size="sm"
            onClick={handleResetApp}
            disabled={resettingApp}
          >
            {resettingApp
              ? <Loader2 className="h-4 w-4 animate-spin" />
              : <Trash2 className="h-4 w-4" />}
            {resettingApp ? 'Resetting…' : 'Reset App'}
          </Button>
        </SettingsRow>
      </SettingsGroup>
    </div>
  );
};

export default AdvancedPreferencesSection;
