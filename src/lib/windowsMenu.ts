import { invoke } from '@tauri-apps/api/core';

import { isWindowsPlatform } from './platform';

export function installWindowsMenuAutoHide(): () => void {
  if (!isWindowsPlatform()) {
    return () => {};
  }

  let altAlone = false;
  let altTimer: number | null = null;

  const clearAltTimer = () => {
    if (altTimer !== null) {
      window.clearTimeout(altTimer);
      altTimer = null;
    }
  };

  const toggleMenu = () => {
    void invoke('toggle_windows_menu').catch(() => {});
  };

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
    if (event.key === 'Alt') {
      altAlone = true;
      clearAltTimer();
      // WebView2 often drops Alt keyup, so fall back to a short timer.
      altTimer = window.setTimeout(() => {
        altTimer = null;
        if (altAlone) {
          toggleMenu();
          altAlone = false;
        }
      }, 250);
      return;
    }
    if (event.key === 'Escape') {
      hideIfVisible();
      return;
    }
    if (event.altKey) {
      altAlone = false;
      clearAltTimer();
      const letter = event.key.length === 1 ? event.key.toUpperCase() : '';
      if (!event.ctrlKey && !event.metaKey && !event.shiftKey && (letter === 'F' || letter === 'E' || letter === 'V')) {
        event.preventDefault();
        void invoke('open_windows_menu', { letter }).catch(() => {});
      }
    }
  };

  const onKeyUp = (event: KeyboardEvent) => {
    if (event.key !== 'Alt') {
      return;
    }
    const shouldToggle = altAlone && altTimer !== null;
    clearAltTimer();
    if (shouldToggle) {
      toggleMenu();
    }
    altAlone = false;
  };

  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  return () => {
    clearAltTimer();
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
  };
}
