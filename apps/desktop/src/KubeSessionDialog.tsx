import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FolderOpen, LoaderCircle, X } from "lucide-react";
import { Modal } from "./Modal";
import { isNamespaceName, kubeSessionName, type KubeDetails, type KubeFile } from "./kube-session";

export type KubeDraft = KubeDetails & { readonly name: string; readonly folder: string };

type Props = {
  /** The session being edited, or nothing when adding new ones. */
  readonly editing?: KubeDraft;
  readonly folders: readonly string[];
  /** Kubeconfig files that already have a session. */
  readonly added: readonly string[];
  readonly typeBar?: ReactNode;
  readonly onSave: (drafts: KubeDraft[], open: boolean) => Promise<void>;
  readonly onClose: () => void;
};

const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;

/** Adds one session per chosen kubeconfig, or edits a single one. */
export function KubeSessionDialog({ editing, folders, added, typeBar, onSave, onClose }: Props) {
  const [files, setFiles] = useState<KubeFile[] | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(editing ? [editing.path] : []));
  const [name, setName] = useState(editing?.name ?? "");
  const [context, setContext] = useState(editing?.context ?? "");
  const [namespace, setNamespace] = useState(editing?.namespace ?? "");
  const [folder, setFolder] = useState(editing?.folder ?? "Kubernetes");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const editedPath = editing?.path;
  useEffect(() => {
    let current = true;
    const load = editedPath ? invoke<KubeFile>("kube_inspect", { path: editedPath }).then((file) => [file]) : invoke<KubeFile[]>("kube_discover");
    load.then((found) => { if (current) setFiles(found); }).catch((reason) => { if (current) { setFiles([]); setError(String(reason)); } });
    return () => { current = false; };
  }, [editedPath]);

  const chooseFiles = async () => {
    setError(null);
    const picked = await invoke<KubeFile[]>("kube_pick").catch((reason) => { setError(String(reason)); return []; });
    if (!picked.length) return;
    if (editing) {
      setFiles([picked[0]]);
      setSelected(new Set([picked[0].path]));
      setContext("");
      return;
    }
    const paths = new Set(picked.map((file) => file.path));
    setFiles((current) => [...(current ?? []).filter((file) => !paths.has(file.path)), ...picked]);
    setSelected((current) => new Set([...current, ...picked.filter((file) => !file.error).map((file) => file.path)]));
  };

  const chosen = (files ?? []).filter((file) => selected.has(file.path));
  const single = chosen.length === 1 ? chosen[0] : null;
  const contextName = single ? (single.contexts.some((item) => item.name === context) ? context : single.current || single.contexts[0]?.name || "") : "";
  const details = single?.contexts.find((item) => item.name === contextName);
  const canSave = !busy && chosen.length > 0 && chosen.every((file) => !file.error);

  const save = async (open: boolean) => {
    const cleanNamespace = single ? namespace.trim() : "";
    if (cleanNamespace && !isNamespaceName(cleanNamespace)) { setError("A namespace may contain only lowercase letters, digits and hyphens."); return; }
    const cleanFolder = folder.trim().replace(/^\/+|\/+$/g, "");
    setBusy(true);
    setError(null);
    try {
      await onSave(chosen.map((file) => ({
        path: file.path,
        name: (single && name.trim()) || kubeSessionName(file),
        context: single ? contextName : file.current || file.contexts[0]?.name || "",
        namespace: cleanNamespace,
        folder: cleanFolder,
      })), open);
    } catch (reason) {
      setError(`The session could not be saved: ${String(reason)}`);
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => { event.preventDefault(); if (canSave) void save(!editing && chosen.length === 1); };
  const toggle = (path: string, on: boolean) => setSelected((current) => { const next = new Set(current); if (on) next.add(path); else next.delete(path); return next; });

  return <Modal label="Kubernetes session" onClose={onClose}>
    <form className="quick-connect quick-connect-form kube-dialog" onSubmit={submit}>
      <div className="quick-connect-heading"><h2>{editing ? "Edit Kubernetes session" : "New session"}</h2>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}><X size={17} /></button></div>
      {typeBar}
      <p className="kube-note">Opens a terminal where kubectl already uses this cluster, with Tab completion. Your kubeconfig file is never changed.</p>
      <fieldset className="kube-files">
        <legend>{editing ? "Kubeconfig file" : "Kubeconfig files"}</legend>
        {files === null && <p className="kube-note"><LoaderCircle className="spin" size={14} /> Looking in the .kube folder…</p>}
        {files?.length === 0 && !error && <p className="kube-note">No kubeconfig found in the .kube folder. Choose a file below.</p>}
        {files?.map((file) => {
          const known = !editing && added.includes(file.path);
          return <label key={file.path} className="kube-file" title={file.path}>
            {!editing && <input type="checkbox" checked={selected.has(file.path)} disabled={Boolean(file.error)} onChange={(event) => toggle(file.path, event.target.checked)} />}
            <span className="kube-file-name">{fileName(file.path)}</span>
            <small className={file.error ? "kube-file-error" : ""}>{file.error ?? (known ? "already added" : file.contexts.length === 1 ? file.contexts[0].server.replace(/^https?:\/\//, "") : `${file.contexts.length} contexts`)}</small>
          </label>;
        })}
        <button type="button" className="outline-button" onClick={() => void chooseFiles()}><FolderOpen size={14} /> {editing ? "Choose another file…" : "Choose files…"}</button>
      </fieldset>
      {single && !single.error && <>
        <label>Name<input value={name} placeholder={kubeSessionName(single)} onChange={(event) => setName(event.target.value)} /></label>
        <div className="kube-pair">
          <label>Context<select value={contextName} onChange={(event) => setContext(event.target.value)}>{single.contexts.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}</select></label>
          <label>Namespace<input value={namespace} placeholder={details?.namespace || "default"} spellCheck={false} onChange={(event) => { setNamespace(event.target.value); setError(null); }} /></label>
        </div>
      </>}
      {chosen.length > 1 && <p className="kube-note">{chosen.length} sessions will be added, each named after its file.</p>}
      <label>Folder<input list="kube-session-folders" value={folder} placeholder="Unfiled" onChange={(event) => setFolder(event.target.value)} />
        <datalist id="kube-session-folders">{folders.map((path) => <option key={path} value={path} />)}</datalist></label>
      {error && <div className="connect-error" role="alert"><span>{error}</span></div>}
      <div className="quick-connect-footer"><span />
        <div><button type="button" className="outline-button" onClick={onClose}>Cancel</button>
          {!editing && chosen.length === 1 && <button type="button" className="outline-button" disabled={!canSave} onClick={() => void save(false)}>Save only</button>}
          <button className="primary-button" type="submit" disabled={!canSave}>{editing ? "Save changes" : chosen.length > 1 ? `Add ${chosen.length} sessions` : "Save and open"}</button></div>
      </div>
    </form>
  </Modal>;
}
