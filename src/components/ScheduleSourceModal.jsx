import React from 'react';
import { CloudDownload } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { ModalActionButton, ModalFooter } from '@/components/modal/modalActions';

const describeCheck = (result) => {
  if (!result) return null;
  if (result.status === 'ok') {
    const count = result.schedule?.items?.length || 0;
    return { tone: 'ok', text: `Connected. Today: ${result.schedule?.title} (${count} ${count === 1 ? 'item' : 'items'}).` };
  }
  if (result.status === 'none') return { tone: 'ok', text: 'Connected. No schedule for today yet.' };
  return { tone: 'error', text: result.message || 'The schedule source could not be checked.' };
};

/**
 * Where Timer Control looks for today's schedule: an address that returns a
 * .ldsch document, and the access token it needs. The token is stored in the
 * system credential store and never shown again.
 */
export default function ScheduleSourceModal({ darkMode = false, onSaved, onClose }) {
  const api = typeof window !== 'undefined' ? window.electronAPI?.scheduleImport : null;
  const [url, setUrl] = React.useState('');
  const [token, setToken] = React.useState('');
  const [hasToken, setHasToken] = React.useState(false);
  const [configured, setConfigured] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [check, setCheck] = React.useState(null);
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    let cancelled = false;
    api?.getSource?.().then((source) => {
      if (cancelled || !source) return;
      setUrl(source.url || '');
      setHasToken(Boolean(source.hasToken));
      setConfigured(Boolean(source.url));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [api]);

  const inputClass = darkMode
    ? 'h-9 border-slate-700 bg-slate-950/55 text-xs text-slate-100 placeholder:text-slate-500'
    : 'h-9 border-slate-300 bg-white text-xs text-slate-900 placeholder:text-slate-400';
  const labelClass = `block text-[11px] font-semibold tracking-wide ${darkMode ? 'text-slate-300' : 'text-slate-600'}`;

  const run = async (task) => {
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (taskError) {
      setError(taskError?.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleTest = () => run(async () => {
    setCheck(null);
    setCheck(await api.checkSource({ url: url.trim(), token: token.trim() }));
  });

  const handleSave = () => run(async () => {
    const result = await api.setSource({ url: url.trim(), token: token.trim() });
    if (!result?.success) throw new Error(result?.error || 'The schedule source could not be saved');
    onSaved?.(result);
    onClose?.({ action: 'saved' });
  });

  const handleRemove = () => run(async () => {
    await api.clearSource();
    onSaved?.(null);
    onClose?.({ action: 'removed' });
  });

  const checkMessage = describeCheck(check);
  const actionCount = configured ? 3 : 2;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-4 overflow-y-auto px-6 py-5 text-sm leading-relaxed text-gray-500 dark:text-gray-300">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600 ring-1 ring-blue-100 dark:bg-blue-500/10 dark:text-blue-300 dark:ring-blue-400/20">
            <CloudDownload className="h-5 w-5" aria-hidden />
          </div>
          <p className="text-xs">
            Timer Control checks this address for today&apos;s schedule and asks before loading it.
          </p>
        </div>

        <label className="block space-y-1.5">
          <span className={labelClass}>Address</span>
          <Input
            value={url}
            onChange={(event) => { setUrl(event.target.value); setCheck(null); }}
            placeholder="https://example.org/api/lyricdisplay/schedule"
            className={inputClass}
            spellCheck={false}
            autoFocus
          />
        </label>
        <label className="block space-y-1.5">
          <span className={labelClass}>Access token</span>
          <Input
            type="password"
            value={token}
            onChange={(event) => { setToken(event.target.value); setCheck(null); }}
            placeholder={hasToken ? 'Saved (leave blank to keep it)' : 'Paste the access token'}
            className={inputClass}
            autoComplete="off"
            spellCheck={false}
          />
        </label>

        {checkMessage && (
          <p role="status" className={`text-xs ${checkMessage.tone === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
            {checkMessage.text}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>
        )}
      </div>

      <ModalFooter darkMode={darkMode}>
        {configured && (
          <ModalActionButton
            type="button"
            action={{ label: 'Remove', variant: 'destructive' }}
            actionIndex={0}
            actionCount={actionCount}
            darkMode={darkMode}
            disabled={busy}
            onClick={handleRemove}
          >
            Remove
          </ModalActionButton>
        )}
        <ModalActionButton
          type="button"
          action={{ label: 'Test', variant: 'secondary' }}
          actionIndex={actionCount - 2}
          actionCount={actionCount}
          darkMode={darkMode}
          disabled={busy || !url.trim()}
          onClick={handleTest}
        >
          {busy && !check ? 'Checking…' : 'Test'}
        </ModalActionButton>
        <ModalActionButton
          type="button"
          action={{ label: 'Save', variant: 'default' }}
          actionIndex={actionCount - 1}
          actionCount={actionCount}
          darkMode={darkMode}
          disabled={busy || !url.trim() || (!token.trim() && !hasToken)}
          onClick={handleSave}
        >
          Save
        </ModalActionButton>
      </ModalFooter>
    </div>
  );
}
