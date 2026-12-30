import React from 'react';
import { Check, Copy, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SettingsGroup, SettingsRow } from '@/components/ui/settings-group';

const fallbackInfo = {
  isDev: import.meta.env.MODE === 'development',
  dockFilePath: import.meta.env.MODE === 'development'
    ? 'D:\\path\\to\\lyric-display-app\\obs-dock.html'
    : 'C:\\Program Files\\LyricDisplay\\obs-dock.html',
  dockFileUrl: import.meta.env.MODE === 'development'
    ? 'file:///D:/path/to/lyric-display-app/obs-dock.html?mode=dev'
    : 'file:///C:/Program Files/LyricDisplay/obs-dock.html',
  headlessCommand: import.meta.env.MODE === 'development'
    ? 'npm run electron-dev:headless'
    : 'LyricDisplay.exe --headless --obs-dock',
};

function CopyRow({ label, description, value, displayValue = value, darkMode }) {
  const [copied, setCopied] = React.useState(false);

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value || '');
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = value || '';
        textarea.setAttribute('readonly', 'readonly');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch (error) {
      console.warn('Failed to copy LyricDisplay Dock value:', error);
    }
  };

  return (
    <SettingsRow label={label} description={description} layout="stacked" darkMode={darkMode}>
      <div className="flex items-start gap-2">
        <code className={`min-w-0 flex-1 break-all rounded-lg border px-3 py-2 text-[13px] leading-5 ${darkMode ? 'border-white/10 bg-white/4 text-gray-200' : 'border-black/10 bg-gray-50 text-gray-800'}`}>
          {displayValue}
        </code>
        <Button type="button" variant="outline" size="sm" onClick={handleCopy} className="h-9 shrink-0">
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </SettingsRow>
  );
}

function formatReadableUrl(value) {
  if (!value) return '';
  try {
    return decodeURI(value);
  } catch {
    return value;
  }
}

export default function ObsDockInfoModal({ darkMode }) {
  const [info, setInfo] = React.useState(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let active = true;

    const load = async () => {
      try {
        const result = await window.electronAPI?.obsDock?.getInfo?.();
        if (active) setInfo(result?.success === false ? fallbackInfo : (result || fallbackInfo));
      } catch (error) {
        console.warn('Failed to load LyricDisplay Dock setup info:', error);
        if (active) setInfo(fallbackInfo);
      } finally {
        if (active) setLoading(false);
      }
    };

    load();
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="flex min-h-55 items-center justify-center">
        <Loader2 className={`h-6 w-6 animate-spin ${darkMode ? 'text-gray-400' : 'text-gray-500'}`} />
      </div>
    );
  }

  const dockFileUrl = info?.dockFileUrl || info?.dockFilePath || '';
  const isWindowsPlatform = /win/i.test(`${navigator.platform || ''} ${navigator.userAgent || ''}`);
  const steps = [
    'In OBS, open Docks, then Custom Browser Docks.',
    'Add one dock and paste the address above.',
    info?.isDev
      ? 'Stop the normal development session, then run the command above.'
      : isWindowsPlatform
        ? 'Switch to Dock Mode here, or start LyricDisplay Dock Mode from the Start menu.'
        : 'Switch to Dock Mode from LyricDisplay.',
    'The controller opens in OBS by itself once Dock Mode is running.',
  ];

  return (
    <div className="space-y-5">
      <SettingsGroup darkMode={darkMode}>
        <CopyRow
          label="Dock address"
          description="Use this exact address. It stays the same when LyricDisplay updates."
          value={dockFileUrl}
          displayValue={formatReadableUrl(dockFileUrl)}
          darkMode={darkMode}
        />
        <CopyRow
          label={info?.isDev ? 'Development command' : 'Dock Mode command'}
          description={info?.isDev ? 'Run it from the app folder.' : 'Optional, for shortcuts and scripts.'}
          value={info?.headlessCommand}
          darkMode={darkMode}
        />
      </SettingsGroup>

      <SettingsGroup title="Set up in OBS" darkMode={darkMode}>
        <ol className={`list-decimal space-y-2 py-3 pl-9 pr-4 text-sm leading-5 ${darkMode ? 'text-gray-200' : 'text-gray-700'}`}>
          {steps.map((step) => <li key={step}>{step}</li>)}
        </ol>
      </SettingsGroup>
    </div>
  );
}
