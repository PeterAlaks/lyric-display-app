import React from 'react';
import { createPortal } from 'react-dom';
import { ContextMenu, ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu';
import useContextMenuPosition from '../../hooks/useContextMenuPosition';

const MENU_WIDTH = 232;

/**
 * The structured editor's right-click menu.
 * @param {{ menu: { x: number, y: number, items: Array<null | { label: string, shortcut?: string, disabled?: boolean, destructive?: boolean, onSelect: () => void }> } | null }} props
 *   A null item draws a separator.
 */
export default function SongEditorContextMenu({ menu, onClose, darkMode }) {
  const menuRef = React.useRef(null);
  const [dimensions, setDimensions] = React.useState({ width: MENU_WIDTH, height: 0 });
  const { contextMenuPosition } = useContextMenuPosition({
    contextMenuState: { visible: Boolean(menu), x: menu?.x ?? 0, y: menu?.y ?? 0 },
    contextMenuDimensions: dimensions,
    containerSize: { width: window.innerWidth, height: window.innerHeight },
  });

  React.useEffect(() => {
    if (!menu) return undefined;
    const previousFocus = document.activeElement;
    menuRef.current?.focus({ preventScroll: true });

    const closeOutside = (event) => {
      if (!menuRef.current?.contains(event.target)) onClose();
    };
    const handleKeyDown = (event) => {
      const items = [...(menuRef.current?.querySelectorAll('[role="menuitem"]:not(:disabled)') || [])];
      const index = items.indexOf(document.activeElement);
      if (event.key === 'Escape' || event.key === 'Tab') onClose();
      else if (event.key === 'ArrowDown') items[(index + 1) % items.length]?.focus();
      else if (event.key === 'ArrowUp') items[(index <= 0 ? items.length : index) - 1]?.focus();
      else if (event.key !== 'Enter' && event.key !== ' ') return;
      event.stopPropagation();
      if (event.key !== 'Enter' && event.key !== ' ') event.preventDefault();
    };

    window.addEventListener('pointerdown', closeOutside, true);
    window.addEventListener('wheel', closeOutside, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('pointerdown', closeOutside, true);
      window.removeEventListener('wheel', closeOutside, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
      // Return to the line being edited, unless the click already moved somewhere else.
      if (document.activeElement === document.body) previousFocus?.focus?.({ preventScroll: true });
    };
  }, [menu, onClose]);

  if (!menu) return null;

  return createPortal(
    <ContextMenu
      ref={menuRef}
      visible
      position={contextMenuPosition}
      positioning="fixed"
      darkMode={darkMode}
      tabIndex={-1}
      className="font-sans outline-none"
      style={{ width: MENU_WIDTH, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto', zIndex: 1300 }}
      onMeasured={setDimensions}
      onContextMenu={(event) => event.preventDefault()}
    >
      {menu.items.map((item, index) => (item ? (
        <ContextMenuItem
          key={item.label}
          darkMode={darkMode}
          disabled={item.disabled}
          destructive={item.destructive}
          className="justify-between gap-4 py-1.5! outline-none"
          onClick={() => {
            onClose();
            item.onSelect();
          }}
        >
          <span>{item.label}</span>
          {item.shortcut && <span className={`shrink-0 text-xs ${darkMode ? 'text-gray-500' : 'text-gray-400'}`}>{item.shortcut}</span>}
        </ContextMenuItem>
      ) : (
        <ContextMenuSeparator key={`separator-${index}`} darkMode={darkMode} />
      )))}
    </ContextMenu>,
    document.body
  );
}
