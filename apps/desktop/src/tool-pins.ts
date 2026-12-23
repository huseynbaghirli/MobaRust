/** Tools that can be pinned to the main toolbar. The order here is the menu order. */
export const TOOL_IDS = ["macros", "snippets", "vault", "keygen", "scanner", "wol", "diagnostics", "text", "diff", "audit"] as const;
export type ToolId = typeof TOOL_IDS[number];

export function parsePinnedTools(raw: string | null | undefined): readonly ToolId[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    const known = new Set<string>(TOOL_IDS);
    const seen = new Set<string>();
    const result: ToolId[] = [];
    for (const entry of value) {
      if (typeof entry !== "string" || !known.has(entry) || seen.has(entry)) continue;
      seen.add(entry);
      result.push(entry as ToolId);
    }
    return result;
  } catch {
    return [];
  }
}

/** Returns a new list with the tool added (at the end) or removed. */
export function togglePinnedTool(pinned: readonly ToolId[], id: ToolId): readonly ToolId[] {
  return pinned.includes(id) ? pinned.filter((entry) => entry !== id) : [...pinned, id];
}
