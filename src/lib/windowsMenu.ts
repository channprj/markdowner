import { invoke } from '@tauri-apps/api/core';

import { isWindowsPlatform } from './platform';

export function installWindowsMenuAutoHide(): () => void {
  if (!isWindowsPlatform()) {
    return () => {};
  }

  const hideIfVisible = () => {
    void invoke<boolean>('windows_menu_visible')
      .then((visible) => {
        if (visible) {
          return invoke('hide_windows_menu');
        }
        return undefined;
      })
      .catch(() => {});
  };

  const onPointerDown = () => {
    hideIfVisible();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      hideIfVisible();
    }
  };

  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('keydown', onKeyDown, true);
  return () => {
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('keydown', onKeyDown, true);
  };
}
