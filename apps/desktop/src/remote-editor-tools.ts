// Pure text helpers behind the remote editor's menus (find, line endings, formatting).
// Every function returns new text and never touches the DOM, so they are unit-testable.

export type LineEnding = "lf" | "crlf" | "cr";
export type DetectedLineEnding = LineEnding | "mixed" | "none";

const LINE_ENDING_VALUE: Record<LineEnding, string> = { lf: "\n", crlf: "\r\n", cr: "\r" };
const ANY_LINE_ENDING = /\r\n?|\n/g;

export function detectLineEnding(text: string): DetectedLineEnding {
  const endings = new Set<string>();
  for (const [ending] of text.matchAll(ANY_LINE_ENDING)) endings.add(ending);
  if (endings.size === 0) return "none";
  if (endings.size > 1) return "mixed";
  const [only] = endings;
  return only === "\r\n" ? "crlf" : only === "\r" ? "cr" : "lf";
}

export function convertLineEnding(text: string, to: LineEnding): string {
  return text.replace(ANY_LINE_ENDING, LINE_ENDING_VALUE[to]);
}

export interface FindOptions {
  matchCase: boolean;
  regex: boolean;
}

export interface TextMatch {
  start: number;
  end: number;
}

export interface FindResult {
  matches: TextMatch[];
  /** Set when the query is not a valid regular expression. */
  error: string | null;
}

/** Keeps a pathological pattern from freezing the editor. */
export const MAX_FIND_MATCHES = 20_000;

function buildPattern(query: string, options: FindOptions): RegExp {
  if (options.regex) return new RegExp(query, options.matchCase ? "gm" : "gim");
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(literal, options.matchCase ? "gu" : "giu");
}

export function findMatches(text: string, query: string, options: FindOptions): FindResult {
  if (!query) return { matches: [], error: null };
  let pattern: RegExp;
  try {
    pattern = buildPattern(query, options);
  } catch (error) {
    return { matches: [], error: error instanceof Error ? error.message : "Invalid pattern" };
  }
  const matches: TextMatch[] = [];
  let found = pattern.exec(text);
  while (found && matches.length < MAX_FIND_MATCHES) {
    matches.push({ start: found.index, end: found.index + found[0].length });
    if (found[0].length === 0) pattern.lastIndex += 1;
    found = pattern.exec(text);
  }
  return { matches, error: null };
}

/** The index of the first match at or after `from`, wrapping to the start. */
export function nextMatchIndex(matches: readonly TextMatch[], from: number): number {
  if (matches.length === 0) return -1;
  const index = matches.findIndex((match) => match.start >= from);
  return index === -1 ? 0 : index;
}

/** The index of the last match that ends at or before `before`, wrapping to the end. */
export function previousMatchIndex(matches: readonly TextMatch[], before: number): number {
  if (matches.length === 0) return -1;
  for (let index = matches.length - 1; index >= 0; index -= 1) {
    if (matches[index].end <= before) return index;
  }
  return matches.length - 1;
}

/** Expands `$&`, `$1`, `$<name>` and `$$` the way String.replace does. */
function expandReplacement(template: string, groups: readonly (string | undefined)[], named: Record<string, string> | undefined): string {
  return template.replace(/\$(\$|&|\d{1,2}|<[^>]*>)/g, (token, key: string) => {
    if (key === "$") return "$";
    if (key === "&") return groups[0] ?? "";
    if (key.startsWith("<")) return named?.[key.slice(1, -1)] ?? "";
    const index = Number(key);
    return index > 0 && index < groups.length ? groups[index] ?? "" : token;
  });
}

/**
 * Replaces every match, or only the match at `onlyIndex`.
 * Returns the text unchanged when the pattern is invalid.
 */
export function replaceMatches(text: string, query: string, replacement: string, options: FindOptions, onlyIndex?: number): string {
  if (!query) return text;
  let pattern: RegExp;
  try {
    pattern = buildPattern(query, options);
  } catch {
    return text;
  }
  let seen = -1;
  return text.replace(pattern, (...args: unknown[]) => {
    seen += 1;
    const match = args[0] as string;
    if (onlyIndex !== undefined && seen !== onlyIndex) return match;
    if (!options.regex) return replacement;
    const last = args[args.length - 1];
    const named = typeof last === "object" && last !== null ? last as Record<string, string> : undefined;
    const groupEnd = args.findIndex((value) => typeof value === "number");
    return expandReplacement(replacement, args.slice(0, groupEnd) as string[], named);
  });
}

export function lineOfOffset(text: string, offset: number): number {
  let line = 1;
  const limit = Math.min(Math.max(offset, 0), text.length);
  for (let index = 0; index < limit; index += 1) if (text[index] === "\n") line += 1;
  return line;
}

/** Offset of the first character of a 1-based line, clamped to the last line. */
export function lineStartOffset(text: string, line: number): number {
  let current = 1;
  let index = 0;
  while (current < line) {
    const next = text.indexOf("\n", index);
    if (next === -1) return index;
    index = next + 1;
    current += 1;
  }
  return index;
}

export interface Selection {
  start: number;
  end: number;
}

export interface EditResult {
  text: string;
  selection: Selection;
}

/** Widens a selection to whole lines; the trailing newline is not included. */
export function expandToLines(text: string, selection: Selection): Selection {
  const start = text.lastIndexOf("\n", Math.max(selection.start - 1, 0)) + 1;
  const adjustedStart = selection.start === 0 ? 0 : start;
  const endSearch = selection.end > selection.start && text[selection.end - 1] === "\n" ? selection.end - 1 : selection.end;
  const newline = text.indexOf("\n", endSearch);
  return { start: adjustedStart, end: newline === -1 ? text.length : newline };
}

/**
 * Applies `transform` to the selected region. With `unit: "lines"` the region is
 * widened to whole lines; an empty selection means the whole document.
 */
export function transformRegion(text: string, selection: Selection, unit: "lines" | "exact", transform: (region: string) => string): EditResult {
  const hasSelection = selection.end > selection.start;
  const region: Selection = !hasSelection
    ? { start: 0, end: text.length }
    : unit === "lines" ? expandToLines(text, selection) : selection;
  const replaced = transform(text.slice(region.start, region.end));
  return {
    text: text.slice(0, region.start) + replaced + text.slice(region.end),
    selection: { start: region.start, end: region.start + replaced.length },
  };
}

export function tabsToSpaces(text: string, width: number): string {
  return text.split("\n").map((line) => {
    let column = 0;
    let out = "";
    for (const char of line) {
      if (char === "\t") {
        const fill = width - (column % width);
        out += " ".repeat(fill);
        column += fill;
      } else {
        out += char;
        column += 1;
      }
    }
    return out;
  }).join("\n");
}

export function leadingSpacesToTabs(text: string, width: number): string {
  return text.split("\n").map((line) => {
    const lead = /^ +/.exec(line)?.[0] ?? "";
    const tabs = Math.floor(lead.length / width);
    return "\t".repeat(tabs) + lead.slice(tabs * width) + line.slice(lead.length);
  }).join("\n");
}

export function sortLines(text: string, descending: boolean): string {
  const trailing = text.endsWith("\n");
  const lines = (trailing ? text.slice(0, -1) : text).split("\n");
  lines.sort((first, second) => first.localeCompare(second, undefined, { numeric: true, sensitivity: "base" }));
  if (descending) lines.reverse();
  return lines.join("\n") + (trailing ? "\n" : "");
}

export function uniqueLines(text: string): string {
  const seen = new Set<string>();
  return text.split("\n").filter((line) => {
    if (line === "" || !seen.has(line)) {
      seen.add(line);
      return true;
    }
    return false;
  }).join("\n");
}

export function trimTrailingWhitespace(text: string): string {
  return text.split("\n").map((line) => line.replace(/[ \t]+$/, "")).join("\n");
}

export function changeCase(text: string, to: "upper" | "lower"): string {
  return to === "upper" ? text.toUpperCase() : text.toLowerCase();
}

export function indentLines(text: string, unit: string): string {
  return text.split("\n").map((line) => (line ? unit + line : line)).join("\n");
}

export function outdentLines(text: string, width: number): string {
  const lead = new RegExp(`^(?:\\t| {1,${width}})`);
  return text.split("\n").map((line) => line.replace(lead, "")).join("\n");
}

/**
 * Marks spaces, tabs and line ends inside already-escaped highlight HTML.
 * Tags are left alone, so token spans keep working.
 */
export function markWhitespace(html: string): string {
  return html
    .replace(/(<[^>]*>)|([ \t])/g, (_, tag: string | undefined, space: string | undefined) => {
      if (tag) return tag;
      return space === "\t"
        ? '<span class="remote-editor-ws-tab">\t</span>'
        : '<span class="remote-editor-ws">\u00b7</span>';
    })
    .replace(/\n/g, '<span class="remote-editor-ws-eol">\u00b6</span>\n');
}
