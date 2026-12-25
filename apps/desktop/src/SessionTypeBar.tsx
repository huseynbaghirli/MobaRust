import { SessionTypeIcon } from "./SessionTypeIcon";

export type NewSessionType = "ssh" | "telnet" | "rdp" | "vnc" | "serial" | "ftp" | "web" | "kubernetes" | "wsl";

const TYPES: ReadonlyArray<{ readonly id: NewSessionType; readonly label: string; readonly icon: string; readonly hint: string }> = [
  { id: "ssh", label: "SSH", icon: "SSH", hint: "Secure shell and files" },
  { id: "telnet", label: "Telnet", icon: "TELNET", hint: "Unencrypted terminal" },
  { id: "rdp", label: "RDP", icon: "RDP", hint: "Windows remote desktop (experimental)" },
  { id: "vnc", label: "VNC", icon: "VNC", hint: "Shared screen (experimental)" },
  { id: "serial", label: "Serial", icon: "SERIAL", hint: "Serial port device" },
  { id: "ftp", label: "FTP", icon: "FTP", hint: "Files on an FTP or FTPS server" },
  { id: "web", label: "Browser", icon: "WEB", hint: "Saved web page" },
  { id: "kubernetes", label: "Kubernetes", icon: "K8S", hint: "Terminal for a kubeconfig" },
  { id: "wsl", label: "WSL", icon: "WSL", hint: "Linux on this computer" },
];

const DESKTOP_ONLY: readonly NewSessionType[] = ["web", "kubernetes", "wsl"];

type Props = { readonly value: NewSessionType; readonly desktop: boolean; readonly onChange: (type: NewSessionType) => void };

/** The row of session types at the top of every new-session window. */
export function SessionTypeBar({ value, desktop, onChange }: Props) {
  const windows = navigator.platform.startsWith("Win");
  const shown = TYPES.filter(({ id }) => (desktop || !DESKTOP_ONLY.includes(id)) && (id !== "wsl" || windows));
  return <div className="session-type-bar" role="group" aria-label="Session type">
    {shown.map(({ id, label, icon, hint }) => <button key={id} type="button" aria-pressed={id === value} title={hint} onClick={() => { if (id !== value) onChange(id); }}>
      <span className={`session-icon remote type-${icon.toLowerCase()}`}><SessionTypeIcon type={icon} size={22} /></span>{label}
    </button>)}
  </div>;
}
