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
