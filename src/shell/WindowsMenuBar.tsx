import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import { cn } from '@/lib/utils';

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
  showAccessKeys,
}: {
  text: string;
  accessKey: string;
  showAccessKeys: boolean;
}) {
  const index = text.toLowerCase().indexOf(accessKey.toLowerCase());
  if (!showAccessKeys || index < 0) {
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

export function WindowsMenuBar({ refreshKey, themeMode, onAction }: WindowsMenuBarProps) {
  const [sections, setSections] = useState<WindowsMenuSection[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [submenuOpen, setSubmenuOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [showAccessKeys, setShowAccessKeys] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const altAloneRef = useRef(false);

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

  const closeMenus = () => {
    setOpenId(null);
    setSubmenuOpen(false);
    setShowAccessKeys(false);
  };

  const runEntry = (entry: WindowsMenuEntry) => {
    if (!entry.enabled || !entry.id || entry.kind === 'submenu' || entry.kind === 'separator') {
      return;
    }
    const edit = EDIT_COMMANDS[entry.id];
    if (edit) {
      document.execCommand(edit);
      closeMenus();
      return;
    }
    if (entry.id.startsWith('windows-action:')) {
      onAction(entry.id);
      closeMenus();
      return;
    }
    void invoke('dispatch_app_menu_command', { command: entry.id }).catch(() => {});
    closeMenus();
  };

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        closeMenus();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Alt') {
        altAloneRef.current = true;
        return;
      }
      if (event.altKey) {
        altAloneRef.current = false;
      }
      const letter = event.key.length === 1 ? event.key.toUpperCase() : '';
      if (event.altKey && !event.ctrlKey && !event.metaKey && (letter === 'F' || letter === 'E' || letter === 'V')) {
        const section = menus.find((item) => item.accessKey === letter);
        if (section) {
          event.preventDefault();
          setOpenId(section.id);
          setActiveIndex(0);
          setSubmenuOpen(false);
          setShowAccessKeys(true);
        }
        return;
      }
      if (!openId && !showAccessKeys) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        if (submenuOpen) {
          setSubmenuOpen(false);
          return;
        }
        closeMenus();
        return;
      }
      if (!openMenu) {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault();
          const index = menus.findIndex((section) => section.accessKey === 'F');
          const current = Math.max(0, index);
          const delta = event.key === 'ArrowRight' ? 1 : -1;
          const next = menus[(current + delta + menus.length) % menus.length];
          if (next) {
            setOpenId(next.id);
            setActiveIndex(0);
          }
        }
        return;
      }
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
        if (next) {
          setOpenId(next.id);
          setActiveIndex(0);
          setSubmenuOpen(false);
        }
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
        if (next) {
          setOpenId(next.id);
          setActiveIndex(0);
          setSubmenuOpen(false);
        }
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
      if (event.key !== 'Alt') return;
      if (altAloneRef.current) {
        setShowAccessKeys(true);
        setOpenId(null);
        rootRef.current?.querySelector<HTMLButtonElement>('[data-windows-menu="file"]')?.focus();
      }
      altAloneRef.current = false;
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [activeIndex, menus, onAction, openId, openMenu, showAccessKeys, submenuOpen]);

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
                open && 'windows-menu-bar-button-open',
              )}
              onClick={() => {
                setOpenId(open ? null : section.id);
                setActiveIndex(0);
                setSubmenuOpen(false);
                setShowAccessKeys(false);
              }}
              onMouseEnter={() => {
                if (openId) {
                  setOpenId(section.id);
                  setActiveIndex(0);
                  setSubmenuOpen(false);
                }
              }}
            >
              <AccessLabel text={section.title} accessKey={section.accessKey} showAccessKeys={showAccessKeys || open} />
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
