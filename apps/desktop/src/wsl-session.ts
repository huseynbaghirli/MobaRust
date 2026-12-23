export type WslDetails = { readonly distribution: string; readonly username: string };

type Environment = ReadonlyArray<readonly [string, string]>;
type SessionLike = { readonly protocol: string; readonly environment?: Environment };

const DISTRIBUTION = "MOBARUST_WSL_DISTRIBUTION";
const USERNAME = "MOBARUST_WSL_USER";

/** A WSL session is a local one that names a distribution. */
export function wslDetails(session: SessionLike): WslDetails | null {
  const valueOf = (name: string) => session.environment?.find(([key]) => key === name)?.[1];
  const distribution = valueOf(DISTRIBUTION);
  if (session.protocol !== "LOCAL" || !distribution) return null;
  return { distribution, username: valueOf(USERNAME) ?? "" };
}

export function wslEnvironment({ distribution, username }: WslDetails): Array<[string, string]> {
  return username ? [[DISTRIBUTION, distribution], [USERNAME, username]] : [[DISTRIBUTION, distribution]];
}

/** Docker's own distributions have no shell to work in. */
export function usableDistributions(names: readonly string[]): string[] {
  return names.filter((name) => !/^docker-desktop(-data)?$/i.test(name));
}

export function isLinuxUsername(value: string): boolean {
  return /^[a-z_][a-z0-9_.-]{0,31}$/i.test(value);
}
