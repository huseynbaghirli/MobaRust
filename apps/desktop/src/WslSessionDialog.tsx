import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X } from "lucide-react";
import { Modal } from "./Modal";
import { isLinuxUsername, usableDistributions, type WslDetails } from "./wsl-session";

export type WslDraft = WslDetails & { readonly name: string; readonly folder: string; readonly startDirectory: string };

type Props = {
  /** The session being edited, or nothing when adding a new one. */
  readonly editing?: WslDraft;
  readonly folders: readonly string[];
  readonly typeBar?: ReactNode;
  readonly onSave: (draft: WslDraft, open: boolean) => Promise<void>;
  readonly onClose: () => void;
};

export function WslSessionDialog({ editing, folders, typeBar, onSave, onClose }: Props) {
  const [installed, setInstalled] = useState<readonly string[] | null>(null);
  const [distribution, setDistribution] = useState(editing?.distribution ?? "");
  const [username, setUsername] = useState(editing?.username ?? "");
  const [startDirectory, setStartDirectory] = useState(editing?.startDirectory ?? "");
  const [name, setName] = useState(editing?.name ?? "");
  const [folder, setFolder] = useState(editing?.folder ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    invoke<string[]>("terminal_list_wsl")
      .then((names) => { if (current) setInstalled(usableDistributions(names)); })
      .catch((reason) => { if (current) { setInstalled([]); setError(`WSL is unavailable: ${String(reason)}`); } });
    return () => { current = false; };
  }, []);

  // Windows lists the default distribution first.
  const chosen = distribution || installed?.[0] || "";
  const options = chosen && !installed?.includes(chosen) ? [chosen, ...(installed ?? [])] : installed ?? [];

  const save = async (open: boolean) => {
    const user = username.trim();
    if (user && !isLinuxUsername(user)) { setError("Enter a Linux user name such as root or deploy."); return; }
    setBusy(true);
    setError(null);
    try {
      await onSave({ distribution: chosen, username: user, name: name.trim() || chosen, folder: folder.trim().replace(/^\/+|\/+$/g, ""), startDirectory: startDirectory.trim() }, open);
    } catch (reason) {
      setError(`The session could not be saved: ${String(reason)}`);
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => { event.preventDefault(); if (chosen && !busy) void save(!editing); };

  return <Modal label={editing ? "Edit WSL session" : "New session"} onClose={onClose}>
    <form className="quick-connect quick-connect-form kube-dialog" onSubmit={submit}>
      <div className="quick-connect-heading"><h2>{editing ? "Edit WSL session" : "New session"}</h2>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}><X size={17} /></button></div>
      {typeBar}
      {installed?.length === 0 && !error && <p className="kube-note">No Linux distribution is installed. In PowerShell, run: wsl --install -d Ubuntu</p>}
      <div className="kube-pair">
        <label>Distribution<select data-initial-focus value={chosen} disabled={!options.length} onChange={(event) => setDistribution(event.target.value)}>
          {!options.length && <option value="">{installed === null ? "Looking for distributions…" : "None found"}</option>}
          {options.map((item) => <option key={item} value={item}>{item}{item === installed?.[0] ? " (default)" : ""}</option>)}
        </select></label>
        <label>User<input value={username} placeholder="Default user" spellCheck={false} onChange={(event) => { setUsername(event.target.value); setError(null); }} /></label>
      </div>
      <div className="kube-pair">
        <label>Name<input value={name} placeholder={chosen} onChange={(event) => setName(event.target.value)} /></label>
        <label>Start in<input value={startDirectory} placeholder="Home folder" spellCheck={false} onChange={(event) => setStartDirectory(event.target.value)} /></label>
      </div>
      <label>Folder<input list="wsl-session-folders" value={folder} placeholder="Unfiled" onChange={(event) => setFolder(event.target.value)} />
        <datalist id="wsl-session-folders">{folders.map((path) => <option key={path} value={path} />)}</datalist></label>
      {error && <div className="connect-error" role="alert"><span>{error}</span></div>}
      <div className="quick-connect-footer"><span />
        <div><button type="button" className="outline-button" onClick={onClose}>Cancel</button>
          {!editing && <button type="button" className="outline-button" disabled={!chosen || busy} onClick={() => void save(false)}>Save only</button>}
          <button className="primary-button" type="submit" disabled={!chosen || busy}>{editing ? "Save changes" : "Save and open"}</button></div>
      </div>
    </form>
  </Modal>;
}
