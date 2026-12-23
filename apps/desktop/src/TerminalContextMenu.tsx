import { useState, type CSSProperties, type ReactNode } from "react";
import { ChevronRight, Check } from "lucide-react";
import { SYNTAX_MODES, type SyntaxMode } from "./terminal-syntax";

export type TerminalMenuActions = {
  readonly hasSelection: boolean;
  readonly canSave: boolean;
  readonly syntax: SyntaxMode;
  readonly copy: () => void;
  readonly copyAll: () => void;
  readonly paste: () => void;
  readonly selectAll: () => void;
  readonly find: () => void;
  readonly fontLarger: () => void;
  readonly fontSmaller: () => void;
  readonly fontReset: () => void;
  readonly clearScrollback: () => void;
  readonly scrollTop: () => void;
  readonly scrollBottom: () => void;
  readonly setSyntax: (mode: SyntaxMode) => void;
  readonly copyOnSelect: boolean;
  readonly toggleCopyOnSelect: () => void;
  readonly rightClickPaste: boolean;
  readonly toggleRightClickPaste: () => void;
  readonly runMacro: () => void;
  readonly recordMacro: () => void;
  readonly saveToFile: () => void;
  readonly print: () => void;
  readonly settings: () => void;
};

type Props = { readonly x: number; readonly y: number; readonly actions: TerminalMenuActions; readonly onClose: () => void };

function Item({ label, hint, disabled, checked, onClick }: { label: string; hint?: string; disabled?: boolean; checked?: boolean; onClick: () => void }) {
  return <button type="button" role="menuitem" className="tcm-item" disabled={disabled} onClick={onClick}>
    <span className="tcm-check">{checked && <Check size={12} />}</span><span className="tcm-label">{label}</span>{hint && <kbd>{hint}</kbd>}
  </button>;
}

function Submenu({ label, children }: { label: string; children: ReactNode }) {
  return <div className="tcm-sub"><button type="button" role="menuitem" aria-haspopup="menu" className="tcm-item"><span className="tcm-check" /><span className="tcm-label">{label}</span><ChevronRight size={12} /></button>
    <div className="tcm-flyout" role="menu">{children}</div></div>;
}

const Sep = () => <div className="tcm-sep" role="separator" />;

export function TerminalContextMenu({ x, y, actions, onClose }: Props) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const run = (action: () => void) => () => { onClose(); action(); };
  const left = Math.max(8, Math.min(x, window.innerWidth - (size?.w ?? 260) - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - (size?.h ?? 420) - 8));
  const flip = left > window.innerWidth - 520;
  const style: CSSProperties = { left, top };
  return <div className={`terminal-context-menu ${flip ? "flip" : ""}`} role="menu" style={style}
    ref={(node) => { if (node && !size) setSize({ w: node.offsetWidth, h: node.offsetHeight }); }}
    onClick={(event) => event.stopPropagation()} onContextMenu={(event) => event.preventDefault()}
    onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } }}>
    <Item label="Copy" hint="Ctrl+Shift+C" disabled={!actions.hasSelection} onClick={run(actions.copy)} />
    <Item label="Copy all" onClick={run(actions.copyAll)} />
    <Item label="Paste" hint="Ctrl+Shift+V" onClick={run(actions.paste)} />
    <Item label="Select all" onClick={run(actions.selectAll)} />
    <Item label="Find" hint="Ctrl+F" onClick={run(actions.find)} />
    <Sep />
    <Item label="Selecting text copies it" checked={actions.copyOnSelect} onClick={run(actions.toggleCopyOnSelect)} />
    <Item label="Right-click pastes" checked={actions.rightClickPaste} onClick={run(actions.toggleRightClickPaste)} />
    <Sep />
    <Submenu label="Font settings">
      <Item label="Increase font size" onClick={run(actions.fontLarger)} />
      <Item label="Decrease font size" onClick={run(actions.fontSmaller)} />
      <Item label="Reset font size" onClick={run(actions.fontReset)} />
    </Submenu>
    <Submenu label="Terminal display">
      <Item label="Clear scrollback" onClick={run(actions.clearScrollback)} />
      <Item label="Scroll to top" onClick={run(actions.scrollTop)} />
      <Item label="Scroll to bottom" onClick={run(actions.scrollBottom)} />
    </Submenu>
    <Submenu label="Terminal colouring">
      {SYNTAX_MODES.map((mode) => <Item key={mode.id} label={mode.label} checked={actions.syntax === mode.id} onClick={run(() => actions.setSyntax(mode.id))} />)}
    </Submenu>
    <Sep />
    <Item label="Execute macro" onClick={run(actions.runMacro)} />
    <Item label="Record new macro" onClick={run(actions.recordMacro)} />
    <Item label="Save to file" disabled={!actions.canSave} onClick={run(actions.saveToFile)} />
    <Item label="Print" onClick={run(actions.print)} />
    <Sep />
    <Item label="Change terminal settings…" onClick={run(actions.settings)} />
  </div>;
}
