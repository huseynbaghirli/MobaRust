import { useState, type FormEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Activity, Braces, Copy, Download, GitCompare, KeyRound, Power, Radar, X } from "lucide-react";
import { Modal } from "./Modal";
import { TextConverter, TextDiff } from "./TextToolsPanels";

export type ToolTab = "keygen" | "scanner" | "wol" | "text" | "diff";

type KeyKind = "ed25519" | "ecdsa-p256" | "ecdsa-p384" | "ecdsa-p521";

interface GeneratedKey {
  algorithm: string;
  privateKey: string;
  publicKey: string;
  fingerprint: string;
  encrypted: boolean;
}

interface DiscoveredHost {
  address: string;
  openPorts: number[];
}

const KEY_KINDS: ReadonlyArray<{ value: KeyKind; label: string }> = [
  { value: "ed25519", label: "Ed25519 (recommended)" },
  { value: "ecdsa-p256", label: "ECDSA P-256" },
  { value: "ecdsa-p384", label: "ECDSA P-384" },
  { value: "ecdsa-p521", label: "ECDSA P-521" },
];

const PORT_NAMES: Readonly<Record<number, string>> = {
  21: "FTP", 22: "SSH", 23: "Telnet", 80: "HTTP", 139: "NetBIOS", 443: "HTTPS", 445: "SMB", 3389: "RDP", 5900: "VNC", 8080: "HTTP-alt",
};

const SCAN_TIMEOUT_MS = 400;

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function callNative<T>(command: string, request: Record<string, unknown>): Promise<T> {
  if (!IS_TAURI) throw new Error("These tools need the desktop app; they are not available in the browser preview.");
  return invoke<T>(command, { request });
}

function errorText(error: unknown): string {
  return typeof error === "string" ? error : error instanceof Error ? error.message : "The operation failed.";
}

function downloadText(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function copyText(text: string): void {
  void navigator.clipboard?.writeText(text).catch(() => undefined);
}

function ToolField({ label, children }: { label: string; children: ReactNode }) {
  return <label className="tool-field"><span>{label}</span>{children}</label>;
}

function KeyGenerator() {
  const [kind, setKind] = useState<KeyKind>("ed25519");
  const [comment, setComment] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState<GeneratedKey | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (passphrase !== confirm) { setError("The two passphrases do not match."); return; }
    setBusy(true);
    setError(null);
    try {
      setKey(await callNative<GeneratedKey>("tools_generate_key", { kind, comment, passphrase: passphrase || null }));
      setPassphrase("");
      setConfirm("");
    } catch (failure) {
      setKey(null);
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };

  const baseName = `id_${kind.startsWith("ecdsa") ? "ecdsa" : "ed25519"}`;
  return <form className="tool-pane" onSubmit={(event) => void submit(event)}>
    <p className="tool-help">Generates an OpenSSH key pair on this computer. Nothing is stored; save the private key yourself. RSA is not offered.</p>
    <div className="tool-grid">
      <ToolField label="Key type"><select value={kind} onChange={(event) => setKind(event.target.value as KeyKind)}>{KEY_KINDS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></ToolField>
      <ToolField label="Comment"><input value={comment} maxLength={120} onChange={(event) => setComment(event.target.value)} placeholder="you@computer" /></ToolField>
      <ToolField label="Passphrase (optional)"><input type="password" autoComplete="new-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} /></ToolField>
      <ToolField label="Confirm passphrase"><input type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} /></ToolField>
    </div>
    <div className="tool-actions"><button type="submit" className="primary-button" disabled={busy}><KeyRound size={14} /> {busy ? "Generating…" : "Generate"}</button></div>
    {error && <p className="tool-error" role="alert">{error}</p>}
    {key && <div className="tool-result">
      <div className="tool-meta"><span>{key.algorithm}</span><span>{key.fingerprint}</span><span>{key.encrypted ? "passphrase protected" : "no passphrase"}</span></div>
      <label className="tool-field"><span>Public key</span><textarea readOnly rows={3} value={key.publicKey} onFocus={(event) => event.currentTarget.select()} /></label>
      <div className="tool-actions">
        <button type="button" className="outline-button" onClick={() => copyText(key.publicKey)}><Copy size={13} /> Copy public key</button>
        <button type="button" className="outline-button" onClick={() => downloadText(`${baseName}.pub`, `${key.publicKey}\n`)}><Download size={13} /> Save .pub</button>
        <button type="button" className="outline-button" onClick={() => downloadText(baseName, key.privateKey)}><Download size={13} /> Save private key</button>
      </div>
    </div>}
  </form>;
}

function NetworkScanner({ onConnect }: { onConnect: (host: string) => void }) {
  const [cidr, setCidr] = useState("192.168.1.0/24");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hosts, setHosts] = useState<DiscoveredHost[] | null>(null);

  const scan = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setHosts(await callNative<DiscoveredHost[]>("tools_discover_hosts", { cidr, timeoutMs: SCAN_TIMEOUT_MS }));
    } catch (failure) {
      setHosts(null);
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };

  return <form className="tool-pane" onSubmit={(event) => void scan(event)}>
    <p className="tool-help">Finds hosts that answer on common TCP ports (SSH, HTTP, SMB, RDP, VNC and more). Only private ranges from /22 to /30 are allowed.</p>
    <div className="tool-grid tool-grid-inline">
      <ToolField label="Network (CIDR)"><input value={cidr} onChange={(event) => setCidr(event.target.value)} placeholder="192.168.1.0/24" spellCheck={false} /></ToolField>
      <div className="tool-actions"><button type="submit" className="primary-button" disabled={busy}><Radar size={14} /> {busy ? "Scanning…" : "Scan"}</button></div>
    </div>
    {error && <p className="tool-error" role="alert">{error}</p>}
    {hosts && <div className="tool-result">
      <div className="tool-meta"><span>{hosts.length} host{hosts.length === 1 ? "" : "s"} found</span></div>
      {hosts.length > 0 && <table className="tool-table"><thead><tr><th>Address</th><th>Open services</th><th /></tr></thead><tbody>
        {hosts.map((host) => <tr key={host.address}>
          <td>{host.address}</td>
          <td>{host.openPorts.length ? host.openPorts.map((port) => `${PORT_NAMES[port] ?? "TCP"} ${port}`).join(", ") : "up (no open probe port)"}</td>
          <td><button type="button" className="outline-button" onClick={() => onConnect(host.address)}>Connect…</button></td>
        </tr>)}
      </tbody></table>}
    </div>}
  </form>;
}

function WakeOnLan() {
  const [mac, setMac] = useState("");
  const [broadcast, setBroadcast] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await callNative<void>("tools_wake_on_lan", { mac, broadcast: broadcast.trim() || null });
      setMessage({ ok: true, text: "Magic packet sent. The computer starts only if Wake-on-LAN is enabled on it." });
    } catch (failure) {
      setMessage({ ok: false, text: errorText(failure) });
    } finally {
      setBusy(false);
    }
  };

  return <form className="tool-pane" onSubmit={(event) => void send(event)}>
    <p className="tool-help">Sends a Wake-on-LAN magic packet to a computer on your local network.</p>
    <div className="tool-grid">
      <ToolField label="MAC address"><input value={mac} onChange={(event) => setMac(event.target.value)} placeholder="aa:bb:cc:dd:ee:ff" spellCheck={false} /></ToolField>
      <ToolField label="Broadcast address (optional)"><input value={broadcast} onChange={(event) => setBroadcast(event.target.value)} placeholder="255.255.255.255" spellCheck={false} /></ToolField>
    </div>
    <div className="tool-actions"><button type="submit" className="primary-button" disabled={busy || !mac.trim()}><Power size={14} /> {busy ? "Sending…" : "Wake up"}</button></div>
    {message && <p className={message.ok ? "tool-ok" : "tool-error"} role={message.ok ? "status" : "alert"}>{message.text}</p>}
  </form>;
}

const TABS: ReadonlyArray<{ id: ToolTab; label: string; icon: ReactNode }> = [
  { id: "keygen", label: "SSH key generator", icon: <KeyRound size={14} /> },
  { id: "scanner", label: "Network scanner", icon: <Radar size={14} /> },
  { id: "wol", label: "Wake-on-LAN", icon: <Power size={14} /> },
  { id: "text", label: "Base64 / hash / text", icon: <Braces size={14} /> },
  { id: "diff", label: "Text diff", icon: <GitCompare size={14} /> },
];

export function ToolsModal({ initialTab, onClose, onConnectHost, onOpenDiagnostics }: { initialTab: ToolTab; onClose: () => void; onConnectHost: (host: string) => void; onOpenDiagnostics: () => void }) {
  const [tab, setTab] = useState<ToolTab>(initialTab);
  return <Modal label="Tools" onClose={onClose}><section className="macros-modal tools-modal">
    <div className="session-editor-heading"><div><span className="eyebrow">TOOLBOX</span><h2>Tools</h2></div><button type="button" className="icon-button" aria-label="Close tools" onClick={onClose}><X size={17} /></button></div>
    <div className="tool-tabs" role="tablist">
      {TABS.map((item) => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={`tool-tab ${tab === item.id ? "active" : ""}`} onClick={() => setTab(item.id)}>{item.icon} {item.label}</button>)}
      <button type="button" className="tool-tab" onClick={() => { onClose(); onOpenDiagnostics(); }}><Activity size={14} /> Ping, traceroute &amp; port scan</button>
    </div>
    {tab === "keygen" && <KeyGenerator />}
    {tab === "scanner" && <NetworkScanner onConnect={(host) => { onClose(); onConnectHost(host); }} />}
    {tab === "wol" && <WakeOnLan />}
    {tab === "text" && <TextConverter />}
    {tab === "diff" && <TextDiff />}
  </section></Modal>;
}
