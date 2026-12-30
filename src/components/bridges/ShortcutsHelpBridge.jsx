import React, { useCallback, useEffect } from 'react';
import useModal from '../../hooks/useModal';
import { useDarkModeState } from '../../hooks/useStoreSelectors';
import { SHORTCUTS } from '../../constants/shortcuts';

export default function ShortcutsHelpBridge() {
  const { showModal } = useModal();
  const { darkMode } = useDarkModeState();

  const openShortcutsModal = useCallback(() => {
    showModal({
      title: 'Keyboard Shortcuts',
      variant: 'info',
      size: 'lg',
      dismissLabel: 'Got it',
      allowBackdropClose: true,
      body: <ShortcutsList darkMode={darkMode} />,
    });
  }, [showModal, darkMode]);

  useEffect(() => {
    const handler = () => openShortcutsModal();
    if (window?.electronAPI?.onOpenShortcutsHelp) {
      const off = window.electronAPI.onOpenShortcutsHelp(handler);
      return () => off?.();
    }
    return undefined;
  }, [openShortcutsModal]);

  useEffect(() => {
    const handler = () => openShortcutsModal();
    window.addEventListener('show-keyboard-shortcuts', handler);
    return () => window.removeEventListener('show-keyboard-shortcuts', handler);
  }, [openShortcutsModal]);

  return null;
}

function ShortcutsList({ darkMode }) {
  return (
    <div className="grid grid-cols-1 gap-x-10 gap-y-6 md:grid-cols-2">
      {SHORTCUTS.map(({ category, items }) => (
        <section key={category} className="min-w-0">
          <h3 className={`mb-1 text-xs font-semibold ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
            {category}
          </h3>
          <dl className={`divide-y ${darkMode ? 'divide-white/[0.06]' : 'divide-black/[0.06]'}`}>
            {items.map(({ label, combo }) => (
              <div
                key={`${label}-${combo}`}
                className="flex items-center justify-between gap-4 py-2"
              >
                <dt className={`min-w-0 text-[13px] leading-5 ${darkMode ? 'text-gray-200' : 'text-gray-800'}`}>
                  {label}
                </dt>
                <dd className="shrink-0">
                  <kbd className={`inline-flex items-center whitespace-nowrap rounded-md border px-1.5 py-0.5 font-sans text-xs font-medium leading-4 ${darkMode
                    ? 'border-white/10 bg-white/[0.06] text-gray-200'
                    : 'border-black/10 bg-gray-50 text-gray-700'
                    }`}>
                    {combo}
                  </kbd>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
