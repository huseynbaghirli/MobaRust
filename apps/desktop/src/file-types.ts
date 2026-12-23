export type FileBadge = { readonly label: string; readonly color: string };

const BADGES: Record<string, FileBadge> = {
  java: { label: "JV", color: "#e76f00" }, jar: { label: "JAR", color: "#c2410c" }, war: { label: "WAR", color: "#c2410c" }, class: { label: "CLS", color: "#b45309" }, jnlp: { label: "JNL", color: "#c2410c" },
  py: { label: "PY", color: "#3776ab" }, pyw: { label: "PY", color: "#3776ab" }, ipynb: { label: "NB", color: "#f37626" },
  js: { label: "JS", color: "#b59b00" }, mjs: { label: "JS", color: "#b59b00" }, ts: { label: "TS", color: "#3178c6" }, tsx: { label: "TSX", color: "#3178c6" }, jsx: { label: "JSX", color: "#0e7490" },
  sh: { label: "SH", color: "#2f9e44" }, bash: { label: "SH", color: "#2f9e44" }, zsh: { label: "SH", color: "#2f9e44" }, ps1: { label: "PS", color: "#2563a8" }, bat: { label: "BAT", color: "#4b5563" },
  rs: { label: "RS", color: "#b7410e" }, go: { label: "GO", color: "#00a7c4" }, c: { label: "C", color: "#5c6bc0" }, h: { label: "H", color: "#5c6bc0" }, cpp: { label: "C++", color: "#5c6bc0" }, cs: { label: "C#", color: "#7b3fa0" },
  php: { label: "PHP", color: "#6c78af" }, rb: { label: "RB", color: "#cc342d" }, sql: { label: "SQL", color: "#0f766e" },
  json: { label: "{ }", color: "#8a6d00" }, yaml: { label: "YML", color: "#b4308b" }, yml: { label: "YML", color: "#b4308b" }, xml: { label: "XML", color: "#c2410c" }, toml: { label: "TML", color: "#6b7280" },
  html: { label: "HTM", color: "#e34c26" }, css: { label: "CSS", color: "#2965f1" }, md: { label: "MD", color: "#4b5563" }, txt: { label: "TXT", color: "#6b7280" }, log: { label: "LOG", color: "#6b7280" },
  conf: { label: "CFG", color: "#6b7280" }, cfg: { label: "CFG", color: "#6b7280" }, ini: { label: "INI", color: "#6b7280" }, properties: { label: "PRP", color: "#6b7280" },
  zip: { label: "ZIP", color: "#a16207" }, tar: { label: "TAR", color: "#a16207" }, gz: { label: "GZ", color: "#a16207" }, tgz: { label: "TGZ", color: "#a16207" }, bz2: { label: "BZ", color: "#a16207" }, xz: { label: "XZ", color: "#a16207" }, "7z": { label: "7Z", color: "#a16207" }, rar: { label: "RAR", color: "#a16207" },
  png: { label: "IMG", color: "#7c3aed" }, jpg: { label: "IMG", color: "#7c3aed" }, jpeg: { label: "IMG", color: "#7c3aed" }, gif: { label: "GIF", color: "#7c3aed" }, svg: { label: "SVG", color: "#7c3aed" },
  pdf: { label: "PDF", color: "#dc2626" }, doc: { label: "DOC", color: "#2563eb" }, docx: { label: "DOC", color: "#2563eb" }, xls: { label: "XLS", color: "#15803d" }, xlsx: { label: "XLS", color: "#15803d" },
  rpm: { label: "RPM", color: "#be123c" }, deb: { label: "DEB", color: "#be123c" }, exe: { label: "EXE", color: "#475569" }, so: { label: "SO", color: "#475569" },
};

/** Extensions that are not readable as text, so double-click should open them with a local program. */
const BINARY = new Set(["jar", "war", "ear", "class", "jnlp", "zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar", "iso", "img", "exe", "dll", "so", "bin", "msi", "rpm", "deb", "dmg",
  "png", "jpg", "jpeg", "gif", "bmp", "ico", "webp", "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "mp3", "mp4", "avi", "mov", "mkv", "wav", "sqlite", "db", "woff", "woff2", "ttf", "pyc"]);

/** Extensions whose usual program only shows the file. Scripts, shortcuts, disk images and macro documents are left out. */
const SAFE_TO_OPEN = new Set(["", "bashrc", "bash_profile", "bash_history", "bash_logout", "profile", "vimrc", "viminfo", "gitignore", "gitconfig", "txt", "log", "md", "csv", "tsv", "json", "xml", "yaml", "yml", "toml", "ini", "cfg", "conf", "properties", "env", "sql", "css", "diff", "patch", "lock", "out", "err",
  "java", "c", "h", "cpp", "cs", "go", "rs", "ts", "tsx", "jsx", "png", "jpg", "jpeg", "gif", "bmp", "ico", "webp", "pdf", "docx", "xlsx", "pptx", "odt", "ods",
  "mp3", "mp4", "avi", "mov", "mkv", "wav", "zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar"]);

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
}

export function fileBadge(name: string): FileBadge | null {
  return BADGES[fileExtension(name)] ?? null;
}

export function opensAsText(name: string): boolean {
  return !BINARY.has(fileExtension(name));
}

/** Whether a file from a server can be opened with its default program without asking. */
export function isSafeToOpen(name: string): boolean {
  // Windows ignores trailing dots and spaces, so "a.py. " is still a script.
  // It also treats a file named just ".bat" as one.
  const trimmed = name.replace(/[. ]+$/, "");
  const dot = trimmed.lastIndexOf(".");
  return SAFE_TO_OPEN.has(dot < 0 ? "" : trimmed.slice(dot + 1).toLowerCase());
}
