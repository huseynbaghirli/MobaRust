import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type PublicIp = { readonly ip: string; readonly country_code: string; readonly country: string };

const REFRESH_MS = 10 * 60 * 1000;

/** Minimal title-bar chip: country flag + public IP. Click copies the address. */
export function PublicIpBadge() {
  const [info, setInfo] = useState<PublicIp | null>(null);
  const [copied, setCopied] = useState(false);
  const [flagFailed, setFlagFailed] = useState(false);
  const load = useCallback(() => {
    invoke<PublicIp>("public_ip_info").then(setInfo, () => setInfo(null));
  }, []);
  useEffect(() => {
    load();
    const timer = window.setInterval(load, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);
  if (!info) return null;
  const copy = () => {
    void navigator.clipboard.writeText(info.ip).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    }, () => undefined);
  };
  return <button type="button" className="public-ip" onClick={copy} title={`${info.country} · public IP ${info.ip} (click to copy, right-click to refresh)`}
    onContextMenu={(event) => { event.preventDefault(); load(); }}>
    {flagFailed
      ? <span className="public-ip-code">{info.country_code.toUpperCase()}</span>
      : <img src={`https://flagcdn.com/w20/${info.country_code}.png`} width={16} height={12} alt={info.country} onError={() => setFlagFailed(true)} />}
    <span>{copied ? "Copied" : info.ip}</span>
  </button>;
}
