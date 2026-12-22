import { useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Boxes, Building2, ImagePlus, Cloud, Cpu, Database, FlaskConical, Folder, Globe, Server, Shield, Star, Terminal, X, type LucideIcon } from "lucide-react";
import { Modal } from "./Modal";
import { FOLDER_COLORS, FOLDER_ICON_IDS, MAX_FOLDER_IMAGE_CHARS, checkFolderName, type FolderIconId, type FolderStyle } from "./folder-style";

const GLYPHS: Readonly<Record<FolderIconId, LucideIcon>> = {
  folder: Folder, server: Server, database: Database, cloud: Cloud, globe: Globe, shield: Shield,
  terminal: Terminal, star: Star, cpu: Cpu, building: Building2, flask: FlaskConical, boxes: Boxes,
};

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const IMAGE_SIDES = [64, 48, 32] as const;

/** Decodes an image file and re-encodes it as a small PNG, so no original bytes are ever stored or rendered. */
async function imageToIcon(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file (PNG, JPG, GIF, WebP or SVG).");
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("The image is larger than 2 MB.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => { throw new Error("The image could not be read."); });
    for (const side of IMAGE_SIDES) {
      const canvas = document.createElement("canvas");
      canvas.width = side;
      canvas.height = side;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Image conversion is not available.");
      const scale = Math.min(side / (image.naturalWidth || side), side / (image.naturalHeight || side));
      const width = Math.max(1, Math.round((image.naturalWidth || side) * scale));
      const height = Math.max(1, Math.round((image.naturalHeight || side) * scale));
      context.drawImage(image, (side - width) / 2, (side - height) / 2, width, height);
      const data = canvas.toDataURL("image/png");
      if (data.length <= MAX_FOLDER_IMAGE_CHARS) return data;
    }
    throw new Error("The image is too detailed to use as an icon. Try a simpler one.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function FolderGlyph({ icon, image, size = 12 }: { icon?: FolderIconId; image?: string; size?: number }) {
  if (image) return <img className="folder-glyph-img" src={image} width={size + 4} height={size + 4} alt="" draggable={false} />;
  const Glyph = GLYPHS[icon ?? "folder"];
  return <Glyph size={size} />;
}

export type FolderEditResult = { readonly name: string; readonly style: FolderStyle };

type Props = {
  readonly path: string;
  readonly name: string;
  readonly renamable: boolean;
  readonly style: FolderStyle;
  readonly onClose: () => void;
  readonly onSave: (result: FolderEditResult) => Promise<void>;
};

export function FolderEditModal({ path, name, renamable, style, onClose, onSave }: Props) {
  const [draftName, setDraftName] = useState(name);
  const [color, setColor] = useState<string | undefined>(style.color);
  const [icon, setIcon] = useState<FolderIconId | undefined>(style.icon);
  const [image, setImage] = useState<string | undefined>(style.image);
  const fileRef = useRef<HTMLInputElement>(null);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    try {
      setImage(await imageToIcon(file));
      setIcon(undefined);
      setError(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const checked = renamable ? checkFolderName(draftName) : { ok: true as const, name };
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave({ name: checked.name, style: { ...(color ? { color } : {}), ...(icon ? { icon } : {}), ...(image ? { image } : {}) } });
    } catch (failure) {
      setError(String(failure));
      setBusy(false);
    }
  };

  return <Modal label={`Edit folder ${path}`} onClose={() => { if (!busy) onClose(); }}>
    <form className="folder-edit" onSubmit={(event) => void submit(event)}>
      <div className="session-editor-heading">
        <div><span className="eyebrow">SESSION FOLDER</span><h2>Edit folder</h2><p>{path}</p></div>
        <button type="button" className="icon-button" aria-label="Close folder editor" disabled={busy} onClick={onClose}><X size={17} /></button>
      </div>
      <label className="folder-edit-field">Name
        <input data-initial-focus value={draftName} disabled={!renamable || busy} maxLength={80} spellCheck={false} onChange={(event) => setDraftName(event.target.value)} />
      </label>
      <div className="folder-edit-field">Color
        <div className="folder-edit-swatches" role="radiogroup" aria-label="Folder color">
          <button type="button" role="radio" aria-checked={!color} className={`folder-swatch none${color ? "" : " selected"}`} title="Default" onClick={() => setColor(undefined)}><X size={11} /></button>
          {FOLDER_COLORS.map((value) => <button key={value} type="button" role="radio" aria-checked={color === value} aria-label={value} title={value}
            className={`folder-swatch${color === value ? " selected" : ""}`} style={{ background: value }} onClick={() => setColor(value)} />)}
        </div>
      </div>
      <div className="folder-edit-field">Icon
        <div className="folder-edit-icons" role="radiogroup" aria-label="Folder icon">
          {FOLDER_ICON_IDS.map((id) => <button key={id} type="button" role="radio" aria-checked={!image && (icon ?? "folder") === id} title={id}
            className={`folder-icon-choice${!image && (icon ?? "folder") === id ? " selected" : ""}`} style={{ "--folder-color": color ?? "var(--amber)" } as CSSProperties}
            onClick={() => { setImage(undefined); setIcon(id === "folder" ? undefined : id); }}><FolderGlyph icon={id} size={16} /></button>)}
          <button type="button" className={`folder-icon-choice upload${image ? " selected" : ""}`} title="Upload your own icon" aria-label="Upload your own icon" onClick={() => fileRef.current?.click()}>
            {image ? <FolderGlyph image={image} size={16} /> : <ImagePlus size={16} />}
          </button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ""; }} />
        </div>
      </div>
      {error && <div className="remote-files-error" role="alert">{error}</div>}
      <div className="session-editor-footer">
        <span>{renamable ? "Renaming moves every session inside this folder." : "This folder cannot be renamed."}</span>
        <div><button type="button" className="outline-button" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className="outline-button" disabled={busy}>Save</button></div>
      </div>
    </form>
  </Modal>;
}
