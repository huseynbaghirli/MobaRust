import { useState } from "react";
import { Download, X } from "lucide-react";
import { Modal } from "./Modal";

export type ExportChoice = { readonly usernames: boolean; readonly destination: "file" | "clipboard" };

export function ExportSessionsDialog({ onCancel, onExport }: { readonly onCancel: () => void; readonly onExport: (choice: ExportChoice) => void }) {
  const [usernames, setUsernames] = useState(true);
  const [destination, setDestination] = useState<ExportChoice["destination"]>("file");
  return <Modal label="Export sessions" onClose={onCancel}>
    <section className="connect-failure">
      <div className="session-editor-heading">
        <div><span className="eyebrow">EXPORT</span><h2><Download size={17} /> Export sessions</h2></div>
        <button type="button" className="icon-button" aria-label="Cancel" onClick={onCancel}><X size={17} /></button>
      </div>
      <label className="connect-failure-remember"><input type="checkbox" checked={usernames} onChange={(event) => setUsernames(event.target.checked)} data-initial-focus /> Include usernames</label>
      <label className="connect-failure-remember"><input type="checkbox" checked={false} disabled readOnly /> Include passwords (never available: they stay in the native vault and cannot be read back)</label>
      <fieldset className="export-destination">
        <label><input type="radio" name="dest" checked={destination === "file"} onChange={() => setDestination("file")} /> Save as a file (.json)</label>
        <label><input type="radio" name="dest" checked={destination === "clipboard"} onChange={() => setDestination("clipboard")} /> Copy to the clipboard</label>
      </fieldset>
      <p className="connect-failure-message">The export contains hosts, ports, folders, credential references and key paths, but no passwords or private keys.</p>
      <div className="session-editor-footer"><span />
        <div><button type="button" className="outline-button" onClick={onCancel}>Cancel</button>
          <button type="button" className="primary-button" onClick={() => onExport({ usernames, destination })}>Export</button></div>
      </div>
    </section>
  </Modal>;
}
