import { useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { Modal } from "./Modal";
import { normalizeWebUrl, type WebBookmark } from "./web-bookmarks";

type Props = {
  readonly bookmark: WebBookmark;
  readonly folders: readonly string[];
  readonly onSave: (next: WebBookmark) => void;
  readonly onClose: () => void;
};

export function WebSessionDialog({ bookmark, folders, onSave, onClose }: Props) {
  const [name, setName] = useState(bookmark.name);
  const [address, setAddress] = useState(bookmark.url);
  const [folder, setFolder] = useState(bookmark.folder ?? "");
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const url = normalizeWebUrl(address);
    if (!url) { setError("Enter a valid http:// or https:// address."); return; }
    const cleanFolder = folder.trim().replace(/^\/+|\/+$/g, "");
    onSave({ id: bookmark.id, name: name.trim() || new URL(url).hostname, url, ...(cleanFolder ? { folder: cleanFolder } : {}) });
  };

  return <Modal label="Browser session" onClose={onClose}>
    <form className="quick-connect quick-connect-form web-session-dialog" onSubmit={submit}>
      <div className="session-editor-heading">
        <div><span className="eyebrow">BROWSER SESSION</span><h2>Edit web page</h2></div>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}><X size={17} /></button>
      </div>
      <label>Web address<input data-initial-focus required value={address} onChange={(event) => { setAddress(event.target.value); setError(null); }} /></label>
      <label>Name<input value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label>Folder<input list="web-session-folders" value={folder} placeholder="Unfiled" onChange={(event) => setFolder(event.target.value)} />
        <datalist id="web-session-folders">{folders.map((path) => <option key={path} value={path} />)}</datalist>
        <small>Use / for subfolders. Leave empty to keep it unfiled.</small></label>
      {error && <div className="connect-error" role="alert"><span>{error}</span></div>}
      <div className="quick-connect-footer"><span />
        <div><button type="button" className="outline-button" onClick={onClose}>Cancel</button><button className="primary-button" type="submit">Save</button></div>
      </div>
    </form>
  </Modal>;
}
