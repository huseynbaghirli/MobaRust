export type WebBookmark = { readonly id: string; readonly name: string; readonly url: string; readonly folder?: string };

/** Returns a clean http(s) address, adding https:// when the scheme is missing. */
export function normalizeWebUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(candidate);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function parseBookmarks(raw: string | null): WebBookmark[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.flatMap((item): WebBookmark[] => {
      const entry = item as Partial<WebBookmark>;
      const url = typeof entry.url === "string" ? normalizeWebUrl(entry.url) : null;
      const folder = typeof entry.folder === "string" && entry.folder.trim() ? entry.folder.trim().slice(0, 120) : undefined;
      return url && typeof entry.id === "string" && typeof entry.name === "string" ? [{ id: entry.id, name: entry.name.slice(0, 80), url, ...(folder ? { folder } : {}) }] : [];
    }).slice(0, 200);
  } catch {
    return [];
  }
}
