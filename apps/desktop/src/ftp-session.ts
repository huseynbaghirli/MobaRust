import { Channel, invoke } from "@tauri-apps/api/core";
import { createSshAuthHandler, type SshAuthEvent } from "./ssh-authentication.ts";
import { confirmAction } from "./text-prompt.ts";

export type FtpOptions = { security: "none" | "explicit" | "implicit"; trusted_certificate?: string };

export type FtpConnectRequest = {
  host: string;
  port: number;
  username: string;
  credentialId?: string;
  security: FtpOptions["security"];
  trustedCertificate?: string;
};

export const FTP_SECURITY: Record<FtpOptions["security"], string> = {
  explicit: "FTPS · encrypted",
  implicit: "FTPS · encrypted from the first byte (port 990)",
  none: "FTP · not encrypted",
};

export type FtpForm = FtpOptions & { username: string; credentialId: string };

export const NEW_FTP: FtpForm = { security: "explicit", username: "", credentialId: "" };

type FtpFailure = { message: string; certificate?: { fingerprint: string; reason: string } };

export type SavedFtpSession = {
  hostname: string;
  port: number;
  username?: string | null;
  auth: { kind: string; credentialRef?: string | null };
  options?: { ftp?: FtpOptions };
};

/** Certificates trusted for connections that are not saved, until the program ends. */
const trusted = new Map<string, string>();

/** Connects, and asks about a certificate this computer does not trust. The request comes back with the certificate the user trusted. */
export async function openFtp(request: FtpConnectRequest, onError: (message: string) => void, onSecret?: (secret: string) => void): Promise<{ terminalId: string; host: string; request: FtpConnectRequest }> {
  const address = `${request.host}:${request.port}`;
  let current = request.trustedCertificate ? request : { ...request, trustedCertificate: trusted.get(address) };
  for (;;) {
    const authEvents = new Channel<SshAuthEvent>();
    authEvents.onmessage = createSshAuthHandler(onError, onSecret, "FTP login");
    try {
      return { ...await invoke<{ terminalId: string; host: string }>("ftp_connect", { request: current, authEvents }), request: current };
    } catch (error) {
      const failure = error && typeof error === "object" && "message" in error ? error as FtpFailure : { message: String(error) };
      if (!failure.certificate) throw failure;
      const { fingerprint, reason } = failure.certificate;
      if (!await confirmAction(`This computer does not trust the certificate of ${address}: ${reason}.\n\nCompare this fingerprint (SHA-256) with the one the owner of the server gives you:\n${fingerprint}\n\nMobaRust will then accept only this certificate.`, "Trust this certificate?", "Trust and connect")) throw failure;
      trusted.set(address, fingerprint);
      current = { ...current, trustedCertificate: fingerprint };
    }
  }
}

export function ftpRequestFrom(session: SavedFtpSession): FtpConnectRequest {
  const { security = "explicit", trusted_certificate: trustedCertificate } = session.options?.ftp ?? {};
  return {
    host: session.hostname,
    port: session.port,
    username: session.username || "anonymous",
    credentialId: session.auth.kind === "password" ? session.auth.credentialRef ?? undefined : undefined,
    security,
    trustedCertificate,
  };
}

/** The saved session with the certificate the user trusted, or null when nothing changed. */
export function withCertificate<T extends SavedFtpSession>(session: T, trusted_certificate: string | undefined): T | null {
  if (!trusted_certificate || session.options?.ftp?.trusted_certificate === trusted_certificate) return null;
  return { ...session, options: { ...session.options, ftp: { security: "explicit", ...session.options?.ftp, trusted_certificate } } };
}
