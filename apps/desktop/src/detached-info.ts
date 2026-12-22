import type { ITheme } from "@xterm/xterm";

export type DetachedInfo = {
  nativeId: string;
  protocol: "ssh" | "telnet" | "serial" | null;
  title: string;
  seed: string;
  theme: ITheme;
  fontFamily: string;
  fontSize: number;
};

export const DETACH_STORAGE_PREFIX = "mobarust.detach.";

/** Same filter the native side uses to build the window label. */
export function detachKey(terminalId: string): string {
  return terminalId.replace(/[^A-Za-z0-9_-]/g, "");
}
