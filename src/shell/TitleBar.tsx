import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';

interface TitleBarProps {
  menu: ReactNode;
  leading?: ReactNode;
  collapsed?: boolean;
  onStartWindowDrag: (event: ReactPointerEvent<HTMLDivElement>) => void;
}

export function TitleBar({ menu, leading, collapsed = false, onStartWindowDrag }: TitleBarProps) {
  if (collapsed) {
    return (
      <div data-testid="app-titlebar" data-collapsed="true" className="h-0 overflow-hidden">
        {leading}
      </div>
    );
  }

  return (
    <div
      data-testid="app-titlebar"
      className="flex h-[35px] shrink-0 items-center border-b border-border/60 bg-background"
    >
      {typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? (
        <div
          data-tauri-drag-region
          className="h-full w-20 shrink-0"
          onPointerDown={onStartWindowDrag}
        />
      ) : null}
      {leading}
      <div
        data-tauri-drag-region
        data-testid="app-titlebar-drag-region"
        className="h-full min-w-0 flex-1"
        onPointerDown={onStartWindowDrag}
      />
      {menu}
    </div>
  );
}
