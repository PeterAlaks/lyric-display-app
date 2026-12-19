import React from 'react';
import { AlertCircle, Check, Loader2, Power, RefreshCw, Trash2 } from 'lucide-react';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import AlwaysInfoButton from '../LyricVideoStudio/AlwaysInfoButton';

const mutedTextClass = (darkMode) => (darkMode ? 'text-gray-400' : 'text-gray-500');

const groupCategories = (categories) => categories.reduce((groups, category) => {
  const last = groups[groups.length - 1];
  if (last && last.label === (category.group || null)) {
    last.items.push(category);
  } else {
    groups.push({ label: category.group || null, items: [category] });
  }
  return groups;
}, []);

const UserPreferencesLayout = ({
  activeCategory,
  categories,
  children,
  companionRunning,
  companionStarting,
  contentDirection = 0,
  contentKey,
  darkMode,
  handleNdiCheckForUpdate,
  handleNdiLaunch,
  handleNdiStop,
  handleNdiUninstall,
  labelClass,
  lastSaved,
  mutedClass,
  ndiCheckingUpdate,
  ndiStatus,
  saveError,
  saving,
  setActiveCategory,
  hideContentHeader = false,
}) => (
  <div className="flex h-full min-h-0 flex-col">
    <div className="flex min-h-0 flex-1">
      <div
        className={cn(
          'w-56 shrink-0 overflow-y-auto border-r xl:w-60',
          darkMode ? 'border-white/[0.07] bg-black/20' : 'border-black/[0.07] bg-gray-50/80'
        )}
      >
        <nav className="space-y-4 px-3 py-4" aria-label="Preference categories">
          {groupCategories(categories).map((group, groupIndex) => (
            <div key={group.label || `group-${groupIndex}`} className="space-y-0.5">
              {group.label && (
                <p className={cn('px-2.5 pb-1 text-xs font-medium', mutedTextClass(darkMode))}>{group.label}</p>
              )}
              {group.items.map((category) => {
                const Icon = category.icon;
                const isActive = activeCategory === category.id;
                return (
                  <button
                    key={category.id}
                    type="button"
                    onClick={() => setActiveCategory(category.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={cn(
                      'flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] font-medium transition-colors',
                      isActive
                        ? (darkMode ? 'bg-white/10 text-white' : 'bg-black/[0.07] text-gray-950')
                        : (darkMode ? 'text-gray-300 hover:bg-white/[0.05] hover:text-white' : 'text-gray-700 hover:bg-black/[0.04] hover:text-gray-950')
                    )}
                  >
                    <Icon
                      className={cn(
                        'h-4 w-4 shrink-0',
                        isActive ? (darkMode ? 'text-white' : 'text-gray-900') : mutedTextClass(darkMode)
                      )}
                      aria-hidden
                    />
                    <span className="truncate">{category.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
      </div>

      <div className="relative min-w-0 flex-1 overflow-hidden">
        <MotionConfig reducedMotion="user">
          <AnimatePresence initial={false} mode="wait" custom={contentDirection}>
            <motion.div
              key={contentKey || activeCategory}
              custom={contentDirection}
              variants={{
                enter: (direction) => ({ opacity: 0, x: direction * 20 }),
                center: { opacity: 1, x: 0 },
                exit: (direction) => ({ opacity: 0, x: direction * -20 }),
              }}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.16, ease: 'easeOut' }}
              className="absolute inset-0 overflow-y-auto px-8 py-7"
            >
              <div className="mx-auto w-full max-w-[52rem]">
                {!hideContentHeader && (
                  <div className="mb-6 flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <h3 className={`text-xl font-semibold tracking-[-0.01em] ${labelClass}`}>
                        {categories.find(c => c.id === activeCategory)?.label}
                      </h3>
                      {categories.find(c => c.id === activeCategory)?.info && (
                        <AlwaysInfoButton
                          side="left"
                          ariaLabel={`About ${categories.find(c => c.id === activeCategory)?.label}`}
                          content={categories.find(c => c.id === activeCategory)?.info}
                        />
                      )}
                    </div>
                    {activeCategory === 'ndi' && ndiStatus.installed && (
                      <div className="flex shrink-0 items-center gap-2">
                        {!companionRunning ? (
                          <Tooltip content="Launch the NDI companion process" side="bottom">
                            <Button size="sm" onClick={handleNdiLaunch} disabled={companionStarting} className="bg-green-600 text-white hover:bg-green-700">
                              {companionStarting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Power className="h-3.5 w-3.5" />}
                              {companionStarting ? 'Starting' : 'Launch'}
                            </Button>
                          </Tooltip>
                        ) : (
                          <Tooltip content="Stop the NDI companion process" side="bottom">
                            <Button size="sm" onClick={handleNdiStop} className="bg-red-600 text-white hover:bg-red-700">
                              <Power className="h-3.5 w-3.5" />
                              Stop
                            </Button>
                          </Tooltip>
                        )}
                        <Tooltip content="Check for companion updates" side="bottom">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={handleNdiCheckForUpdate}
                            disabled={ndiCheckingUpdate}
                            aria-label="Check for companion updates"
                          >
                            {ndiCheckingUpdate ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                          </Button>
                        </Tooltip>
                        <Tooltip content="Uninstall NDI companion" side="bottom">
                          <Button
                            size="sm"
                            variant="destructiveOutline"
                            onClick={handleNdiUninstall}
                            aria-label="Uninstall NDI companion"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </Tooltip>
                      </div>
                    )}
                  </div>
                )}
                {children}
              </div>
            </motion.div>
          </AnimatePresence>
        </MotionConfig>
      </div>
    </div>

    <div
      className={cn(
        'flex h-11 shrink-0 items-center justify-between border-t px-6',
        darkMode ? 'border-white/[0.07] bg-black/20' : 'border-black/[0.07] bg-gray-50/80'
      )}
    >
      <div className={`flex items-center gap-2 text-xs ${mutedClass}`} role="status" aria-live="polite">
        {saving ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>Saving…</span>
          </>
        ) : saveError ? (
          <>
            <AlertCircle className={`h-3.5 w-3.5 ${darkMode ? 'text-red-400' : 'text-red-600'}`} />
            <span className={darkMode ? 'text-red-400' : 'text-red-600'}>Settings could not be saved</span>
          </>
        ) : lastSaved ? (
          <>
            <Check className={`h-3.5 w-3.5 ${darkMode ? 'text-green-400' : 'text-green-600'}`} />
            <span>Settings saved</span>
          </>
        ) : (
          <span>Changes are saved automatically</span>
        )}
      </div>
    </div>
  </div>
);

export default UserPreferencesLayout;
