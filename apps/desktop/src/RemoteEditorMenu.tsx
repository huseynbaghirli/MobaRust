import { useEffect, useRef } from "react";

export interface EditorMenuItem {
  label: string;
  onSelect: () => void;
  checked?: boolean;
  hint?: string;
  disabled?: boolean;
}

export type EditorMenuEntry = EditorMenuItem | "separator";

/** A small dropdown menu; it closes on selection and on any outside click. */
export function EditorMenu({ label, entries, disabled = false }: { label: string; entries: readonly EditorMenuEntry[]; disabled?: boolean }) {
  const menuRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const closeOnOutsidePress = (event: PointerEvent) => {
      const menu = menuRef.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    };
    globalThis.document.addEventListener("pointerdown", closeOnOutsidePress);
    return () => globalThis.document.removeEventListener("pointerdown", closeOnOutsidePress);
  }, []);

  return <details ref={menuRef} className={`remote-editor-menu${disabled ? " remote-editor-menu-disabled" : ""}`}>
    <summary onClick={(event) => { if (disabled) event.preventDefault(); }}>{label}</summary>
    <div className="remote-editor-menu-list" role="menu" aria-label={label}>
      {entries.map((entry, index) => entry === "separator"
        ? <hr key={`separator-${index}`} />
        : <button key={entry.label} type="button" role="menuitem" disabled={entry.disabled} onClick={() => {
          if (menuRef.current) menuRef.current.open = false;
          entry.onSelect();
        }}>
          <span className="remote-editor-menu-check" aria-hidden="true">{entry.checked ? "✓" : ""}</span>
          <span>{entry.label}</span>
          {entry.hint && <kbd>{entry.hint}</kbd>}
        </button>)}
    </div>
  </details>;
}
