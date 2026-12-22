export type ConnectFailureKind = "hostKey" | "agent" | "auth" | "timeout" | "other";

export type ConnectFailureInfo = {
  readonly id: string;
  readonly kind: ConnectFailureKind;
  readonly host: string;
  readonly port: number;
  readonly username: string;
  readonly profile?: string;
  readonly savedId?: string;
  readonly message: string;
  readonly observedFingerprint?: string;
  readonly expectedFingerprint?: string;
};

type TrustedHop = { host: string; port: number; pinnedFingerprint?: string; knownHostsPath?: string };

export function classifyConnectFailure(message: string): ConnectFailureKind {
  if (message.startsWith("SSH host key rejected")) return "hostKey";
  if (message.startsWith("SSH agent authentication failed")) return "agent";
  if (message.startsWith("The server rejected SSH authentication")) return "auth";
  if (message.startsWith("The SSH operation timed out")) return "timeout";
  return "other";
}

/** A cancelled prompt is the user's own decision; it needs no dialog. */
export function isUserCancellation(message: string): boolean {
  return message.startsWith("SSH authentication was cancelled");
}

/** True when the hop that presented the key already had a trust source, so no first-use review will follow. */
export function keyMismatchesTrustedHop(request: TrustedHop & { jumpHosts?: TrustedHop[] }, key: { host: string; port: number }): boolean {
  const hops = [request, ...(request.jumpHosts ?? [])];
  return hops.some((hop) => hop.host === key.host && hop.port === key.port && Boolean(hop.pinnedFingerprint || hop.knownHostsPath));
}

export function expectedFingerprintFor(request: TrustedHop & { jumpHosts?: TrustedHop[] }, key: { host: string; port: number }): string | undefined {
  return [request, ...(request.jumpHosts ?? [])].find((hop) => hop.host === key.host && hop.port === key.port)?.pinnedFingerprint;
}

export const FAILURE_TITLES: Readonly<Record<ConnectFailureKind, string>> = {
  hostKey: "Server key does not match",
  agent: "SSH agent could not sign in",
  auth: "Server rejected the login",
  timeout: "Connection timed out",
  other: "Connection failed",
};

export const FAILURE_HINTS: Readonly<Record<ConnectFailureKind, readonly string[]>> = {
  hostKey: [
    "This host presented a different key than the one saved for it. That happens after a server reinstall, but it can also mean someone is intercepting the connection.",
    "Confirm the new fingerprint with the server's administrator before trusting it.",
    "Then open the session, clear the pinned fingerprint, and connect again to review the new key.",
  ],
  agent: [
    "Start an SSH agent (Windows: the OpenSSH Authentication Agent service, or Pageant) and load your key with ssh-add.",
    "Or edit the session and choose Password or Private key instead of Agent.",
  ],
  auth: ["Check the username, then the password or key chosen for this session."],
  timeout: ["Check that the address and port are right and that the server is reachable from this network."],
  other: [],
};
