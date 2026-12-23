export type KubeContext = { readonly name: string; readonly cluster: string; readonly user: string; readonly namespace: string; readonly server: string };
export type KubeView = { readonly current: string; readonly contexts: readonly KubeContext[] };
export type KubeFile = KubeView & { readonly path: string; readonly error: string | null };
export type KubeDetails = { readonly path: string; readonly context: string; readonly namespace: string };

type Environment = ReadonlyArray<readonly [string, string]>;
type SessionLike = { readonly protocol: string; readonly environment?: Environment };

const CONFIG = "KUBECONFIG";
const CONTEXT = "MOBARUST_KUBE_CONTEXT";
const NAMESPACE = "MOBARUST_KUBE_NAMESPACE";
const BIN = "MOBARUST_KUBE_BIN";
const OWN_NAMES: readonly string[] = [CONFIG, CONTEXT, NAMESPACE, BIN];

const valueOf = (environment: Environment | undefined, name: string) => environment?.find(([key]) => key === name)?.[1];

/** A Kubernetes session is a local one that names a kubeconfig and a starting context. */
export function kubeDetails(session: SessionLike): KubeDetails | null {
  const path = valueOf(session.environment, CONFIG);
  const context = valueOf(session.environment, CONTEXT);
  if (session.protocol !== "LOCAL" || !path || context === undefined) return null;
  return { path, context, namespace: valueOf(session.environment, NAMESPACE) ?? "" };
}

export function kubeEnvironment({ path, context, namespace }: KubeDetails, existing: Environment = []): Array<[string, string]> {
  const own: Array<[string, string]> = [[CONFIG, path], [CONTEXT, context]];
  if (namespace) own.push([NAMESPACE, namespace]);
  return [...own, ...otherVariables(existing)];
}

/** Variables the user added to the session, without the ones that describe the cluster. */
export function otherVariables(environment: Environment = []): Array<[string, string]> {
  return environment.filter(([name]) => !OWN_NAMES.includes(name)).map(([name, value]) => [name, value]);
}

/** The KUBECONFIG of a running Kubernetes tab, or null for any other terminal. */
export function kubeconfigOfTab(environment: Environment | undefined): string | null {
  return valueOf(environment, BIN) ? valueOf(environment, CONFIG) ?? null : null;
}

/** "shop-prod-readonly.kubeconfig" becomes "shop-prod-readonly"; plain "config" uses its context name. */
export function kubeSessionName(file: Pick<KubeFile, "path" | "current" | "contexts">): string {
  const name = (file.path.split(/[\\/]/).at(-1) ?? "").replace(/\.(kubeconfig|ya?ml|json|conf)$/i, "");
  return name && name !== "config" ? name : file.current || file.contexts[0]?.name || "Kubernetes";
}

export function isNamespaceName(value: string): boolean {
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(value);
}
