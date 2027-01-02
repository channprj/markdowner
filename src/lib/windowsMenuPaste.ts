export function insertClipboardText(
  text: string,
  insert: (value: string) => void,
): boolean {
  if (!text) return false;
  insert(text);
  return true;
}
