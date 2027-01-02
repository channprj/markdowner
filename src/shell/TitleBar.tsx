import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';

interface TitleBarProps {
  menu: ReactNode;
  leading?: ReactNode;
  collapsed?: boolean;
  onStartWindowDrag: (event: ReactPointerEvent<HTMLDivElement>) => void;
}

export function TitleBar({ menu, leading, collapsed = false, onStartWindowDrag }: TitleBarProps) {
  const apple = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform);

  return (
    <div
      data-testid="app-titlebar"
      data-collapsed={collapsed ? 'true' : undefined}
      className={
        collapsed
          ? 'h-0 overflow-hidden'
          : 'flex h-[35px] shrink-0 items-center border-b border-border/60 bg-background'
      }
    >
      {!collapsed && apple ? (
        <div
          data-tauri-drag-region
          className="h-full w-20 shrink-0"
          onPointerDown={onStartWindowDrag}
        />
      ) : null}
      {leading}
      {!collapsed ? (
        <div
          data-tauri-drag-region
          data-testid="app-titlebar-drag-region"
          className="h-full min-w-0 flex-1"
          onPointerDown={onStartWindowDrag}
        />
      ) : null}
      {!collapsed ? menu : null}
    </div>
  );
}
