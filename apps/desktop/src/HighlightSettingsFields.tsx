import { Plus, X } from "lucide-react";
import type { ITheme } from "@xterm/xterm";
import { cleanHighlightWords, highlightLine, highlightRules, HIGHLIGHT_COLORS, MAX_HIGHLIGHT_WORD_LENGTH, MAX_HIGHLIGHT_WORDS, SYNTAX_MODES, type HighlightColor, type HighlightSettings, type HighlightWord, type SyntaxMode } from "./terminal-syntax";

const COLOR_LABELS: Readonly<Record<HighlightColor, string>> = { red: "Red", yellow: "Yellow", green: "Green", cyan: "Cyan", blue: "Blue", magenta: "Purple", brightBlack: "Grey" };
const SAMPLE = "12:04:51 ERROR 10.0.0.5:5432 connection refused, WARN retry 2 — done";

type Props = { readonly value: HighlightSettings; readonly theme: ITheme; readonly onChange: (value: HighlightSettings) => void };

/** Splits the sample into plain and coloured pieces, using the same rules as the terminal. */
function Preview({ value, theme }: Pick<Props, "value" | "theme">) {
  const words = cleanHighlightWords(value.words);
  const line = [SAMPLE, ...words.map((word) => word.text)].join(" ");
  const spans = highlightLine(line, highlightRules({ mode: value.mode, words }));
  return <pre className="highlight-preview" style={{ background: theme.background, color: theme.foreground }}>
    {spans.map((span, index) => <span key={span.start}>{line.slice(spans[index - 1]?.end ?? 0, span.start)}<span style={{ color: theme[span.color] }}>{line.slice(span.start, span.end)}</span></span>)}
    {line.slice(spans.at(-1)?.end ?? 0)}
  </pre>;
}

export function HighlightSettingsFields({ value, theme, onChange }: Props) {
  const setWord = (index: number, change: Partial<HighlightWord>) => onChange({ ...value, words: value.words.map((word, at) => at === index ? { ...word, ...change } : word) });
  const off = value.mode === "default";
  return <div className="settings-section">
    <span className="settings-section-label">Terminal colouring</span>
    <div className="settings-grid">
      <label>Colour output as<select value={value.mode} onChange={(event) => onChange({ ...value, mode: event.target.value as SyntaxMode })}>{SYNTAX_MODES.map((mode) => <option key={mode.id} value={mode.id}>{mode.label}</option>)}</select><small>Text a program already coloured keeps its own colour.</small></label>
    </div>
    <fieldset className="highlight-words" disabled={off}>
      <legend>Your words</legend>
      {value.words.map((word, index) => <div className="highlight-word" key={index}>
        <input aria-label={`Word ${index + 1}`} value={word.text} maxLength={MAX_HIGHLIGHT_WORD_LENGTH} autoFocus={!word.text} placeholder="e.g. kafka or order-service" onChange={(event) => setWord(index, { text: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
        <span className="highlight-swatch" style={{ background: theme[word.color] }} />
        <select aria-label={`Colour of word ${index + 1}`} value={word.color} onChange={(event) => setWord(index, { color: event.target.value as HighlightColor })}>{HIGHLIGHT_COLORS.map((color) => <option key={color} value={color}>{COLOR_LABELS[color]}</option>)}</select>
        <button type="button" className="icon-button" aria-label={`Remove ${word.text || `word ${index + 1}`}`} onClick={() => onChange({ ...value, words: value.words.filter((_, at) => at !== index) })}><X size={14} /></button>
      </div>)}
      <button type="button" className="outline-button" disabled={value.words.length >= MAX_HIGHLIGHT_WORDS} onClick={() => onChange({ ...value, words: [...value.words, { text: "", color: "magenta" }] })}><Plus size={14} /> Add word</button>
    </fieldset>
    <Preview value={value} theme={theme} />
  </div>;
}
