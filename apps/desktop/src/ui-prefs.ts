/** Small choices of the interface. On its own, because the language is read before anything else. */
const PREFIX = "mobarust.ui.";

export function readUiPref(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(PREFIX + key) ?? null;
  } catch {
    return null;
  }
}

export function writeUiPref(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(PREFIX + key, value);
  } catch {
    // Preferences are conveniences; private or blocked storage is fine.
  }
}
