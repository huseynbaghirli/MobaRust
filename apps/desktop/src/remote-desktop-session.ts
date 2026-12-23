export type RemoteCursor =
  | { readonly kind: "default" }
  | { readonly kind: "hidden" }
  | { readonly kind: "bitmap"; readonly width: number; readonly height: number; readonly hotspotX: number; readonly hotspotY: number; readonly rgba: readonly number[] };

const MAX_REMEMBERED_HOSTS = 500;

/** Reads a stored host map and ignores anything malformed. */
export function parseHostMap<Value>(stored: string | null, valid: (value: unknown) => value is Value): Record<string, Value> {
  try {
    const parsed: unknown = JSON.parse(stored ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, Value] => valid(entry[1])));
  } catch {
    return {};
  }
}

export function withHost<Value>(map: Readonly<Record<string, Value>>, host: string, value: Value): Record<string, Value> {
  const others = Object.entries(map).filter(([key]) => key !== host);
  return Object.fromEntries([...others, [host, value] as const].slice(-MAX_REMEMBERED_HOSTS));
}

export const isFingerprint = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
export const isSwitch = (value: unknown): value is boolean => typeof value === "boolean";

/** The fingerprint the helper reports for a certificate it refused, or null for any other error. */
export function rejectedCertificate(message: string | null): string | null {
  return message?.match(/certificate is not trusted \(SHA-256 ([0-9a-f]{64})\)/)?.[1] ?? null;
}

/** The start of a fingerprint in readable groups: enough to compare by eye. */
export function shortFingerprint(fingerprint: string): string {
  return (fingerprint.slice(0, 32).toUpperCase().match(/.{4}/g) ?? []).join(" ");
}

/** The pane size in real pixels, so remote text is as sharp as local text. */
export function remoteDesktopScale(devicePixelRatio: number): number {
  const percent = Math.round((Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1) * 100);
  return Math.min(500, Math.max(100, percent));
}

/** Key presses that make Ctrl+Alt+Del, released in reverse order. */
export const CTRL_ALT_DEL: readonly string[] = ["ControlLeft", "AltLeft", "Delete"];
