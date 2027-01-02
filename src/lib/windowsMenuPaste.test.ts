import { describe, expect, it, vi } from 'vitest';

import { insertClipboardText } from './windowsMenuPaste';

describe('insertClipboardText', () => {
  it('inserts clipboard text at the restored editor selection', () => {
    const insert = vi.fn();
    expect(insertClipboardText('pasted text', insert)).toBe(true);
    expect(insert).toHaveBeenCalledWith('pasted text');
  });

  it('does nothing when the clipboard is empty', () => {
    const insert = vi.fn();
    expect(insertClipboardText('', insert)).toBe(false);
    expect(insert).not.toHaveBeenCalled();
  });
});
