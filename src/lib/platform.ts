/** Platform helpers for shortcut labels and Windows/macOS copy. */

export function isApplePlatform(
  platform = typeof navigator === 'undefined' ? '' : navigator.platform,
): boolean {
  return /Mac|iPhone|iPad|iPod/.test(platform);
}

export function isWindowsPlatform(
  platform = typeof navigator === 'undefined' ? '' : navigator.platform,
  userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent,
): boolean {
  return /Win/i.test(platform) || /Windows/i.test(userAgent);
}

export function commandModifierLabel(platform?: string): 'Cmd' | 'Ctrl' {
  return isApplePlatform(platform) ? 'Cmd' : 'Ctrl';
}

export function formatModShortcut(keys: string, platform?: string): string {
  return `${commandModifierLabel(platform)}+${keys}`;
}

export function shortcutTitle(action: string, keys: string, platform?: string): string {
  return `${action} (${formatModShortcut(keys, platform)})`;
}

export function fileManagerName(platform?: string): 'Finder' | 'File Explorer' {
  return isApplePlatform(platform) ? 'Finder' : 'File Explorer';
}

export function formatOptionShortcut(text: string, platform?: string): string {
  return isApplePlatform(platform) ? text : text.replace(/Opt\+/g, 'Alt+');
}

export function credentialStoreName(platform?: string): string {
  return isApplePlatform(platform) ? 'macOS Keychain' : 'Windows Credential Manager';
}
