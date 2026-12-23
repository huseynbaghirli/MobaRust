import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, LoaderCircle, Search, ShipWheel } from "lucide-react";
import { Modal } from "./Modal";
import { isNamespaceName, type KubeView } from "./kube-session";

const POLL_MS = 2000;

/** Follows the tab's context, including changes made by typing kubectl commands. */
function useKubeState(kubeconfig: string) {
  const [state, setState] = useState<{ view: KubeView | null; error: string | null }>({ view: null, error: null });
  const seen = useRef<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      const update = await invoke<[string, KubeView] | null>("kube_state", { kubeconfig, seen: seen.current });
      if (!update) return;
      seen.current = update[0];
      setState({ view: update[1], error: null });
    } catch (error) {
      setState((current) => ({ ...current, error: String(error) }));
    }
  }, [kubeconfig]);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);
  return { ...state, refresh };
}

function Switcher({ kubeconfig, view, refresh, onClose }: { kubeconfig: string; view: KubeView; refresh: () => Promise<void>; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [namespaces, setNamespaces] = useState<{ context: string; names: string[] | null; error: string | null }>({ context: "", names: null, error: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeContext = view.current;
  const active = view.contexts.find((item) => item.name === activeContext);
  const activeNamespace = active?.namespace || "default";

  useEffect(() => {
    let current = true;
    invoke<string[]>("kube_namespaces", { kubeconfig })
      .then((names) => { if (current) setNamespaces({ context: activeContext, names, error: null }); })
      .catch((reason) => { if (current) setNamespaces({ context: activeContext, names: [], error: String(reason) }); });
    return () => { current = false; };
  }, [kubeconfig, activeContext]);

  const change = async (command: "kube_use_context" | "kube_use_namespace", args: Record<string, string>, close: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await invoke(command, { kubeconfig, ...args });
      await refresh();
      setQuery("");
      if (close) onClose();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };
  const pickContext = (context: string) => void change("kube_use_context", { context }, false);
  const pickNamespace = (namespace: string) => void change("kube_use_namespace", { namespace }, true);

  const needle = query.trim().toLowerCase();
  const matches = (value: string) => value.toLowerCase().includes(needle);
  const loaded = namespaces.context === view.current ? namespaces : { names: null, error: null };
  const contexts = view.contexts.length > 1 ? view.contexts.filter((item) => matches(item.name)) : [];
  const names = [...new Set([activeNamespace, ...(loaded.names ?? [])])].sort().filter(matches);
  const typed = isNamespaceName(needle) && !names.includes(needle) ? needle : null;
  const chooseFirst = () => {
    if (names[0]) pickNamespace(names[0]);
    else if (contexts[0]) pickContext(contexts[0].name);
    else if (typed) pickNamespace(typed);
  };

  return <Modal label="Switch Kubernetes context or namespace" onClose={onClose}>
    <div className="kube-switcher">
      <div className="kube-search"><Search size={15} /><input data-initial-focus value={query} spellCheck={false} placeholder="Find or type a namespace" aria-label="Find a context or namespace" onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && needle && !busy) { event.preventDefault(); chooseFirst(); } }} />{busy && <LoaderCircle className="spin" size={15} />}</div>
      {error && <div className="connect-error" role="alert"><span>{error}</span></div>}
      <div className="kube-lists">
        {contexts.length > 0 && <section aria-label="Contexts"><h3>Context</h3>{contexts.map((item) => <button key={item.name} type="button" disabled={busy} aria-pressed={item.name === view.current} title={item.server} onClick={() => pickContext(item.name)}><span className="kube-check">{item.name === view.current && <Check size={13} />}</span>{item.name}</button>)}</section>}
        <section aria-label="Namespaces"><h3>Namespace <small>in {view.current}</small></h3>
          {names.map((item) => <button key={item} type="button" disabled={busy} aria-pressed={item === activeNamespace} onClick={() => pickNamespace(item)}><span className="kube-check">{item === activeNamespace && <Check size={13} />}</span>{item}</button>)}
          {typed && <button type="button" disabled={busy} onClick={() => pickNamespace(typed)}><span className="kube-check" />Use “{typed}”</button>}
          {loaded.names === null && <p className="kube-note"><LoaderCircle className="spin" size={13} /> Loading namespaces…</p>}
          {loaded.error && <p className="kube-note">The namespace list is unavailable: {loaded.error} You can still type a name above.</p>}
        </section>
      </div>
      <p className="kube-note kube-foot">Changes only this tab. In the terminal you can also type kubectx or kubens.</p>
    </div>
  </Modal>;
}

/** Shows the active tab's context and namespace, and switches them like kubectx and kubens. */
export function KubeSwitcher({ kubeconfig, onClosed }: { kubeconfig: string; onClosed: () => void }) {
  const { view, error, refresh } = useKubeState(kubeconfig);
  const [open, setOpen] = useState(false);
  const active = view?.contexts.find((item) => item.name === view.current);
  const label = view ? `${view.current || "no context"} / ${active?.namespace || "default"}` : error ? "kubectl error" : "kubectl…";
  return <>
    <button type="button" className="kube-chip" disabled={!view} title={error ?? `Switch context or namespace\n${label}`} onClick={() => setOpen(true)}><ShipWheel size={14} /><span>{label}</span></button>
    {open && view && <Switcher kubeconfig={kubeconfig} view={view} refresh={refresh} onClose={() => { setOpen(false); onClosed(); }} />}
  </>;
}
