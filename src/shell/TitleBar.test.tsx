import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TitleBar } from './TitleBar';

function renderTitleBar() {
  const props = {
    onStartWindowDrag: vi.fn(),
  };

  const { container } = render(
    <TitleBar
      onStartWindowDrag={props.onStartWindowDrag}
      menu={<button type="button">App menu</button>}
    />,
  );

  return { ...props, container };
}

describe('TitleBar', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders fixed titlebar drag regions and the menu slot', () => {
    const { container } = renderTitleBar();

    const titlebar = screen.getByTestId('app-titlebar');
    const dragRegions = container.querySelectorAll('[data-tauri-drag-region]');

    expect(titlebar).toHaveClass('h-[35px]');
    const apple = /Mac|iPhone|iPad|iPod/.test(navigator.platform);
    expect(dragRegions).toHaveLength(apple ? 2 : 1);
    if (apple) {
      expect(dragRegions[0]).toHaveClass('w-20');
    }
    expect(screen.getByTestId('app-titlebar-drag-region')).toHaveClass('flex-1');
    expect(within(titlebar).getByRole('button', { name: /^app menu$/i })).toBeInTheDocument();
  });

  it('keeps the macOS title bar layout with the trailing menu slot', () => {
    const platform = navigator.platform;
    Object.defineProperty(navigator, 'platform', { configurable: true, value: 'MacIntel' });
    renderTitleBar();

    const titlebar = screen.getByTestId('app-titlebar');
    expect(titlebar.querySelector('[data-windows-menu]')).toBeNull();
    expect(within(titlebar).getByRole('button', { name: /^app menu$/i })).toBeInTheDocument();
    expect(titlebar.querySelectorAll('[data-tauri-drag-region]')).toHaveLength(2);
    Object.defineProperty(navigator, 'platform', { configurable: true, value: platform });
  });

  it('collapses the Windows title bar to zero height while menus are hidden', () => {
    render(
      <TitleBar
        collapsed
        onStartWindowDrag={() => {}}
        leading={<div data-testid="windows-menu-bar" hidden />}
        menu={null}
      />,
    );

    const titlebar = screen.getByTestId('app-titlebar');
    expect(titlebar).toHaveAttribute('data-collapsed', 'true');
    expect(titlebar).toHaveClass('h-0');
    expect(titlebar).not.toHaveClass('h-[35px]');
    expect(screen.queryByTestId('app-titlebar-drag-region')).toBeNull();
    expect(screen.getByTestId('windows-menu-bar')).toBeInTheDocument();
  });

  it('keeps the macOS title bar free of Windows menu labels', () => {
    const platform = navigator.platform;
    Object.defineProperty(navigator, 'platform', { configurable: true, value: 'MacIntel' });
    render(
      <TitleBar
        onStartWindowDrag={() => {}}
        menu={<button type="button">App menu</button>}
      />,
    );

    const titlebar = screen.getByTestId('app-titlebar');
    expect(within(titlebar).queryByTestId('windows-menu-bar')).toBeNull();
    expect(within(titlebar).queryByRole('button', { name: 'File' })).toBeNull();
    expect(within(titlebar).getByRole('button', { name: /^app menu$/i })).toBeInTheDocument();
    Object.defineProperty(navigator, 'platform', { configurable: true, value: platform });
  });

  it('routes pointer down from both drag regions', () => {
    const { container, onStartWindowDrag } = renderTitleBar();
    const dragRegions = container.querySelectorAll('[data-tauri-drag-region]');

    fireEvent.pointerDown(dragRegions[0], { button: 0 });
    if (dragRegions[1]) {
      fireEvent.pointerDown(dragRegions[1], { button: 0 });
    }

    expect(onStartWindowDrag).toHaveBeenCalledTimes(dragRegions.length);
  });
});
