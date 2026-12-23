import type { IBufferLine, IDisposable, IMarker, Terminal } from "@xterm/xterm";
import { highlightLine, highlightRules, type HighlightSettings } from "./terminal-syntax";

const PAINT_DELAY_MS = 90;

type Cell = { readonly column: number; readonly width: number; readonly styled: boolean };
type PaintedLine = { line: number; readonly signature: string; readonly marker: IMarker; readonly decorations: readonly IDisposable[] };

/** Reads a line with the screen column of every character; wide characters take two columns. */
function readLine(line: IBufferLine): { text: string; cells: Cell[]; signature: string } {
  let text = "";
  const cells: Cell[] = [];
  let reuse = line.getCell(0);
  for (let column = 0; column < line.length; column += 1) {
    reuse = line.getCell(column, reuse);
    if (!reuse || reuse.getWidth() === 0) continue;
    const chars = reuse.getChars() || " ";
    const cell = { column, width: reuse.getWidth(), styled: !reuse.isFgDefault() || !reuse.isBgDefault() || reuse.isInverse() !== 0 };
    for (let unit = 0; unit < chars.length; unit += 1) cells.push(cell);
    text += chars;
  }
  text = text.trimEnd();
  const visible = cells.slice(0, text.length);
  const styled = visible.some((cell) => cell.styled) ? visible.map((cell) => (cell.styled ? 1 : 0)).join("") : "";
  return { text, cells: visible, signature: `${text}\n${styled}` };
}

/**
 * Colours matching words on the lines that are on screen. Text the program
 * already coloured is left alone, and full-screen programs are never touched.
 */
export function attachTerminalHighlighter(terminal: Terminal, initial: HighlightSettings) {
  let rules = highlightRules(initial);
  let theme = terminal.options.theme;
  let painted: PaintedLine[] = [];
  let timer: number | undefined;

  const drop = (line: PaintedLine) => {
    line.decorations.forEach((decoration) => decoration.dispose());
    line.marker.dispose();
  };
  const clear = () => { painted.forEach(drop); painted = []; };

  const paint = () => {
    const buffer = terminal.buffer.active;
    if (terminal.options.theme !== theme) { theme = terminal.options.theme; clear(); }
    if (rules.length === 0 || buffer.type !== "normal") { clear(); return; }
    // xterm finds decorations by binary search over marker lines and cannot
    // remove one whose marker it already disposed. Such leftovers are harmless
    // before every live line, but one in the middle hides the lines around it.
    const alive = painted.filter(({ marker }) => !marker.isDisposed);
    const firstAlive = Math.min(...alive.map(({ line }) => line));
    if (painted.some(({ marker, line }) => marker.isDisposed && line > firstAlive)) clear();
    // Keeping only lines near the screen drops them before scrollback does.
    const byLine = new Map<number, PaintedLine>();
    for (const entry of painted) {
      const line = entry.marker.line;
      const near = line >= buffer.viewportY - terminal.rows && line < buffer.viewportY + 2 * terminal.rows;
      if (entry.marker.isDisposed || !near || byLine.has(line)) drop(entry);
      else { entry.line = line; byLine.set(line, entry); }
    }
    for (let row = 0; row < terminal.rows; row += 1) {
      const absolute = buffer.viewportY + row;
      const line = buffer.getLine(absolute);
      if (!line) continue;
      const { text, cells, signature } = readLine(line);
      const previous = byLine.get(absolute);
      if (previous?.signature === signature) continue;
      if (previous) { drop(previous); byLine.delete(absolute); }
      const spans = highlightLine(text, rules).filter((span) => !cells.slice(span.start, span.end).some((cell) => cell.styled));
      if (spans.length === 0) continue;
      const marker = terminal.registerMarker(absolute - (buffer.baseY + buffer.cursorY));
      const decorations = spans.flatMap((span) => {
        const first = cells[span.start];
        const last = cells[span.end - 1];
        const decoration = terminal.registerDecoration({ marker, x: first.column, width: last.column + last.width - first.column, foregroundColor: theme?.[span.color] });
        return decoration ? [decoration] : [];
      });
      byLine.set(absolute, { line: absolute, signature, marker, decorations });
    }
    painted = [...byLine.values()];
  };

  const schedule = () => {
    if (timer === undefined) timer = window.setTimeout(() => { timer = undefined; paint(); }, PAINT_DELAY_MS);
  };
  // Rendering covers new output, wheel scrolling and resizing, and stops while the tab is hidden.
  const rendered = terminal.onRender(schedule);
  // Reflow moves and disposes markers out of order, so start again from the new layout.
  const resized = terminal.onResize(() => { clear(); schedule(); });
  schedule();

  return {
    configure(next: HighlightSettings) { rules = highlightRules(next); clear(); schedule(); },
    dispose() {
      if (timer !== undefined) window.clearTimeout(timer);
      rendered.dispose();
      resized.dispose();
      clear();
    },
  };
}
