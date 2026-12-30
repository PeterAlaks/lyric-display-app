import React from 'react';
import { CloudDownload } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { ModalActionButton, ModalFooter } from '@/components/modal/modalActions';
import { describeScheduleSourceCheck } from '../../shared/scheduleUtils.js';
import { getFormattingLocale } from '../lib/i18n';

const formatCheckTime = (timestamp) => new Intl.DateTimeFormat(getFormattingLocale(), { hour: 'numeric', minute: '2-digit' }).format(new Date(timestamp));

const describeTest = (result) => {
  if (!result) return null;
  if (result.status === 'ok') {
    const count = result.schedule?.items?.length || 0;
    return { tone: 'ok', text: `Connected. Today: ${result.schedule?.title} (${count} ${count === 1 ? 'item' : 'items'}).` };
  }
  if (result.status === 'none') return { tone: 'ok', text: 'Connected. Nothing published for today yet.' };
  if (result.status === 'unauthorized') return { tone: 'error', text: 'The access token was refused. Check it was copied in full, or make a new one.' };
  if (result.status === 'offline') return { tone: 'warn', text: 'Couldn’t reach the address. Check the internet connection and the address.' };
  return { tone: 'warn', text: result.message || 'The schedule source could not be checked.' };
};

const TONE_CLASSES = {
  ok: 'text-emerald-600 dark:text-emerald-400',
  warn: 'text-amber-600 dark:text-amber-400',
  error: 'text-rose-600 dark:text-rose-400',
};
const toneClass = (tone) => TONE_CLASSES[tone] || 'text-gray-500 dark:text-gray-400';

/**
 * Where Timer Control looks for today's schedule: an address that returns a
 * .ldsch document, and the access token it needs. The token is stored in the
 * system credential store and never shown again. Saving checks the details
 * first; once saved, Check now fetches and offers the schedule straight away.
 */
export default function ScheduleSourceModal({ darkMode = false, onSaved, onRemoved, onCheckNow, onClose }) {
  const api = typeof window !== 'undefined' ? window.electronAPI?.scheduleImport : null;
  const [savedUrl, setSavedUrl] = React.useState('');
  const [url, setUrl] = React.useState('');
  const [token, setToken] = React.useState('');
  const [hasToken, setHasToken] = React.useState(false);
  const [lastCheck, setLastCheck] = React.useState(null);
  const [busy, setBusy] = React.useState('');
  const [test, setTest] = React.useState(null);
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    let cancelled = false;
    api?.getSource?.().then((source) => {
      if (cancelled || !source) return;
      setSavedUrl(source.url || '');
      setUrl(source.url || '');
      setHasToken(Boolean(source.hasToken));
      setLastCheck(source.lastCheck || null);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [api]);

  const configured = Boolean(savedUrl);
  const edited = url.trim() !== savedUrl || Boolean(token.trim());
  const canKeepToken = hasToken && url.trim() === savedUrl;

  const inputClass = darkMode
    ? 'h-9 border-slate-700 bg-slate-950/55 text-xs text-slate-100 placeholder:text-slate-500'
    : 'h-9 border-slate-300 bg-white text-xs text-slate-900 placeholder:text-slate-400';
  const labelClass = `block text-xs font-semibold tracking-wide ${darkMode ? 'text-slate-300' : 'text-slate-600'}`;

  const run = async (name, task) => {
    setBusy(name);
    setError('');
    try {
      await task();
    } catch (taskError) {
      setError(taskError?.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy('');
    }
  };

  const handleTest = () => run('test', async () => {
    setTest(null);
    setTest(await api.checkSource({ url: url.trim(), token: token.trim() }));
  });

  // Checked before saving: a refused token or a wrong address is shown here and not saved.
  // Unreachable right now (no internet) still saves; Timer Control keeps trying.
  const handleSave = () => run('save', async () => {
    setTest(null);
    const result = await api.checkSource({ url: url.trim(), token: token.trim() });
    if (result.status !== 'ok' && result.status !== 'none' && result.status !== 'offline') {
      setTest(result);
      return;
    }
    const saved = await api.setSource({ url: url.trim(), token: token.trim() });
    if (!saved?.success) throw new Error(saved?.error || 'The schedule source could not be saved');
    onSaved?.({ reachable: result.status !== 'offline' });
    onClose?.({ action: 'saved' });
  });

  const handleRemove = () => run('remove', async () => {
    await api.clearSource();
    onRemoved?.();
    onClose?.({ action: 'removed' });
  });

  const handleCheckNow = () => {
    onClose?.({ action: 'check' });
    onCheckNow?.();
  };

  const status = describeScheduleSourceCheck(lastCheck, formatCheckTime);
  const testMessage = describeTest(test);
  const buttons = [
    configured && { key: 'remove', label: 'Remove', variant: 'destructive', onClick: handleRemove, disabled: Boolean(busy) },
    (!configured || edited) && { key: 'test', label: busy === 'test' ? 'Testing…' : 'Test', variant: 'secondary', onClick: handleTest, disabled: Boolean(busy) || !url.trim() },
    (!configured || edited)
      ? { key: 'save', label: busy === 'save' ? 'Checking…' : 'Save', variant: 'default', onClick: handleSave, disabled: Boolean(busy) || !url.trim() || (!token.trim() && !canKeepToken) }
      : { key: 'check', label: 'Check now', variant: 'default', onClick: handleCheckNow, disabled: Boolean(busy) },
  ].filter(Boolean);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-4 overflow-y-auto px-6 py-5 text-sm leading-relaxed text-gray-500 dark:text-gray-300">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600 ring-1 ring-blue-100 dark:bg-blue-500/10 dark:text-blue-300 dark:ring-blue-400/20">
            <CloudDownload className="h-5 w-5" aria-hidden />
          </div>
          <div className="min-w-0 text-xs">
            <p>While Timer Control is open, it checks this address for today’s schedule every few minutes and asks before loading it.</p>
            {configured && <p className={`mt-1.5 font-medium ${toneClass(status.tone)}`} role="status">{status.text}</p>}
          </div>
        </div>

        <label className="block space-y-1.5">
          <span className={labelClass}>Address</span>
          <Input
            value={url}
            onChange={(event) => { setUrl(event.target.value); setTest(null); }}
            placeholder="https://example.org/api/lyricdisplay/schedule"
            className={inputClass}
            spellCheck={false}
            autoFocus={!configured}
          />
        </label>
        <label className="block space-y-1.5">
          <span className={labelClass}>Access token</span>
          <Input
            type="password"
            value={token}
            onChange={(event) => { setToken(event.target.value); setTest(null); }}
            placeholder={canKeepToken ? 'Saved (leave blank to keep it)' : 'Paste the access token'}
            className={inputClass}
            autoComplete="off"
            spellCheck={false}
          />
        </label>

        {testMessage && <p role="status" className={`text-xs ${toneClass(testMessage.tone)}`}>{testMessage.text}</p>}
        {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      </div>

      <ModalFooter darkMode={darkMode}>
        {buttons.map((button, index) => (
          <ModalActionButton
            key={button.key}
            type="button"
            action={{ label: button.label, variant: button.variant }}
            actionIndex={index}
            actionCount={buttons.length}
            darkMode={darkMode}
            disabled={button.disabled}
            onClick={button.onClick}
          >
            {button.label}
          </ModalActionButton>
        ))}
      </ModalFooter>
    </div>
  );
}
