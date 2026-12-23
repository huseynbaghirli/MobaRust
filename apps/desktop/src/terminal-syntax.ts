export type SyntaxMode = "default" | "keywords" | "shell" | "cisco" | "perl" | "sql";

/** Names of terminal palette colours, so highlighting follows the chosen theme. */
export const HIGHLIGHT_COLORS = ["red", "yellow", "green", "cyan", "blue", "magenta", "brightBlack"] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

export type SyntaxSpan = { readonly start: number; readonly end: number; readonly color: HighlightColor };
export type HighlightWord = { readonly text: string; readonly color: HighlightColor };
export type HighlightSettings = { readonly mode: SyntaxMode; readonly words: readonly HighlightWord[] };

type Rule = { readonly pattern: RegExp; readonly color: HighlightColor };

export const MAX_HIGHLIGHT_WORDS = 50;
export const MAX_HIGHLIGHT_WORD_LENGTH = 64;
export const DEFAULT_SYNTAX_MODE: SyntaxMode = "keywords";

export const SYNTAX_MODES: ReadonlyArray<{ readonly id: SyntaxMode; readonly label: string }> = [
  { id: "default", label: "Off" },
  { id: "keywords", label: "Logs: errors, warnings, IPs" },
  { id: "shell", label: "Unix shell script" },
  { id: "cisco", label: "Cisco (network configuration)" },
  { id: "perl", label: "Perl syntax" },
  { id: "sql", label: "SQL syntax" },
];

const STRINGS: Rule = { pattern: /"[^"]*"|'[^']*'/g, color: "green" };

// An address with an optional port or prefix length. Version-like runs such as 1.2.3.4.5 are left alone.
const OCTET = "(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)";
const IP_ADDRESS: Rule = { pattern: new RegExp(`(?<![\\w.])(?:${OCTET}\\.){3}${OCTET}(?::\\d{1,5}|/\\d{1,2})?(?!\\.?\\w)`, "g"), color: "cyan" };

// Skips file names such as error.log and counters that report nothing: "0 errors", "failed=0".
const logWord = (words: string) => new RegExp(`(?<![\\w./-])(?<!\\b0 (?=errors|failed|failures|warnings))(?:${words})(?!-?\\w|\\.\\w|\\s*[=:]\\s*0\\b)`, "gi");

const RULES: Readonly<Record<Exclude<SyntaxMode, "default">, readonly Rule[]>> = {
  keywords: [
    { pattern: /\b[A-Z]\w*(?:Exception|Error)\b/g, color: "red" },
    { pattern: logWord("errors?|err|failed|failures?|fatal|denied|refused|critical|crit|emerg|panic|exception|unreachable"), color: "red" },
    { pattern: logWord("warn|warnings?|deprecated|timeout|timed out"), color: "yellow" },
    { pattern: logWord("success|successful|successfully|ok|passed|done|started|connected|active"), color: "green" },
    { pattern: /\b(?:INFO|NOTICE)\b/g, color: "blue" },
    { pattern: /\b(?:DEBUG|TRACE)\b/g, color: "brightBlack" },
    IP_ADDRESS,
  ],
  shell: [
    { pattern: /#.*$/g, color: "brightBlack" },
    STRINGS,
    { pattern: /\$\{?\w+\}?/g, color: "magenta" },
    { pattern: /\b(?:if|then|else|elif|fi|for|in|do|done|while|case|esac|function|export|echo|sudo|exit|return)\b/g, color: "blue" },
  ],
  cisco: [
    { pattern: /^\s*!.*$/g, color: "brightBlack" },
    IP_ADDRESS,
    { pattern: /\b(?:no shutdown|permit)\b/g, color: "green" },
    { pattern: /\b(?:shutdown|deny)\b/g, color: "red" },
    { pattern: /\b(?:interface|router|vlan|access-list|ip address|ip route|hostname|line vty|enable secret|switchport)\b/g, color: "blue" },
  ],
  perl: [
    { pattern: /#.*$/g, color: "brightBlack" },
    STRINGS,
    { pattern: /[$@%]\w+/g, color: "magenta" },
    { pattern: /\b(?:my|our|local|sub|use|package|if|elsif|else|unless|foreach|for|while|return|print|die|require)\b/g, color: "blue" },
  ],
  sql: [
    { pattern: /--.*$/g, color: "brightBlack" },
    STRINGS,
    { pattern: /\b\d+(?:\.\d+)?\b/g, color: "cyan" },
    { pattern: /\b(?:select|from|where|insert|into|values|update|set|delete|create|alter|drop|table|index|join|left|right|inner|outer|on|group by|order by|having|limit|and|or|not|null|as|distinct|union)\b/gi, color: "blue" },
  ],
};

export function isSyntaxMode(value: string | null): value is SyntaxMode {
  return SYNTAX_MODES.some((mode) => mode.id === value);
}

/** Matches the user's text literally and as a whole word, in any letter case. */
function wordRule({ text, color }: HighlightWord): Rule {
  const literal = text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  const before = /^[\p{L}\p{N}_]/u.test(text) ? "(?<![\\p{L}\\p{N}_])" : "";
  const after = /[\p{L}\p{N}_]$/u.test(text) ? "(?![\\p{L}\\p{N}_])" : "";
  return { pattern: new RegExp(before + literal + after, "giu"), color };
}

/** The user's own words come first, so they win over the built-in rules. */
export function highlightRules({ mode, words }: HighlightSettings): readonly Rule[] {
  return mode === "default" ? [] : [...words.map(wordRule), ...RULES[mode]];
}

/** Returns non-overlapping coloured spans for one terminal line. Earlier rules win. */
export function highlightLine(line: string, rules: readonly Rule[]): SyntaxSpan[] {
  if (rules.length === 0 || !line.trim()) return [];
  const taken = new Array<boolean>(line.length).fill(false);
  const spans: SyntaxSpan[] = [];
  for (const rule of rules) {
    for (const match of line.matchAll(rule.pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (end <= start || taken.slice(start, end).some(Boolean)) continue;
      taken.fill(true, start, end);
      spans.push({ start, end, color: rule.color });
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

/** Drops blanks, duplicates and malformed entries, and keeps the list within its limits. */
export function cleanHighlightWords(value: unknown): HighlightWord[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const words: HighlightWord[] = [];
  for (const entry of value as Partial<Record<keyof HighlightWord, unknown>>[]) {
    if (words.length >= MAX_HIGHLIGHT_WORDS) break;
    if (typeof entry?.text !== "string") continue;
    const text = entry.text.trim().slice(0, MAX_HIGHLIGHT_WORD_LENGTH);
    const color = HIGHLIGHT_COLORS.find((name) => name === entry.color);
    if (!text || !color || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    words.push({ text, color });
  }
  return words;
}

export function highlightSettingsFromPrefs(mode: string | null, words: string | null): HighlightSettings {
  let parsed: unknown = [];
  try { parsed = JSON.parse(words ?? "[]"); } catch { /* an unreadable list counts as empty */ }
  return { mode: isSyntaxMode(mode) ? mode : DEFAULT_SYNTAX_MODE, words: cleanHighlightWords(parsed) };
}
