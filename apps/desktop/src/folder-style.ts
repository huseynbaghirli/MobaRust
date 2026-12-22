export const FOLDER_ICON_IDS = ["folder", "server", "database", "cloud", "globe", "shield", "terminal", "star", "cpu", "building", "flask", "boxes"] as const;
export type FolderIconId = (typeof FOLDER_ICON_IDS)[number];

export const FOLDER_COLORS = ["#e8b84a", "#e5734f", "#d9577a", "#a574e0", "#5e8bea", "#3fb6c9", "#4fbf8a", "#8fbf4a", "#9aa4b2"] as const;

export type FolderStyle = { readonly color?: string; readonly icon?: FolderIconId; readonly image?: string };

/** Uploaded icons are stored as small PNG data URLs so they survive without any file on disk. */
export const MAX_FOLDER_IMAGE_CHARS = 16000;
const PNG_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

export function isFolderImage(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_FOLDER_IMAGE_CHARS && PNG_DATA_URL.test(value);
}
export type FolderStyles = Readonly<Record<string, FolderStyle>>;

const MAX_STYLED_FOLDERS = 1000;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function isIconId(value: unknown): value is FolderIconId {
  return typeof value === "string" && (FOLDER_ICON_IDS as readonly string[]).includes(value);
}

/** Parses the stored folder styles, dropping anything malformed. */
export function parseFolderStyles(raw: string | null): FolderStyles {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
  const result: Record<string, FolderStyle> = {};
  for (const [path, value] of Object.entries(parsed).slice(0, MAX_STYLED_FOLDERS)) {
    if (typeof value !== "object" || value === null) continue;
    const { color, icon, image } = value as { color?: unknown; icon?: unknown; image?: unknown };
    const style: FolderStyle = {
      ...(typeof color === "string" && HEX_COLOR.test(color) ? { color } : {}),
      ...(isIconId(icon) ? { icon } : {}),
      ...(isFolderImage(image) ? { image } : {}),
    };
    if (style.color || style.icon || style.image) result[path] = style;
  }
  return result;
}

/** Maps a path under `from` to the same position under `to`; null when unrelated. */
export function renamedPath(path: string, from: string, to: string): string | null {
  if (path === from) return to;
  return path.startsWith(`${from}/`) ? `${to}${path.slice(from.length)}` : null;
}

/** Moves every key at or below `from` to `to`, leaving the rest untouched. */
export function renameKeys<T>(map: Readonly<Record<string, T>>, from: string, to: string): Record<string, T> {
  const result: Record<string, T> = {};
  for (const [key, value] of Object.entries(map)) result[renamedPath(key, from, to) ?? key] = value;
  return result;
}

export function renameList(list: readonly string[], from: string, to: string): string[] {
  return list.map((item) => renamedPath(item, from, to) ?? item);
}

export type FolderNameCheck = { readonly ok: true; readonly name: string } | { readonly ok: false; readonly error: string };

export function checkFolderName(raw: string): FolderNameCheck {
  const name = raw.trim();
  if (!name) return { ok: false, error: "Folder name cannot be empty." };
  if (name.includes("/") || name.includes("\\")) return { ok: false, error: "Folder name cannot contain slashes." };
  if ([...name].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return { ok: false, error: "Folder name has invalid characters." };
  return { ok: true, name };
}
