export type RemoteEditorLanguage = "plain" | "shell" | "json" | "yaml" | "ini";

/** Read a replacement before discarding the draft, on the approved connection. */
export async function reloadRemoteEditorDocument<T>({ dirty, confirmDiscard, stillConnected, read }: {
  dirty: boolean;
  confirmDiscard: () => Promise<boolean>;
  stillConnected: () => boolean;
  read: () => Promise<T>;
}): Promise<T | null> {
  const checkConnection = () => {
    if (!stillConnected()) throw new Error("The SSH connection changed or closed. Reopen the file before reloading.");
  };
  checkConnection();
  if (dirty && !await confirmDiscard()) return null;
  checkConnection();
  const document = await read();
  checkConnection();
  return document;
}

export function remoteEditorSaveNotice(path: string, backupCleanupFailed = false): string {
  return backupCleanupFailed
    ? `Saved ${path}. Backup cleanup could not be confirmed. Inspect nearby .mobarust-edit-backup files before removing them.`
    : `Saved ${path}.`;
}

/** Textareas expose LF, even for files with CRLF or mixed line endings. */
export function applyRemoteEditorInput(previous: string, value: string, original = previous): string {
  const endings = previous.match(/\r\n?|\n/g) ?? [];
  const defaultEnding = endings[0] ?? original.match(/\r\n?|\n/)?.[0] ?? "\n";
  if (endings.every((ending) => ending === defaultEnding)) {
    return defaultEnding === "\n" ? value : value.replaceAll("\n", defaultEnding);
  }

  const normalized = previous.replace(/\r\n?/g, "\n");
  let start = 0;
  while (start < normalized.length && start < value.length && normalized[start] === value[start]) start += 1;
  let oldEnd = normalized.length;
  let newEnd = value.length;
  while (oldEnd > start && newEnd > start && normalized[oldEnd - 1] === value[newEnd - 1]) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  let before = 0;
  let changed = normalized.slice(0, start).match(/\n/g)?.length ?? 0;
  let after = endings.length - (normalized.slice(oldEnd).match(/\n/g)?.length ?? 0);
  const changedLimit = after;
  const localEnding = endings[changed] ?? endings[changed - 1] ?? defaultEnding;
  let lastOffset = -2;
  let lastEnding = "";
  return value.replace(/\n/g, (_, offset: number) => {
    let ending = localEnding;
    if (offset < start) ending = endings[before++];
    else if (offset >= newEnd) ending = endings[after++];
    else if (changed < changedLimit) ending = endings[changed++];
    // Keep adjacent CR and LF breaks distinct when their intervening text is removed.
    if (offset === lastOffset + 1 && lastEnding === "\r" && ending === "\n") ending = "\r\n";
    lastOffset = offset;
    lastEnding = ending;
    return ending;
  });
}

function textMatchPattern(query: string, matchCase: boolean): RegExp {
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(literal, matchCase ? "gu" : "giu");
}

export function countTextMatches(value: string, query: string, matchCase: boolean): number {
  if (!query) return 0;
  const pattern = textMatchPattern(query, matchCase);
  let count = 0;
  while (pattern.exec(value)) count += 1;
  return count;
}

export function replaceTextMatches(value: string, query: string, replacement: string, matchCase: boolean): string {
  return query ? value.replace(textMatchPattern(query, matchCase), () => replacement) : value;
}

export function remoteEditorLanguage(path: string): RemoteEditorLanguage {
  const lower = path.toLowerCase();
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return "json";
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "yaml";
  if ([".ini", ".conf", ".cfg", ".toml", ".env", ".properties", ".service", ".timer"].some((ext) => lower.endsWith(ext))) return "ini";
  if (lower.endsWith(".sh") || lower.endsWith(".bash") || lower.endsWith(".zsh") || lower.endsWith(".fish") || lower.endsWith("/profile") || lower.endsWith("/rc")) return "shell";
  return "plain";
}

function escapeRemoteEditorHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const span = (kind: string, text: string): string => `<span class="remote-editor-token-${kind}">${text}</span>`;
const STRING = String.raw`&quot;(?:\\\\|\\&quot;|(?!&quot;)[^\n])*&quot;|&#39;[^\n]*?&#39;`;
const NUMBER = String.raw`(?<![\w.#-])-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?(?![\w.-])`;

/** Strings, literals and numbers inside one already-escaped value. */
function highlightValue(value: string, literals: string): string {
  const pattern = new RegExp(`(${STRING})|\\b(${literals})\\b|(${NUMBER})|(&amp;[\\w-]+|\\*[\\w-]+)`, "gi");
  return value.replace(pattern, (token, text, literal, number) =>
    text ? span("string", text) : literal ? span("literal", token) : number ? span("number", token) : span("literal", token));
}

/** Split a trailing `# comment` from a line of escaped text. */
function splitComment(line: string, marker: RegExp): [string, string] {
  const match = marker.exec(line);
  return match ? [line.slice(0, match.index), line.slice(match.index)] : [line, ""];
}

function highlightJson(escaped: string): string {
  const pattern = new RegExp(`(${STRING})(\\s*:)?|\\b(true|false|null)\\b|(${NUMBER})`, "g");
  return escaped.replace(pattern, (token, text, colon, literal, number) => {
    if (text) return colon ? span("key", text) + colon : span("string", text);
    if (literal) return span("literal", literal);
    return number ? span("number", number) : token;
  });
}

function highlightYamlLine(line: string): string {
  if (/^\s*---|^\s*\.\.\.\s*$/.test(line)) return span("literal", line);
  const [code, comment] = splitComment(line, /(^|\s)#.*$/);
  const tail = comment ? span("comment", comment) : "";
  const keyed = /^(\s*(?:-\s+)*)([A-Za-z0-9_./@-]+|&quot;[^\n]*?&quot;|&#39;[^\n]*?&#39;)(\s*:)(?=\s|$)(.*)$/.exec(code);
  const literals = "true|false|null|yes|no|on|off|~";
  if (keyed) return `${keyed[1]}${span("key", keyed[2])}${keyed[3]}${highlightValue(keyed[4], literals)}${tail}`;
  const item = /^(\s*-\s+)(.*)$/.exec(code);
  return (item ? item[1] + highlightValue(item[2], literals) : highlightValue(code, literals)) + tail;
}

function highlightIniLine(line: string): string {
  const [code, comment] = splitComment(line, /(^|\s)[;#].*$/);
  const tail = comment ? span("comment", comment) : "";
  if (/^\s*[;#]/.test(line)) return span("comment", line);
  if (/^\s*\[.*\]\s*$/.test(code)) return span("literal", code) + tail;
  const keyed = /^(\s*)([A-Za-z0-9_./-]+)(\s*[=:])(.*)$/.exec(code);
  if (keyed) return `${keyed[1]}${span("key", keyed[2])}${keyed[3]}${highlightValue(keyed[4], "true|false|yes|no|on|off")}${tail}`;
  return code + tail;
}

function highlightShellLine(line: string): string {
  if (/^\s*#/.test(line)) return span("comment", line);
  const [code, comment] = splitComment(line, /\s#.*$/);
  const pattern = new RegExp(`(${STRING})|\\b(?:sudo|docker|kubectl|git|ssh|scp|sftp|cd|ls|cat|grep|systemctl|cargo|npm|pnpm|echo|export|if|then|else|fi|for|do|done)\\b|--[A-Za-z0-9-]+|\\$\\{?[A-Za-z_][A-Za-z0-9_]*\\}?`, "g");
  const colored = code.replace(pattern, (token, text) => (text ? span("string", text) : span("command", token)));
  return colored + (comment ? span("comment", comment) : "");
}

/**
 * Remote content is escaped before the fixed, local token spans are added.
 * This function never treats bytes received from a host as HTML.
 */
export function highlightRemoteCode(value: string, language: RemoteEditorLanguage): string {
  const escaped = escapeRemoteEditorHtml(value);
  if (language === "plain") return escaped;
  if (language === "json") return highlightJson(escaped);
  const perLine = language === "yaml" ? highlightYamlLine : language === "ini" ? highlightIniLine : highlightShellLine;
  return escaped.split("\n").map(perLine).join("\n");
}
