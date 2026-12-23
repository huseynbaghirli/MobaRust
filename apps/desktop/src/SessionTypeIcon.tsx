import { Cable, Globe, Network, ScreenShare, Server, ShipWheel, Terminal, type LucideIcon, type LucideProps } from "lucide-react";

const ICONS: Readonly<Record<string, LucideIcon>> = { LOCAL: Terminal, WEB: Globe, K8S: ShipWheel, VNC: ScreenShare, TELNET: Network, SERIAL: Cable };

/** A monitor with a four-pane window, for Windows remote desktops. */
function RemoteDesktopIcon({ size = 16, className }: LucideProps) {
  return <svg className={className} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <rect x="1" y="2" width="22" height="16" rx="2" fill="#1c7ed6" />
    <path d="M9 22h6M12 18v4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <path d="M7 5.6l4.4-.6v4.5H7zM12.4 4.9l4.9-.7v5.3h-4.9zM7 10.5h4.4V15L7 14.4zM12.4 10.5h4.9v5.3l-4.9-.7z" fill="#fff" />
  </svg>;
}

/** The icon that tells session types apart in lists. */
export function SessionTypeIcon({ type, size = 14 }: { type: string; size?: number }) {
  if (type === "RDP") return <RemoteDesktopIcon size={size + 2} />;
  const Icon = ICONS[type] ?? Server;
  return <Icon size={size} />;
}
