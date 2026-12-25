import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { Download, X } from "lucide-react";
import { isDue, isNewer, newestVersion, RELEASES, releasePage } from "./updates";
import { readUiPref, writeUiPref } from "./workspace-layout";

const FIRST_LOOK_MS = 5000;
const LOOK_AGAIN_MS = 60 * 60 * 1000;
export const UPDATE_CHECK_PREF = "update-check";

/** Looks once a day and tells about a new version without taking the focus. */
export function UpdateNotice() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    if (!RELEASES || !("__TAURI_INTERNALS__" in window)) return undefined;
    const look = async () => {
      if (readUiPref(UPDATE_CHECK_PREF) === "off" || !isDue(readUiPref("update-looked"), Date.now())) return;
      writeUiPref("update-looked", String(Date.now()));
      const found = await newestVersion();
      if (found && isNewer(found, await getVersion()) && readUiPref("update-skipped") !== found) setVersion(found);
    };
    // Without a network it tries again tomorrow.
    const quietly = () => void look().catch((error: unknown) => console.info("No answer about new versions:", error));
    const first = window.setTimeout(quietly, FIRST_LOOK_MS);
    const every = window.setInterval(quietly, LOOK_AGAIN_MS);
    return () => { window.clearTimeout(first); window.clearInterval(every); };
  }, []);
  if (!version) return null;
  return <div className="workspace-notice update-notice" role="status">
    <Download size={14} />
    <div><span>{`MobaRust ${version} is available`}</span></div>
    <button type="button" className="outline-button" onClick={() => window.open(releasePage(version), "_blank", "noopener,noreferrer")}>Open the download page</button>
    <button type="button" className="outline-button" onClick={() => { writeUiPref("update-skipped", version); setVersion(null); }}>Skip this version</button>
    <button type="button" className="icon-button" aria-label="Remind me later" title="Remind me later" onClick={() => setVersion(null)}><X size={14} /></button>
  </div>;
}
