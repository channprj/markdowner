import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { WindowsMenuBar, type WindowsMenuSection } from './WindowsMenuBar';

const invokeMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: async () => () => {},
}));

const MODEL: WindowsMenuSection[] = [
  {
    id: 'file',
    title: 'File',
    accessKey: 'F',
    items: [
      {
        kind: 'command',
        id: 'new-document',
        label: 'New Document',
        shortcut: 'Ctrl+N',
        enabled: true,
      },
      {
        kind: 'command',
        id: 'save-active-document',
        label: 'Save',
        shortcut: 'Ctrl+S',
        enabled: false,
      },
      { kind: 'separator', enabled: true },
      {
        kind: 'submenu',
        id: 'open-recent',
        label: 'Open Recent',
        enabled: true,
        items: [{ kind: 'command', id: 'open-recent-empty', label: 'No Recent Documents', enabled: false }],
      },
    ],
  },
  {
    id: 'edit',
    title: 'Edit',
    accessKey: 'E',
    items: [{ kind: 'command', id: 'windows-edit:undo', label: 'Undo', shortcut: 'Ctrl+Z', enabled: true }],
  },
  {
    id: 'view',
    title: 'View',
    accessKey: 'V',
    items: [{ kind: 'command', id: 'mode-editor', label: 'Editor (Alt+2 · Ctrl+K Ctrl+E)', enabled: true }],
  },
];

describe('WindowsMenuBar', () => {
  afterEach(() => {
    cleanup();
    invokeMock.mockReset();
  });

  it('keeps File Edit View hidden until Alt is tapped', async () => {
    invokeMock.mockResolvedValue(MODEL);
    render(<WindowsMenuBar refreshKey="1" themeMode="manual" onAction={() => {}} />);

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('windows_app_menu_model');
    });
    expect(screen.queryByRole('button', { name: 'File' })).toBeNull();
    expect(screen.queryByRole('button', { name: /app menu/i })).toBeNull();
    expect(screen.getByTestId('windows-menu-bar')).toHaveAttribute('hidden');

    fireEvent.keyDown(window, { key: 'Alt', code: 'AltLeft', location: 1 });
    fireEvent.keyUp(window, { key: 'Alt', code: 'AltLeft', location: 1 });

    expect(await screen.findByRole('button', { name: 'File' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View' })).toBeInTheDocument();
  });

  it('reports menu visibility so the Windows title bar can collapse', async () => {
    invokeMock.mockResolvedValue(MODEL);
    const onVisibilityChange = vi.fn();
    render(
      <WindowsMenuBar
        refreshKey="1"
        themeMode="manual"
        onAction={() => {}}
        onVisibilityChange={onVisibilityChange}
      />,
    );
    await waitFor(() => {
      expect(onVisibilityChange).toHaveBeenCalledWith(false);
    });

    fireEvent.keyDown(window, { key: 'Alt', code: 'AltLeft', location: 1 });
    fireEvent.keyUp(window, { key: 'Alt', code: 'AltLeft', location: 1 });
    await waitFor(() => {
      expect(onVisibilityChange).toHaveBeenCalledWith(true);
    });
  });

  it('hides the menu labels when Alt is tapped again', async () => {
    invokeMock.mockResolvedValue(MODEL);
    render(<WindowsMenuBar refreshKey="1" themeMode="manual" onAction={() => {}} />);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('windows_app_menu_model');
    });

    fireEvent.keyDown(window, { key: 'Alt', code: 'AltLeft', location: 1 });
    fireEvent.keyUp(window, { key: 'Alt', code: 'AltLeft', location: 1 });
    expect(await screen.findByRole('button', { name: 'File' })).toBeInTheDocument();

    await new Promise((resolve) => setTimeout(resolve, 150));
    fireEvent.keyDown(window, { key: 'Alt', code: 'AltLeft', location: 1 });
    fireEvent.keyUp(window, { key: 'Alt', code: 'AltLeft', location: 1 });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'File' })).toBeNull();
    });
  });

  it('opens the File dropdown when the File label is clicked', async () => {
    invokeMock.mockResolvedValue(MODEL);
    render(<WindowsMenuBar refreshKey="1" themeMode="manual" onAction={() => {}} />);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('windows_app_menu_model');
    });
    fireEvent.keyDown(window, { key: 'Alt', code: 'AltLeft', location: 1 });
    fireEvent.keyUp(window, { key: 'Alt', code: 'AltLeft', location: 1 });
    fireEvent.click(await screen.findByRole('button', { name: 'File' }));
    expect(await screen.findByText('New Document')).toBeInTheDocument();
  });

  it('opens File with Alt+F and runs the highlighted command with Enter', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'windows_app_menu_model') return MODEL;
      return undefined;
    });
    render(<WindowsMenuBar refreshKey="1" themeMode="manual" onAction={() => {}} />);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('windows_app_menu_model');
    });
    await waitFor(() => {
      expect(screen.getByTestId('windows-menu-bar')).toBeInTheDocument();
    });
    await Promise.resolve();

    fireEvent.keyDown(window, { key: 'Alt', code: 'AltLeft', altKey: true, location: 1 });
    fireEvent.keyDown(window, { key: 'f', altKey: true });
    expect(await screen.findByRole('menu', { name: 'File' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /New Document/ })).toHaveTextContent('Ctrl+N');
    expect(screen.getByRole('menuitem', { name: /^Save/ })).toBeDisabled();
    fireEvent.keyDown(window, { key: 'Enter' });

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('dispatch_app_menu_command', { command: 'new-document' });
    });
    expect(screen.queryByRole('button', { name: 'File' })).toBeNull();
  });
});
