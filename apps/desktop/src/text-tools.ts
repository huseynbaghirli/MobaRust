export type DiffLine = { readonly kind: "same" | "add" | "del"; readonly text: string };

const MAX_DIFF_LINES = 2000;

/** Line diff by longest common subsequence. Throws when either side is too long for the quadratic table. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before === "" ? [] : before.split(/\r?\n/);
  const b = after === "" ? [] : after.split(/\r?\n/);
  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) throw new Error(`Each side is limited to ${MAX_DIFF_LINES} lines.`);
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { out.push({ kind: "same", text: a[i] }); i += 1; j += 1; }
    else if (table[i + 1][j] >= table[i][j + 1]) { out.push({ kind: "del", text: a[i] }); i += 1; }
    else { out.push({ kind: "add", text: b[j] }); j += 1; }
  }
  for (; i < a.length; i += 1) out.push({ kind: "del", text: a[i] });
  for (; j < b.length; j += 1) out.push({ kind: "add", text: b[j] });
  return out;
}

export type DiffSegment = { readonly text: string; readonly changed: boolean };
export type DiffCell = { readonly no: number; readonly segments: readonly DiffSegment[] };
export type DiffRow = { readonly kind: "same" | "change" | "add" | "del"; readonly left: DiffCell | null; readonly right: DiffCell | null };

const MAX_WORD_DIFF_CELLS = 40_000;

function tokenize(text: string): string[] {
  return text.match(/\s+|\w+|[^\w\s]/gu) ?? [];
}

function pushSegment(out: DiffSegment[], text: string, changed: boolean) {
  const last = out[out.length - 1];
  if (last && last.changed === changed) out[out.length - 1] = { text: last.text + text, changed };
  else out.push({ text, changed });
}

/** Word-level diff of two lines; falls back to marking both lines changed when they are too long to compare. */
export function diffWords(before: string, after: string): [DiffSegment[], DiffSegment[]] {
  const a = tokenize(before);
  const b = tokenize(after);
  if (a.length * b.length > MAX_WORD_DIFF_CELLS) return [[{ text: before, changed: true }], [{ text: after, changed: true }]];
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const left: DiffSegment[] = [];
  const right: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { pushSegment(left, a[i], false); pushSegment(right, b[j], false); i += 1; j += 1; }
    else if (table[i + 1][j] >= table[i][j + 1]) { pushSegment(left, a[i], true); i += 1; }
    else { pushSegment(right, b[j], true); j += 1; }
  }
  for (; i < a.length; i += 1) pushSegment(left, a[i], true);
  for (; j < b.length; j += 1) pushSegment(right, b[j], true);
  return [left, right];
}

/** Side-by-side rows with line numbers; a run of removed and added lines is paired up so changed words can be highlighted. */
export function diffRows(before: string, after: string): DiffRow[] {
  const lines = diffLines(before, after);
  const rows: DiffRow[] = [];
  let leftNo = 0;
  let rightNo = 0;
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line.kind === "same") {
      leftNo += 1; rightNo += 1; index += 1;
      rows.push({ kind: "same", left: { no: leftNo, segments: [{ text: line.text, changed: false }] }, right: { no: rightNo, segments: [{ text: line.text, changed: false }] } });
      continue;
    }
    const removed: string[] = [];
    const added: string[] = [];
    while (index < lines.length && lines[index].kind !== "same") {
      (lines[index].kind === "del" ? removed : added).push(lines[index].text);
      index += 1;
    }
    for (let k = 0; k < Math.max(removed.length, added.length); k += 1) {
      const hasLeft = k < removed.length;
      const hasRight = k < added.length;
      const [leftSegments, rightSegments] = hasLeft && hasRight ? diffWords(removed[k], added[k]) : [[{ text: removed[k] ?? "", changed: true }], [{ text: added[k] ?? "", changed: true }]];
      if (hasLeft) leftNo += 1;
      if (hasRight) rightNo += 1;
      rows.push({
        kind: hasLeft && hasRight ? "change" : hasLeft ? "del" : "add",
        left: hasLeft ? { no: leftNo, segments: leftSegments } : null,
        right: hasRight ? { no: rightNo, segments: rightSegments } : null,
      });
    }
  }
  return rows;
}

export function base64Encode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function base64Decode(value: string): string {
  const clean = value.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1) throw new Error("This is not valid Base64.");
  const binary = atob(clean.padEnd(Math.ceil(clean.length / 4) * 4, "="));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export function hexEncode(text: string): string {
  return Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, "0")).join(" ");
}

export function hexDecode(value: string): string {
  const clean = value.replace(/0x|[\s,:-]/gi, "");
  if (!/^(?:[0-9a-f]{2})*$/i.test(clean)) throw new Error("Hex input needs pairs of 0-9 and a-f.");
  const bytes = Uint8Array.from(clean.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export function urlDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "));
  } catch {
    throw new Error("This is not valid percent-encoding.");
  }
}

export function jsonFormat(value: string, indent: number | undefined): string {
  try {
    return JSON.stringify(JSON.parse(value), null, indent);
  } catch (error) {
    throw new Error(`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function digestHex(algorithm: "SHA-1" | "SHA-256" | "SHA-512", text: string): Promise<string> {
  const hash = await crypto.subtle.digest(algorithm, new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function sortLines(text: string, unique: boolean): string {
  const lines = text.split(/\r?\n/).sort((left, right) => left.localeCompare(right));
  return (unique ? lines.filter((line, index) => index === 0 || line !== lines[index - 1]) : lines).join("\n");
}

export function textStats(text: string): { lines: number; words: number; chars: number; bytes: number } {
  return {
    lines: text === "" ? 0 : text.split(/\r?\n/).length,
    words: (text.match(/\S+/g) ?? []).length,
    chars: Array.from(text).length,
    bytes: new TextEncoder().encode(text).length,
  };
}

export type TextOperation = { readonly id: string; readonly label: string; readonly run: (input: string) => string | Promise<string> };

export const TEXT_OPERATIONS: readonly TextOperation[] = [
  { id: "b64e", label: "Base64 encode", run: base64Encode },
  { id: "b64d", label: "Base64 decode", run: base64Decode },
  { id: "urle", label: "URL encode", run: encodeURIComponent },
  { id: "urld", label: "URL decode", run: urlDecode },
  { id: "hexe", label: "Hex encode", run: hexEncode },
  { id: "hexd", label: "Hex decode", run: hexDecode },
  { id: "jsonp", label: "JSON prettify", run: (text) => jsonFormat(text, 2) },
  { id: "jsonm", label: "JSON minify", run: (text) => jsonFormat(text, undefined) },
  { id: "sha256", label: "SHA-256", run: (text) => digestHex("SHA-256", text) },
  { id: "sha512", label: "SHA-512", run: (text) => digestHex("SHA-512", text) },
  { id: "sha1", label: "SHA-1 (legacy)", run: (text) => digestHex("SHA-1", text) },
  { id: "upper", label: "UPPERCASE", run: (text) => text.toUpperCase() },
  { id: "lower", label: "lowercase", run: (text) => text.toLowerCase() },
  { id: "sort", label: "Sort lines", run: (text) => sortLines(text, false) },
  { id: "uniq", label: "Sort + remove duplicates", run: (text) => sortLines(text, true) },
  { id: "trim", label: "Trim line ends", run: (text) => text.split(/\r?\n/).map((line) => line.trimEnd()).join("\n") },
  { id: "rev", label: "Reverse text", run: (text) => Array.from(text).reverse().join("") },
];
