import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import { cn } from '@/lib/utils';
import {
  createAltMenuMachine,
  reduceAltMenu,
  type AltMenuMachine,
} from '@/lib/windowsMenuAlt';

export interface WindowsMenuEntry {
  kind: 'command' | 'separator' | 'submenu' | 'radio';
  id?: string;
  label?: string;
  shortcut?: string;
  enabled: boolean;
  checked?: boolean | null;
  items?: WindowsMenuEntry[];
}

export interface WindowsMenuSection {
  id: string;
  title: string;
  accessKey: string;
  items: WindowsMenuEntry[];
}

interface WindowsMenuBarProps {
  refreshKey: string;
  themeMode: 'manual' | 'system';
  onAction: (id: string) => void;
  onBeforeOpen?: () => void;
}

const EDIT_COMMANDS: Record<string, string> = {
  'windows-edit:undo': 'undo',
  'windows-edit:redo': 'redo',
  'windows-edit:cut': 'cut',
  'windows-edit:copy': 'copy',
  'windows-edit:paste': 'paste',
  'windows-edit:select-all': 'selectAll',
};

function withThemeChecks(
  sections: WindowsMenuSection[],
  themeMode: 'manual' | 'system',
): WindowsMenuSection[] {
  return sections.map((section) => ({
    ...section,
    items: section.items.map((item) => {
      if (item.id === 'windows-action:theme-system') {
        return { ...item, checked: themeMode === 'system' };
      }
      if (item.id === 'windows-action:theme-light' || item.id === 'windows-action:theme-dark') {
        return { ...item, checked: themeMode === 'manual' && Boolean(item.checked) };
      }
      return item;
    }),
  }));
}

function AccessLabel({
  text,
  accessKey,
}: {
  text: string;
  accessKey: string;
}) {
  const index = text.toLowerCase().indexOf(accessKey.toLowerCase());
  if (index < 0) {
    return <>{text}</>;
  }
  return (
    <>
      {text.slice(0, index)}
      <span className="underline">{text.slice(index, index + 1)}</span>
      {text.slice(index + 1)}
    </>
  );
}

export function WindowsMenuBar({ refreshKey, themeMode, onAction, onBeforeOpen }: WindowsMenuBarProps) {
  const [sections, setSections] = useState<WindowsMenuSection[]>([]);
  const [labelsVisible, setLabelsVisible] = useState(false);
  const [focusedId, setFocusedId] = useState('file');
  const [openId, setOpenId] = useState<string | null>(null);
  const [submenuOpen, setSubmenuOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const machineRef = useRef<AltMenuMachine>(createAltMenuMachine());
  const altFallbackRef = useRef<number | null>(null);
  const labelsVisibleRef = useRef(false);
  const openIdRef = useRef<string | null>(null);

  labelsVisibleRef.current = labelsVisible;
  openIdRef.current = openId;

  useEffect(() => {
    let cancelled = false;
    void invoke<WindowsMenuSection[]>('windows_app_menu_model')
      .then((model) => {
        if (!cancelled) setSections(model);
      })
      .catch(() => {
        if (!cancelled) setSections([]);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const menus = useMemo(() => withThemeChecks(sections, themeMode), [sections, themeMode]);
  const openMenu = menus.find((section) => section.id === openId) ?? null;

  const hideMenus = () => {
    setLabelsVisible(false);
    setOpenId(null);
    setSubmenuOpen(false);
    setFocusedId('file');
  };

  const showLabels = (menuId = 'file') => {
    onBeforeOpen?.();
    setLabelsVisible(true);
    setFocusedId(menuId);
    setOpenId(null);
    setSubmenuOpen(false);
  };

  const openMenuById = (menuId: string) => {
    onBeforeOpen?.();
    setLabelsVisible(true);
    setFocusedId(menuId);
    setOpenId(menuId);
    setActiveIndex(0);
    setSubmenuOpen(false);
  };

  const runEntry = (entry: WindowsMenuEntry) => {
    if (!entry.enabled || !entry.id || entry.kind === 'submenu' || entry.kind === 'separator') {
      return;
    }
    if (EDIT_COMMANDS[entry.id] || entry.id.startsWith('windows-action:')) {
      onAction(entry.id);
      hideMenus();
      return;
    }
    void invoke('dispatch_app_menu_command', { command: entry.id }).catch(() => {});
    hideMenus();
  };

  useEffect(() => {
    if (!labelsVisible) return;
    rootRef.current
      ?.querySelector<HTMLButtonElement>(`[data-windows-menu="${focusedId}"]`)
      ?.focus();
  }, [focusedId, labelsVisible, openId]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!labelsVisibleRef.current) return;
      if (!rootRef.current?.contains(event.target as Node)) {
        hideMenus();
      }
    };

    const applyToggle = () => {
      if (labelsVisibleRef.current) hideMenus();
      else showLabels('file');
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Alt' && event.code !== 'AltRight' && event.location !== 2 && !event.ctrlKey) {
        if (altFallbackRef.current !== null) window.clearTimeout(altFallbackRef.current);
        altFallbackRef.current = window.setTimeout(() => {
          altFallbackRef.current = null;
          if (machineRef.current.altDown && !machineRef.current.chord && !machineRef.current.blocked) {
            machineRef.current = createAltMenuMachine();
            applyToggle();
          }
        }, 400);
      } else if (event.key !== 'Alt' && altFallbackRef.current !== null) {
        window.clearTimeout(altFallbackRef.current);
        altFallbackRef.current = null;
      }
      const step = reduceAltMenu(machineRef.current, {
        type: 'keydown',
        key: event.key,
        code: event.code,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        location: event.location,
        isComposing: event.isComposing,
      });
      machineRef.current = step.machine;

      if (step.action.type === 'toggle') {
        event.preventDefault();
        applyToggle();
        return;
      }
      if (step.action.type === 'open') {
        const letter = step.action.letter;
        const section = menus.find((item) => item.accessKey === letter);
        if (section) {
          event.preventDefault();
          openMenuById(section.id);
        }
        return;
      }

      if (!labelsVisibleRef.current) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        if (submenuOpen) {
          setSubmenuOpen(false);
          return;
        }
        if (openIdRef.current) {
          setOpenId(null);
          return;
        }
        hideMenus();
        return;
      }

      if (!openIdRef.current) {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault();
          const index = Math.max(
            0,
            menus.findIndex((section) => section.id === focusedId),
          );
          const delta = event.key === 'ArrowRight' ? 1 : -1;
          const next = menus[(index + delta + menus.length) % menus.length];
          if (next) setFocusedId(next.id);
          return;
        }
        if (event.key === 'Enter' || event.key === 'ArrowDown' || event.key === ' ') {
          event.preventDefault();
          openMenuById(focusedId);
        }
        return;
      }

      if (!openMenu) return;
      const selectable = openMenu.items
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => item.kind !== 'separator' && item.enabled);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const current = selectable.findIndex(({ index }) => index === activeIndex);
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const next = selectable[(Math.max(current, 0) + delta + selectable.length) % selectable.length];
        if (next) setActiveIndex(next.index);
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        const current = openMenu.items[activeIndex];
        if (current?.kind === 'submenu') {
          setSubmenuOpen(true);
          return;
        }
        const menuIndex = menus.findIndex((section) => section.id === openMenu.id);
        const next = menus[(menuIndex + 1) % menus.length];
        if (next) openMenuById(next.id);
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        if (submenuOpen) {
          setSubmenuOpen(false);
          return;
        }
        const menuIndex = menus.findIndex((section) => section.id === openMenu.id);
        const next = menus[(menuIndex - 1 + menus.length) % menus.length];
        if (next) openMenuById(next.id);
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        const current = openMenu.items[activeIndex];
        if (current?.kind === 'submenu') {
          setSubmenuOpen(true);
          return;
        }
        if (current) runEntry(current);
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (altFallbackRef.current !== null) {
        window.clearTimeout(altFallbackRef.current);
        altFallbackRef.current = null;
      }
      const step = reduceAltMenu(machineRef.current, {
        type: 'keyup',
        key: event.key,
        code: event.code,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        location: event.location,
        isComposing: event.isComposing,
      });
      machineRef.current = step.machine;
      if (step.action.type === 'toggle') {
        applyToggle();
      }
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [activeIndex, focusedId, menus, onAction, openMenu, submenuOpen]);

  if (!labelsVisible) {
    return <div ref={rootRef} data-testid="windows-menu-bar" hidden />;
  }

  return (
    <div
      ref={rootRef}
      data-testid="windows-menu-bar"
      className="windows-menu-bar flex h-full shrink-0 items-center pl-1"
    >
      {menus.map((section) => {
        const open = openId === section.id;
        return (
          <div key={section.id} className="relative h-full">
            <button
              type="button"
              data-windows-menu={section.id}
              aria-haspopup="menu"
              aria-expanded={open}
              className={cn(
                'windows-menu-bar-button h-full px-2.5 text-[12px] leading-none',
                (open || focusedId === section.id) && 'windows-menu-bar-button-open',
              )}
              onClick={() => {
                if (open) {
                  setOpenId(null);
                  return;
                }
                openMenuById(section.id);
              }}
              onMouseEnter={() => {
                setFocusedId(section.id);
                if (openId) openMenuById(section.id);
              }}
            >
              <AccessLabel text={section.title} accessKey={section.accessKey} />
            </button>
            {open ? (
              <div role="menu" aria-label={section.title} className="windows-menu-popup">
                {section.items.map((item, index) => {
                  if (item.kind === 'separator') {
                    return <div key={`sep-${index}`} role="separator" className="windows-menu-separator" />;
                  }
                  const active = index === activeIndex;
                  return (
                    <div key={item.id ?? index} className="relative">
                      <button
                        type="button"
                        role={item.kind === 'radio' ? 'menuitemradio' : 'menuitem'}
                        aria-checked={item.kind === 'radio' ? Boolean(item.checked) : undefined}
                        aria-disabled={!item.enabled}
                        disabled={!item.enabled}
                        className={cn('windows-menu-item', active && 'windows-menu-item-active')}
                        onMouseEnter={() => {
                          setActiveIndex(index);
                          setSubmenuOpen(item.kind === 'submenu');
                        }}
                        onClick={() => {
                          if (item.kind === 'submenu') {
                            setSubmenuOpen(true);
                            return;
                          }
                          runEntry(item);
                        }}
                      >
                        <span className="windows-menu-check">{item.kind === 'radio' && item.checked ? '✓' : ''}</span>
                        <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
                        {item.shortcut ? <span className="windows-menu-shortcut">{item.shortcut}</span> : null}
                        {item.kind === 'submenu' ? <span className="windows-menu-caret">▸</span> : null}
                      </button>
                      {item.kind === 'submenu' && submenuOpen && active ? (
                        <div role="menu" aria-label={item.label} className="windows-menu-popup windows-menu-submenu">
                          {(item.items ?? []).map((child) => (
                            <button
                              key={child.id}
                              type="button"
                              role="menuitem"
                              disabled={!child.enabled}
                              className="windows-menu-item"
                              onClick={() => runEntry(child)}
                            >
                              <span className="windows-menu-check" />
                              <span className="min-w-0 flex-1 truncate text-left">{child.label}</span>
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
