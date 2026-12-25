/** Tells about newer releases. It never downloads or installs anything. */
declare const __RELEASES__: string;

/** `owner/name` of the repository this copy was built from, or empty. */
export const RELEASES = typeof __RELEASES__ === "string" && /^[\w.-]+\/[\w.-]+$/.test(__RELEASES__) ? __RELEASES__ : "";

const DAY = 24 * 60 * 60 * 1000;

/** Only plain versions such as `v1.2.3`; previews are not offered. */
export function versionOf(tag: unknown): string | null {
  return typeof tag === "string" ? tag.match(/^v?(\d{1,5}\.\d{1,5}\.\d{1,5})$/)?.[1] ?? null : null;
}

export function isNewer(found: string, current: string): boolean {
  const [a, b] = [found, current].map((version) => version.split(/[.+-]/).slice(0, 3).map(Number));
  const index = a.findIndex((part, at) => part !== b[at]);
  return index >= 0 && a[index] > b[index];
}

export const isDue = (last: string | null, now: number): boolean => {
  const at = Number(last);
  return !last || !Number.isFinite(at) || at > now || now - at >= DAY;
};

/** The address is built here, so an answer can never choose the page that opens. */
export const releasePage = (version: string) => `https://github.com/${RELEASES}/releases/tag/v${version}`;

export async function newestVersion(): Promise<string | null> {
  const answer = await fetch(`https://api.github.com/repos/${RELEASES}/releases/latest`, { headers: { Accept: "application/vnd.github+json" }, credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(10_000) });
  if (answer.status === 404) return null; // No release yet.
  if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
  return versionOf((await answer.json() as { tag_name?: unknown }).tag_name);
}
