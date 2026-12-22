import { useMemo, useRef, useState } from "react";
import { ArrowDownUp, Copy } from "lucide-react";
import { TEXT_OPERATIONS, diffRows, textStats, type DiffCell } from "./text-tools";

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
}

export function TextConverter() {
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const stats = useMemo(() => textStats(input), [input]);
  const run = async (id: string) => {
    const operation = TEXT_OPERATIONS.find((item) => item.id === id);
    if (!operation) return;
    try {
      setOutput(await operation.run(input));
      setError(null);
    } catch (failure) {
      setOutput("");
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  return <div className="tool-panel">
    <label className="tool-field"><span>Input · {stats.lines} lines · {stats.words} words · {stats.chars} chars · {stats.bytes} bytes</span>
      <textarea rows={6} value={input} onChange={(event) => setInput(event.target.value)} spellCheck={false} placeholder="Paste or type text here" /></label>
    <div className="tool-actions tool-chips">
      {TEXT_OPERATIONS.map((operation) => <button key={operation.id} type="button" className="outline-button" onClick={() => void run(operation.id)}>{operation.label}</button>)}
    </div>
    {error && <p className="tool-error" role="alert">{error}</p>}
    <label className="tool-field"><span>Result</span><textarea rows={6} value={output} readOnly spellCheck={false} /></label>
    <div className="tool-actions">
      <button type="button" className="outline-button" disabled={!output} onClick={() => { setInput(output); setOutput(""); }}><ArrowDownUp size={14} /> Use result as input</button>
      <button type="button" className="outline-button" disabled={!output} onClick={() => void copyText(output)}><Copy size={14} /> Copy result</button>
    </div>
  </div>;
}

function LineNumberedEditor({ label, value, onChange }: { readonly label: string; readonly value: string; readonly onChange: (next: string) => void }) {
  const gutter = useRef<HTMLPreElement>(null);
  const count = Math.max(1, value.split("\n").length);
  const numbers = useMemo(() => Array.from({ length: count }, (_, index) => index + 1).join("\n"), [count]);
  return <div className="tool-field"><span>{label}</span>
    <div className="line-editor">
      <pre className="line-gutter" ref={gutter} aria-hidden="true">{numbers}</pre>
      <textarea value={value} wrap="off" spellCheck={false} aria-label={label} onChange={(event) => onChange(event.target.value)}
        onScroll={(event) => { if (gutter.current) gutter.current.scrollTop = event.currentTarget.scrollTop; }} />
    </div>
  </div>;
}

function DiffSide({ cell, kind }: { readonly cell: DiffCell | null; readonly kind: "left" | "right" }) {
  if (!cell) return <><span className="sbs-no" /><span className="sbs-text sbs-empty" /></>;
  return <><span className="sbs-no">{cell.no}</span>
    <span className={`sbs-text ${kind === "left" ? "sbs-del" : "sbs-add"}`}>{cell.segments.map((part, index) => part.changed ? <mark key={index}>{part.text}</mark> : part.text)}</span></>;
}

export function TextDiff() {
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const result = useMemo(() => {
    try {
      return { rows: diffRows(left, right), error: null };
    } catch (failure) {
      return { rows: [], error: failure instanceof Error ? failure.message : String(failure) };
    }
  }, [left, right]);
  const changed = result.rows.filter((row) => row.kind !== "same").length;
  return <div className="tool-panel">
    <div className="tool-grid">
      <LineNumberedEditor label="Original text" value={left} onChange={setLeft} />
      <LineNumberedEditor label="Changed text" value={right} onChange={setRight} />
    </div>
    {result.error ? <p className="tool-error" role="alert">{result.error}</p> : <p className="tool-ok">{changed === 0 ? "The two texts are identical." : `${changed} changed line${changed === 1 ? "" : "s"}.`}</p>}
    <div className="sbs-diff" aria-label="Differences">{result.rows.map((row, index) => <div key={index} className={`sbs-row sbs-${row.kind}`}>
      <DiffSide cell={row.left} kind="left" /><DiffSide cell={row.right} kind="right" />
    </div>)}</div>
  </div>;
}
