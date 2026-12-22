export type SyntaxMode = "default" | "keywords" | "shell" | "cisco" | "perl" | "sql";

export type SyntaxSpan = { readonly start: number; readonly end: number; readonly color: string };

type Rule = { readonly pattern: RegExp; readonly color: string };

const RED = "#f87171";
const AMBER = "#fbbf24";
const GREEN = "#4ade80";
const BLUE = "#60a5fa";
const PURPLE = "#c084fc";
const CYAN = "#22d3ee";
const GREY = "#8b949e";

export const SYNTAX_MODES: ReadonlyArray<{ readonly id: SyntaxMode; readonly label: string }> = [
  { id: "default", label: "Default" },
  { id: "keywords", label: "Error/Warning/Success keywords" },
  { id: "shell", label: "Unix shell script" },
  { id: "cisco", label: "Cisco (network configuration)" },
  { id: "perl", label: "Perl syntax" },
  { id: "sql", label: "SQL syntax" },
];

const STRINGS: Rule = { pattern: /"[^"]*"|'[^']*'/g, color: GREEN };

const RULES: Readonly<Record<Exclude<SyntaxMode, "default">, readonly Rule[]>> = {
  keywords: [
    { pattern: /\b(?:error|errors|failed|failure|fatal|denied|refused|critical|panic|exception)\b/gi, color: RED },
    { pattern: /\b(?:warn|warning|warnings|deprecated|timeout)\b/gi, color: AMBER },
    { pattern: /\b(?:success|successful|successfully|ok|passed|done|started|connected|active)\b/gi, color: GREEN },
  ],
  shell: [
    { pattern: /#.*$/g, color: GREY },
    STRINGS,
    { pattern: /\$\{?\w+\}?/g, color: PURPLE },
    { pattern: /\b(?:if|then|else|elif|fi|for|in|do|done|while|case|esac|function|export|echo|sudo|exit|return)\b/g, color: BLUE },
  ],
  cisco: [
    { pattern: /^\s*!.*$/g, color: GREY },
    { pattern: /\b\d{1,3}(?:\.\d{1,3}){3}\b/g, color: CYAN },
    { pattern: /\b(?:shutdown)\b/g, color: RED },
    { pattern: /\b(?:no shutdown|permit)\b/g, color: GREEN },
    { pattern: /\bdeny\b/g, color: RED },
    { pattern: /\b(?:interface|router|vlan|access-list|ip address|ip route|hostname|line vty|enable secret|switchport)\b/g, color: BLUE },
  ],
  perl: [
    { pattern: /#.*$/g, color: GREY },
    STRINGS,
    { pattern: /[$@%]\w+/g, color: PURPLE },
    { pattern: /\b(?:my|our|local|sub|use|package|if|elsif|else|unless|foreach|for|while|return|print|die|require)\b/g, color: BLUE },
  ],
  sql: [
    { pattern: /--.*$/g, color: GREY },
    STRINGS,
    { pattern: /\b\d+(?:\.\d+)?\b/g, color: CYAN },
    { pattern: /\b(?:select|from|where|insert|into|values|update|set|delete|create|alter|drop|table|index|join|left|right|inner|outer|on|group by|order by|having|limit|and|or|not|null|as|distinct|union)\b/gi, color: BLUE },
  ],
};

export function isSyntaxMode(value: string | null): value is SyntaxMode {
  return SYNTAX_MODES.some((mode) => mode.id === value);
}

/** Returns non-overlapping coloured spans for one terminal line. Earlier rules win. */
export function highlightLine(line: string, mode: SyntaxMode): SyntaxSpan[] {
  if (mode === "default" || !line.trim()) return [];
  const taken = new Array<boolean>(line.length).fill(false);
  const spans: SyntaxSpan[] = [];
  for (const rule of RULES[mode]) {
    for (const match of line.matchAll(new RegExp(rule.pattern.source, rule.pattern.flags))) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      if (end <= start || taken.slice(start, end).some(Boolean)) continue;
      taken.fill(true, start, end);
      spans.push({ start, end, color: rule.color });
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}
