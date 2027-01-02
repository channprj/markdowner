import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { WindowsMenuBar, type WindowsMenuSection } from './WindowsMenuBar';

const invokeMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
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

  it('renders File Edit View from the native menu model and hides disabled commands', async () => {
    invokeMock.mockResolvedValue(MODEL);
    render(<WindowsMenuBar refreshKey="1" themeMode="manual" onAction={() => {}} />);

    expect(await screen.findByRole('button', { name: 'File' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /app menu/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'File' }));
    expect(screen.getByRole('menuitem', { name: /New Document/ })).toHaveTextContent('Ctrl+N');
    expect(screen.getByRole('menuitem', { name: /^Save/ })).toBeDisabled();
  });

  it('opens File with Alt+F and runs the highlighted command with Enter', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'windows_app_menu_model') return MODEL;
      return undefined;
    });
    render(<WindowsMenuBar refreshKey="1" themeMode="manual" onAction={() => {}} />);
    await screen.findByRole('button', { name: 'File' });

    fireEvent.keyDown(window, { key: 'f', altKey: true });
    expect(await screen.findByRole('menu', { name: 'File' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Enter' });

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('dispatch_app_menu_command', { command: 'new-document' });
    });
  });
});
