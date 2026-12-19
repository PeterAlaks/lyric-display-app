import React from 'react';
import { createPortal } from 'react-dom';
import { List, useListRef } from 'react-window';
import { Input } from "@/components/ui/input";
import { ChevronDown, Check, Search, X } from 'lucide-react';
import { logWarn } from '../utils/logger';
import { getAnchoredMenuPlacement } from '../utils/tooltipPosition';
import { cn } from '@/lib/utils';

const FEATURED_FONTS = [
  'Arial',
  'Bebas Neue',
  'Fira Sans',
  'Inter',
  'Lato',
  'Montserrat',
  'Noto Sans',
  'Open Sans',
  'Poppins',
  'Roboto',
  'Work Sans',
];
const normalizeFontName = (font) => (typeof font === 'string' ? font.replace(/["']/g, '').trim() : '');
const getFontPreviewFamily = (font) => {
  const normalized = normalizeFontName(font);
  if (!normalized) return undefined;
  const escaped = normalized.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${escaped}", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
};
const MENU_MIN_WIDTH = 360;
const MENU_HEADER_HEIGHT = 45;
const LIST_PREFERRED_HEIGHT = 440;
const LIST_MIN_HEIGHT = 140;
const FONT_ROW_HEIGHT = 36;
const LABEL_ROW_HEIGHT = 34;
const DIVIDER_ROW_HEIGHT = 17;
const HELPER_ROW_HEIGHT = 34;
const SCROLL_PADDING_PX = 4;
const ANIMATION_DURATION = 150;
const FONT_LOAD_TIMEOUT_MS = 5000;

const sortAndDeduplicate = (fonts) => Array.from(
  new Set(
    (fonts || [])
      .map(normalizeFontName)
      .filter(Boolean)
  )
).sort((a, b) => a.localeCompare(b));

let cachedSystemFonts = null;
let cachedSystemFontPromise = null;

const withTimeout = (promise, timeoutMs, message) => {
  let timeoutId = null;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), timeoutMs);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
};

const loadSystemFonts = async () => {
  if (Array.isArray(cachedSystemFonts)) {
    return { fonts: cachedSystemFonts, ok: true };
  }
  if (cachedSystemFontPromise) return cachedSystemFontPromise;

  if (typeof window === 'undefined' || !window.electronAPI?.getSystemFonts) {
    cachedSystemFonts = [];
    return { fonts: cachedSystemFonts, ok: true };
  }

  cachedSystemFontPromise = withTimeout(
    window.electronAPI.getSystemFonts(),
    FONT_LOAD_TIMEOUT_MS,
    `System font request timed out after ${FONT_LOAD_TIMEOUT_MS}ms`
  )
    .then((result) => {
      if (result?.success === false) {
        throw new Error(result.error || 'System font request failed');
      }
      const fontsPayload = Array.isArray(result) ? result : result?.fonts;
      cachedSystemFonts = sortAndDeduplicate(fontsPayload);
      return { fonts: cachedSystemFonts, ok: true };
    })
    .catch((error) => {
      logWarn('Failed to fetch system fonts', error?.message || error);
      return {
        fonts: Array.isArray(cachedSystemFonts) ? cachedSystemFonts : [],
        ok: Array.isArray(cachedSystemFonts)
      };
    })
    .finally(() => {
      cachedSystemFontPromise = null;
    });

  return cachedSystemFontPromise;
};

const FontSelect = ({
  value,
  onChange,
  darkMode,
  placeholder = 'Select font',
  triggerClassName = '',
  containerClassName = ''
}) => {
  const [searchTerm, setSearchTerm] = React.useState('');
  const [installedFonts, setInstalledFonts] = React.useState([]);
  const [loadingFonts, setLoadingFonts] = React.useState(false);
  const [fontLoadFailed, setFontLoadFailed] = React.useState(false);
  const [fontsLoaded, setFontsLoaded] = React.useState(false);
  const [menuState, setMenuState] = React.useState('closed');
  const searchInputRef = React.useRef(null);
  const containerRef = React.useRef(null);
  const triggerRef = React.useRef(null);
  const menuRef = React.useRef(null);
  const [menuCoords, setMenuCoords] = React.useState(null);
  const closeTimerRef = React.useRef(null);
  const animationFrameRef = React.useRef(null);
  const listRef = useListRef();
  const activeFontIndexRef = React.useRef(null);
  const isMenuVisible = menuState !== 'closed';
  const isMenuInteractive = menuState === 'open' || menuState === 'opening';
  const isMenuExiting = menuState === 'closing';
  const computeMenuPosition = React.useCallback(() => {
    if (!triggerRef.current) return;
    const next = getAnchoredMenuPlacement({
      anchorRect: triggerRef.current.getBoundingClientRect(),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      minWidth: MENU_MIN_WIDTH,
      headerHeight: MENU_HEADER_HEIGHT,
      preferredListHeight: LIST_PREFERRED_HEIGHT,
      minListHeight: LIST_MIN_HEIGHT,
    });

    setMenuCoords((prev) => {
      if (
        prev
        && prev.side === next.side
        && prev.left === next.left
        && prev.top === next.top
        && prev.bottom === next.bottom
        && prev.width === next.width
        && prev.listHeight === next.listHeight
      ) {
        return prev;
      }
      return next;
    });
  }, []);
  const clearAnimationTimers = React.useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
  }, []);
  const openMenu = React.useCallback(() => {
    if (menuState === 'open' || menuState === 'opening') return;
    clearAnimationTimers();
    setMenuState('opening');
    animationFrameRef.current = requestAnimationFrame(() => {
      animationFrameRef.current = null;
      setMenuState('open');
    });
  }, [clearAnimationTimers, menuState]);
  const closeMenu = React.useCallback(() => {
    if (menuState === 'closed' || menuState === 'closing') return;
    clearAnimationTimers();
    setMenuState('closing');
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setMenuState('closed');
    }, ANIMATION_DURATION);
  }, [clearAnimationTimers, menuState]);

  const isDesktopApp = typeof window !== 'undefined' && Boolean(window.electronAPI?.getSystemFonts);
  const featuredFontsSet = React.useMemo(
    () => new Set(FEATURED_FONTS.map((font) => normalizeFontName(font).toLowerCase())),
    []
  );
  const normalizedValue = normalizeFontName(value);

  React.useEffect(() => {
    if (!isDesktopApp || !isMenuVisible || fontsLoaded) return undefined;

    let mounted = true;
    setFontLoadFailed(false);
    setLoadingFonts(true);

    loadSystemFonts()
      .then((result) => {
        if (mounted) {
          const fonts = result?.fonts || [];
          setInstalledFonts(fonts);
          setFontsLoaded(Boolean(result?.ok));
          setFontLoadFailed(!result?.ok);
        }
      })
      .catch(() => {
        if (mounted) {
          setInstalledFonts([]);
          setFontsLoaded(false);
          setFontLoadFailed(true);
        }
      })
      .finally(() => {
        if (mounted) setLoadingFonts(false);
      });

    return () => { mounted = false; };
  }, [fontsLoaded, isDesktopApp, isMenuVisible]);

  const filterFonts = React.useCallback((list) => {
    if (!searchTerm.trim()) return list;
    const needle = searchTerm.toLowerCase();
    return list.filter((font) => font.toLowerCase().includes(needle));
  }, [searchTerm]);

  const installedOnly = React.useMemo(() => {
    const cleaned = (installedFonts || [])
      .map(normalizeFontName)
      .filter(Boolean)
      .filter((font) => !featuredFontsSet.has(font.toLowerCase()));

    if (
      normalizedValue &&
      !featuredFontsSet.has(normalizedValue.toLowerCase()) &&
      !cleaned.some((font) => font.toLowerCase() === normalizedValue.toLowerCase())
    ) {
      cleaned.unshift(normalizedValue);
    }

    return cleaned;
  }, [installedFonts, featuredFontsSet, normalizedValue]);

  const visibleFeaturedFonts = filterFonts(FEATURED_FONTS);
  const visibleInstalledFonts = filterFonts(installedOnly);

  React.useEffect(() => {
    if (isMenuInteractive && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [isMenuInteractive]);

  React.useLayoutEffect(() => {
    if (!isMenuVisible) return undefined;

    const raf = requestAnimationFrame(computeMenuPosition);

    const handleClickOutside = (event) => {
      if (menuRef.current && menuRef.current.contains(event.target)) return;
      if (containerRef.current && containerRef.current.contains(event.target)) return;
      closeMenu();
    };

    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        closeMenu();
      }
    };

    const handleFocusIn = (event) => {
      if (menuRef.current?.contains(event.target)) return;
      if (triggerRef.current?.contains(event.target)) return;
      closeMenu();
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        closeMenu();
      }
    };

    document.addEventListener('mousedown', handleClickOutside, true);
    document.addEventListener('keydown', handleEscape);
    window.addEventListener('resize', computeMenuPosition);
    // Follow the trigger when the panel around it scrolls.
    window.addEventListener('scroll', computeMenuPosition, true);
    window.addEventListener('focusin', handleFocusIn);
    window.addEventListener('blur', closeMenu);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', handleClickOutside, true);
      document.removeEventListener('keydown', handleEscape);
      window.removeEventListener('resize', computeMenuPosition);
      window.removeEventListener('scroll', computeMenuPosition, true);
      window.removeEventListener('focusin', handleFocusIn);
      window.removeEventListener('blur', closeMenu);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [
    closeMenu,
    computeMenuPosition,
    isMenuVisible,
    loadingFonts,
    visibleFeaturedFonts.length,
    visibleInstalledFonts.length
  ]);

  React.useEffect(() => {
    if (menuState === 'closed') {
      setSearchTerm('');
      activeFontIndexRef.current = null;
    }
  }, [menuState]);

  React.useEffect(() => () => {
    clearAnimationTimers();
  }, [clearAnimationTimers]);

  React.useEffect(() => {
    if (!isMenuVisible) return undefined;

    const blockOutsideScroll = (event) => {
      if (!menuRef.current) return;
      if (!menuRef.current.contains(event.target)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    const opts = { passive: false, capture: true };
    window.addEventListener('wheel', blockOutsideScroll, opts);
    window.addEventListener('touchmove', blockOutsideScroll, opts);

    return () => {
      window.removeEventListener('wheel', blockOutsideScroll, opts);
      window.removeEventListener('touchmove', blockOutsideScroll, opts);
    };
  }, [isMenuVisible]);

  const handleSelect = React.useCallback((font) => {
    onChange(font);
    closeMenu();
  }, [closeMenu, onChange]);

  const labelClasses = `px-3.5 pt-3.5 pb-1 text-xs font-medium leading-4 ${darkMode ? 'text-gray-400' : 'text-gray-500'}`;
  const helperTextClasses = `px-3 py-2 text-sm ${darkMode ? 'text-gray-400' : 'text-gray-500'}`;
  const panelSurfaceClass = darkMode ? 'bg-[#232327]' : 'bg-white';

  const listItems = React.useMemo(() => {
    const items = [{ type: 'label', text: 'Featured fonts' }];

    if (visibleFeaturedFonts.length) {
      visibleFeaturedFonts.forEach((font) => {
        items.push({ type: 'font', font });
      });
    } else {
      items.push({ type: 'empty', text: 'No matching featured fonts' });
    }

    items.push({ type: 'divider' });
    items.push({ type: 'label', text: 'Installed fonts' });

    if (!isDesktopApp) {
      items.push({ type: 'helper', text: 'System fonts are available in the desktop app' });
    } else if (loadingFonts) {
      items.push({ type: 'helper', text: 'Loading installed fonts…' });
    } else if (fontLoadFailed) {
      items.push({ type: 'helper', text: 'Installed fonts unavailable. Reopen to retry.' });
    }

    if (isDesktopApp && !loadingFonts && !fontLoadFailed) {
      if (visibleInstalledFonts.length) {
        visibleInstalledFonts.forEach((font) => {
          items.push({ type: 'font', font });
        });
      } else {
        items.push({ type: 'empty', text: 'No installed fonts found' });
      }
    }

    return items;
  }, [visibleFeaturedFonts, isDesktopApp, loadingFonts, fontLoadFailed, visibleInstalledFonts]);

  const listItemsRef = React.useRef(listItems);
  React.useEffect(() => {
    listItemsRef.current = listItems;
  }, [listItems]);

  const findFirstFontIndex = React.useCallback(() => (
    listItemsRef.current.findIndex((item) => item.type === 'font')
  ), []);

  const findLastFontIndex = React.useCallback(() => {
    const items = listItemsRef.current;
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (items[i]?.type === 'font') {
        return i;
      }
    }
    return -1;
  }, []);

  const focusFontAtIndex = React.useCallback((targetIndex) => {
    const items = listItemsRef.current;
    if (targetIndex < 0 || targetIndex >= items.length) return;
    if (items[targetIndex]?.type !== 'font') return;

    activeFontIndexRef.current = targetIndex;
    listRef.current?.scrollToRow?.({ index: targetIndex, align: 'auto' });

    requestAnimationFrame(() => {
      const button = menuRef.current?.querySelector(`[data-font-index="${targetIndex}"]`);
      if (button) {
        button.focus();
      }
    });
  }, [listRef, menuRef]);

  React.useEffect(() => {
    if (!isMenuInteractive) return;
    const items = listItemsRef.current;
    const currentIndex = activeFontIndexRef.current;

    if (currentIndex == null) return;

    const ensureIndex = (idx) => {
      if (idx == null || idx < 0 || idx >= items.length) return findFirstFontIndex();
      return items[idx]?.type === 'font' ? idx : findFirstFontIndex();
    };

    const targetIndex = ensureIndex(currentIndex);
    if (typeof targetIndex === 'number' && targetIndex >= 0) {
      requestAnimationFrame(() => focusFontAtIndex(targetIndex));
    }
  }, [listItems, isMenuInteractive, findFirstFontIndex, focusFontAtIndex]);

  const getNextFontIndex = React.useCallback((currentIndex, delta) => {
    const items = listItemsRef.current;
    let idx = currentIndex + delta;
    while (idx >= 0 && idx < items.length) {
      if (items[idx]?.type === 'font') {
        return idx;
      }
      idx += delta;
    }
    return -1;
  }, []);

  const stopNavigationEvent = React.useCallback((event) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.nativeEvent?.stopImmediatePropagation) {
      event.nativeEvent.stopImmediatePropagation();
    }
  }, []);

  const handleMenuKeyDown = React.useCallback((event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      stopNavigationEvent(event);
    }
  }, [stopNavigationEvent]);

  const handleFontItemKeyDown = React.useCallback((event, index) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;

    stopNavigationEvent(event);
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    const nextIndex = getNextFontIndex(index, delta);

    if (nextIndex >= 0) {
      focusFontAtIndex(nextIndex);
    } else if (searchInputRef.current) {
      searchInputRef.current.focus();
      activeFontIndexRef.current = null;
    }
  }, [focusFontAtIndex, getNextFontIndex, searchInputRef, stopNavigationEvent]);

  const handleSearchKeyDown = React.useCallback((event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Escape') {
      stopNavigationEvent(event);
    } else {
      event.stopPropagation();
    }

    if (event.key === 'Escape') {
      closeMenu();
      return;
    }

    if (event.key === 'ArrowDown') {
      const firstFontIndex = findFirstFontIndex();
      if (firstFontIndex >= 0) {
        focusFontAtIndex(firstFontIndex);
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      const lastFontIndex = findLastFontIndex();
      if (lastFontIndex >= 0) {
        focusFontAtIndex(lastFontIndex);
      }
    }
  }, [closeMenu, findFirstFontIndex, findLastFontIndex, focusFontAtIndex]);

  const handleToggleMenu = React.useCallback(() => {
    if (menuState === 'closed' || menuState === 'closing') {
      openMenu();
    } else {
      closeMenu();
    }
  }, [closeMenu, menuState, openMenu]);

  const renderFontItem = React.useCallback((font, index) => (
    <button
      key={font}
      type="button"
      data-font-index={index}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        handleSelect(font);
      }}
      onClick={(event) => {
        if (event.detail === 0) {
          handleSelect(font);
        }
      }}
      onKeyDown={(event) => handleFontItemKeyDown(event, index)}
      onFocus={() => { activeFontIndexRef.current = index; }}
      style={{ contain: 'layout paint style' }}
      className={cn(
        'mx-1.5 flex h-8 w-[calc(100%-0.75rem)] items-center justify-between gap-3 rounded-md px-3 text-left text-sm leading-5 truncate transition-colors duration-75 focus:outline-none focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0',
        darkMode
          ? 'text-gray-100 hover:bg-white/[0.07] focus:bg-white/[0.09]'
          : 'text-gray-900 hover:bg-black/[0.04] focus:bg-black/[0.06]',
        normalizedValue && normalizedValue.toLowerCase() === font.toLowerCase()
          ? (darkMode ? 'bg-white/[0.05]' : 'bg-black/[0.03]')
          : ''
      )}
    >
      <span
        className="truncate"
        title={font}
        style={{
          fontFamily: getFontPreviewFamily(font),
          fontSynthesis: 'none',
        }}
      >
        {font}
      </span>
      {normalizedValue && normalizedValue.toLowerCase() === font.toLowerCase() && (
        <Check className={cn('h-4 w-4 shrink-0', darkMode ? 'text-blue-400' : 'text-blue-600')} />
      )}
    </button>
  ), [darkMode, handleSelect, normalizedValue, handleFontItemKeyDown]);

  const getRowHeight = React.useCallback((index, { items }) => {
    const item = items[index];
    if (!item) return FONT_ROW_HEIGHT;
    switch (item.type) {
      case 'label':
        return LABEL_ROW_HEIGHT;
      case 'divider':
        return DIVIDER_ROW_HEIGHT;
      case 'helper':
      case 'empty':
        return HELPER_ROW_HEIGHT;
      case 'font':
      default:
        return FONT_ROW_HEIGHT;
    }
  }, []);

  const rowPropsData = React.useMemo(() => ({
    items: listItems,
    renderFontItem,
    labelClasses,
    helperTextClasses,
    darkMode
  }), [listItems, renderFontItem, labelClasses, helperTextClasses, darkMode]);

  const VirtualRow = React.useCallback(
    ({
      index,
      style,
      ariaAttributes,
      items,
      renderFontItem,
      labelClasses,
      helperTextClasses,
      darkMode
    }) => {
      const item = items[index];
      if (!item) return null;

      const rowStyle = { ...style, width: '100%' };

      switch (item.type) {
        case 'label':
          return (
            <div style={rowStyle} {...ariaAttributes}>
              <div className={cn(
                labelClasses,
                darkMode ? 'bg-[#232327]' : 'bg-white'
              )} style={{
                marginRight: `-${SCROLL_PADDING_PX}px`,
                width: `calc(100% + ${SCROLL_PADDING_PX}px)`
              }}>
                {item.text}
              </div>
            </div>
          );
        case 'divider':
          return (
            <div style={rowStyle} {...ariaAttributes} className="px-3 py-2">
              <div className={cn('h-px w-full', darkMode ? 'bg-white/[0.07]' : 'bg-black/[0.07]')} />
            </div>
          );
        case 'helper':
          return (
            <div style={rowStyle} {...ariaAttributes}>
              <div className={helperTextClasses}>{item.text}</div>
            </div>
          );
        case 'empty':
          return (
            <div style={rowStyle} {...ariaAttributes}>
              <div className={helperTextClasses}>
                {item.text}
              </div>
            </div>
          );
        case 'font':
        default:
          return (
            <div style={rowStyle} {...ariaAttributes} className="flex items-center">
              {renderFontItem(item.font, index)}
            </div>
          );
      }
    },
    [labelClasses, helperTextClasses, darkMode, renderFontItem]
  );

  const [stickyLabel, setStickyLabel] = React.useState(listItems[0]?.type === 'label' ? listItems[0].text : '');

  const handleRowsRendered = React.useCallback(({ startIndex }) => {
    const start = typeof startIndex === 'number' ? startIndex : 0;
    let current = '';
    for (let i = start; i >= 0; i -= 1) {
      const item = listItems[i];
      if (item?.type === 'label') {
        current = item.text;
        break;
      }
    }
    setStickyLabel((prev) => (prev === current ? prev : current));
  }, [listItems]);

  React.useEffect(() => {
    const firstLabel = listItems.find((item) => item.type === 'label');
    setStickyLabel(firstLabel?.text || '');
  }, [listItems]);

  const containerClasses = containerClassName || 'relative flex-1 min-w-0';
  const panelStateClass = isMenuExiting || menuState === 'opening'
    ? 'opacity-0 scale-[0.98]'
    : 'opacity-100 scale-100';

  return (
    <div className={cn(containerClasses)} ref={containerRef}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={isMenuVisible}
        onClick={handleToggleMenu}
        className={cn(
          'flex h-9 min-w-0 items-center justify-between gap-2 whitespace-nowrap rounded-md border px-3 py-2 text-xs leading-5 transition-colors focus-visible:ring-2 focus-visible:ring-blue-500/40',
          darkMode
            ? 'border-white/10 bg-white/[0.04] text-gray-100 hover:border-white/20 aria-expanded:border-blue-400/60'
            : 'border-black/15 bg-white text-gray-900 hover:border-black/25 aria-expanded:border-blue-500/60',
          triggerClassName || 'w-full'
        )}
        onKeyDown={handleMenuKeyDown}
        style={{ outline: 'none' }}
        ref={triggerRef}
      >
        <span className="min-w-0 flex-1 truncate text-left" title={value || placeholder}>{value || placeholder}</span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 opacity-60 transition-transform duration-150', isMenuInteractive && 'rotate-180')} />
      </button>

      {isMenuVisible && createPortal(
        <div
          ref={menuRef}
          onKeyDown={handleMenuKeyDown}
          className={cn(
            'fixed z-2100 overflow-hidden rounded-xl border transition-[opacity,scale] duration-150 ease-out',
            menuCoords?.side === 'top' ? 'origin-bottom' : 'origin-top',
            panelStateClass,
            darkMode
              ? 'border-white/10 bg-[#232327] text-gray-100 shadow-[0_16px_40px_-8px_rgba(0,0,0,0.6)]'
              : 'border-black/10 bg-white text-gray-900 shadow-[0_16px_40px_-8px_rgba(0,0,0,0.18)]'
          )}
          style={menuCoords ? {
            width: menuCoords.width,
            left: menuCoords.left,
            top: menuCoords.top,
            bottom: menuCoords.bottom,
          } : {
            width: Math.max(triggerRef.current?.getBoundingClientRect()?.width || 0, MENU_MIN_WIDTH),
            left: triggerRef.current?.getBoundingClientRect()?.left ?? 0,
            top: (triggerRef.current?.getBoundingClientRect()?.bottom ?? 0) + 6,
          }}
        >
          <div className={cn(
            'border-b',
            darkMode ? 'border-white/[0.08]' : 'border-black/[0.08]'
          )}>
            <div className="relative">
              <Search
                className={cn(
                  'pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2',
                  darkMode ? 'text-gray-500' : 'text-gray-400'
                )}
                aria-hidden="true"
              />
              <Input
                ref={searchInputRef}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search fonts"
                onFocus={() => { activeFontIndexRef.current = null; }}
                aria-label="Search fonts"
                className={cn(
                  'h-11 rounded-none border-0 bg-transparent pl-10 pr-10 text-sm shadow-none placeholder:text-sm focus-visible:outline-none focus-visible:ring-0 md:text-sm',
                  darkMode
                    ? 'text-gray-100 placeholder:text-gray-500'
                    : 'text-gray-900 placeholder:text-gray-400'
                )}
                onKeyDown={handleSearchKeyDown}
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className={cn(
                    'absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 transition-colors',
                    darkMode ? 'text-gray-400 hover:bg-white/10 hover:text-gray-200' : 'text-gray-500 hover:bg-black/[0.06] hover:text-gray-800'
                  )}
                  aria-label="Clear search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <List
            className={cn(
              'overflow-y-auto pr-1 pb-1.5',
              darkMode
                ? 'scrollbar-thumb-gray-600 scrollbar-track-transparent'
                : 'scrollbar-thumb-gray-300 scrollbar-track-transparent',
              'scrollbar-thin'
            )}
            style={{
              maxHeight: `${menuCoords?.listHeight ?? LIST_PREFERRED_HEIGHT}px`,
              scrollbarGutter: 'stable',
              width: '100%',
              overflowX: 'hidden'
            }}
            defaultHeight={menuCoords?.listHeight ?? LIST_PREFERRED_HEIGHT}
            listRef={listRef}
            rowCount={listItems.length}
            rowHeight={getRowHeight}
            rowComponent={VirtualRow}
            rowProps={rowPropsData}
            onRowsRendered={handleRowsRendered}
          >
            {stickyLabel && (
              <div
                className={cn(
                  labelClasses,
                  'sticky top-0 z-20 pointer-events-none block w-full',
                  panelSurfaceClass
                )}
                style={{
                  left: 0,
                  right: `-${SCROLL_PADDING_PX}px`,
                  width: `calc(100% + ${SCROLL_PADDING_PX}px)`
                }}
                aria-hidden="true"
              >
                {stickyLabel}
              </div>
            )}
          </List>
        </div>,
        document.body
      )}
    </div>
  );
};

export default FontSelect;
