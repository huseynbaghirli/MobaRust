import { useState } from "react";

/** A number box that can be empty while the user types. */
export function NumberInput({ value, onChange, min, max }: { value: number; onChange: (value: number) => void; min: number; max: number }) {
  const [text, setText] = useState(String(value));
  const [known, setKnown] = useState(value);
  if (value !== known) {
    setKnown(value);
    if (Number(text) !== value) setText(String(value));
  }
  return <input type="number" required min={min} max={max} value={text} onChange={(event) => {
    setText(event.target.value);
    const next = event.target.valueAsNumber;
    if (Number.isFinite(next)) onChange(next);
  }} />;
}
