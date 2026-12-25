import { useCallback, useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { requestFromSavedSession, type SavedSession, type SshConnectRequest } from "./connection-requests";
import { forwardKey, forwardRequest, isOpen, type PortForward, type SavedTunnel, type SshTunnelEvent } from "./forwards";
import { hostKeyOwner, type ObservedHostKey } from "./host-key-trust";
import { retainOperationHistory } from "./operation-history";
import type { SshAuthEvent } from "./ssh-authentication";
import { proxyProgram } from "./ssh-options";
import { confirmSessionStartup } from "./text-prompt";
import { preapproveStartup, proxyApproval, startupPreapproved } from "./workspace-layout";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const FINISHED_TUNNELS_KEPT = 20;

const without = <T,>(record: Record<string, T>, id: string): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([key]) => key !== id));

export type SignInQuestion = Extract<SshAuthEvent, { event: "challenge" }>;
type Failure = { message: string; observedHostKey?: ObservedHostKey | null };
type Started = { tunnelId: string; bindHost: string; bindPort: number };
type Tab = { remoteSessionId: string | null; remoteProtocol: string | null; status: string; savedId?: string; label: string };
const slotOf = (terminalId: string, forward: PortForward) => `${terminalId} ${forwardKey(forward)}`;

/** Only what the connection needs. Without a shell the rest has no use. */
function connectionOnly({ host, port, username, auth, knownHostsPath, pinnedFingerprint, serverAliveInterval, jumpHosts, ssh, cols, rows }: SshConnectRequest): SshConnectRequest {
  return { host, port, username, auth, knownHostsPath, pinnedFingerprint, serverAliveInterval, jumpHosts, ssh: ssh && { proxy: ssh.proxy, compression: ssh.compression, old_algorithms: ssh.old_algorithms }, cols, rows };
}

export const targetOfSession = (tunnel: SavedTunnel, sessions: SavedSession[]) => sessions.find(({ id }) => id === tunnel.session)?.name ?? "deleted session";
const nameOf = (tunnel: SavedTunnel, sessions: SavedSession[]) => tunnel.forward.name || targetOfSession(tunnel, sessions);

export type Tunnels = ReturnType<typeof useTunnels>;

/** Every open tunnel: the ones of a tab and the saved ones, which have a connection of their own. */
export function useTunnels({ sessions, tabs, connectTimeoutMs, trustKeys, onError, onWaiting }: {
  sessions: SavedSession[];
  tabs: Tab[];
  connectTimeoutMs: number;
  /** Shows new host keys and saves the accepted ones. */
  trustKeys: (reviews: Array<{ key: ObservedHostKey; sessions: SavedSession[] }>) => Promise<boolean>;
  onError: (message: string) => void;
  /** A tunnel that started by itself needs the user. */
  onWaiting: (message: string) => void;
}) {
  const [events, setEvents] = useState<SshTunnelEvent[]>([]);
  const [starting, setStarting] = useState<ReadonlySet<string>>(new Set());
  const [failures, setFailures] = useState<Record<string, string>>({});
  const [questions, setQuestions] = useState<Record<string, SignInQuestion>>({});
  /** Tab and forward → the tunnel that runs it. */
  const [ofTab, setOfTab] = useState<Record<string, string>>({});
  const current = useRef({ sessions, events, ofTab, connectTimeoutMs });
  useEffect(() => { current.current = { sessions, events, ofTab, connectTimeoutMs }; });

  useEffect(() => {
    if (!IS_TAURI) return;
    const listening = listen<SshTunnelEvent>("ssh://tunnel", ({ payload }) => {
      setEvents((known) => retainOperationHistory([...known.filter(({ tunnelId }) => tunnelId !== payload.tunnelId), payload], (event) => !isOpen(event), FINISHED_TUNNELS_KEPT));
      if (!payload.terminalId) setFailures((known) => payload.state === "failed" ? { ...known, [payload.tunnelId]: payload.error ?? "It stopped." } : without(known, payload.tunnelId));
    });
    listening.catch((error) => onError(`SSH tunnel updates are unavailable: ${String(error)}`));
    return () => { void listening.then((stop) => stop()).catch(() => undefined); };
  }, [onError]);

  const mark = useCallback((id: string, busy: boolean, failure?: string) => {
    setStarting((known) => new Set(busy ? [...known, id] : [...known].filter((other) => other !== id)));
    setFailures((known) => failure ? { ...known, [id]: failure } : without(known, id));
  }, []);

  const stop = useCallback((tunnelId: string) => invoke("ssh_cancel_tunnel", { tunnelId }).catch((error) => onError(String(error))), [onError]);

  // Saved tunnels.
  const stopped = useRef(new Set<string>());
  /** Signs in like the saved session, with its questions. */
  const openSaved = useCallback(async ({ id, session: sessionId, forward, reconnects }: SavedTunnel, byUser: boolean, onAuth: (event: SshAuthEvent) => void): Promise<void> => {
    stopped.current.delete(id);
    let catalog = byUser ? current.current.sessions : (await invoke<{ sessions: SavedSession[] }>("session_list")).sessions;
    for (;;) {
      const session = catalog.find((candidate) => candidate.id === sessionId);
      if (!session) throw new Error("Its SSH session was deleted. Choose another one.");
      const request = requestFromSavedSession(session, catalog);
      if (!request) throw new Error(`“${session.name}” has no user name or sign-in. Edit the session first.`);
      const program = proxyProgram(request);
      if (program && !startupPreapproved(proxyApproval(session.id), program)) {
        if (!byUser) throw new Error("The proxy command of its session was not reviewed yet. Press Start to see it.");
        if (!await confirmSessionStartup(program, "", undefined, `Run this program on your computer to connect to ${request.host}?`, "Review proxy command")) return;
        preapproveStartup(proxyApproval(session.id), program);
      }
      // One channel for each try: it ends with the call.
      const authEvents = new Channel<SshAuthEvent>(onAuth);
      try {
        await invoke("ssh_open_tunnel", { authEvents, request: { id, forward, request: { ...connectionOnly(request), reconnectAttempts: reconnects, connectTimeoutMs: current.current.connectTimeoutMs } } });
        return;
      } catch (error) {
        if (stopped.current.has(id)) return;
        const failure: Failure = error && typeof error === "object" && "message" in error ? error as Failure : { message: String(error) };
        const key = failure.observedHostKey;
        const owner = key && hostKeyOwner(key, session, catalog);
        if (owner && !byUser) throw new Error("This server is new here. Press Start to check its key.", { cause: error });
        if (!owner || !await trustKeys([{ key, sessions: [owner] }])) throw new Error(failure.message, { cause: error });
        catalog = (await invoke<{ sessions: SavedSession[] }>("session_list")).sessions;
      }
    }
  }, [trustKeys]);

  const startSaved = useCallback(async (tunnel: SavedTunnel, byUser = true) => {
    const { id } = tunnel;
    mark(id, true);
    const onAuth = (event: SshAuthEvent) => {
      if (event.event === "challenge" && !byUser) onWaiting(`The tunnel “${nameOf(tunnel, current.current.sessions)}” waits for your sign-in. Open the Tunnels view.`);
      setQuestions((known) => event.event === "challenge" ? { ...known, [id]: event } : known[id]?.requestId === event.requestId ? without(known, id) : known);
    };
    try {
      await openSaved(tunnel, byUser, onAuth);
      mark(id, false);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      mark(id, false, message);
      if (!byUser) onWaiting(`The tunnel “${nameOf(tunnel, current.current.sessions)}” did not start. ${message}`);
    }
  }, [mark, onWaiting, openSaved]);

  const stopSaved = useCallback((id: string) => { stopped.current.add(id); return stop(id); }, [stop]);

  const startedWithApp = useRef(false);
  useEffect(() => {
    if (!IS_TAURI || startedWithApp.current) return;
    startedWithApp.current = true;
    void invoke<{ tunnels?: SavedTunnel[] }>("settings_get").then(({ tunnels }) => {
      for (const tunnel of tunnels ?? []) if (tunnel.startWithApp) void startSaved(tunnel, false);
    }).catch(() => undefined); // The app says that the settings did not load.
  }, [startSaved]);

  const answer = useCallback((id: string, question: SignInQuestion, responses: string[] | null) => {
    setQuestions((known) => without(known, id));
    return invoke("ssh_authentication_answer", { requestId: question.requestId, responses })
      // Without an answer the tunnel would ask again at the next try.
      .then(() => responses ? undefined : stopSaved(id))
      .catch((error) => onError(String(error)));
  }, [onError, stopSaved]);

  // Forwards of a tab.
  /** The forwards each connected tab should have; a lost line starts them again. */
  const wanted = useRef(new Map<string, PortForward[]>());
  /** Stopped before the server answered. */
  const unwanted = useRef(new Set<string>());
  const startInTab = useCallback(async (terminalId: string, forward: PortForward) => {
    const slot = slotOf(terminalId, forward);
    wanted.current.set(terminalId, [...(wanted.current.get(terminalId) ?? []).filter((other) => forwardKey(other) !== forwardKey(forward)), forward]);
    unwanted.current.delete(slot);
    mark(slot, true);
    try {
      const started = await invoke<Started>(`ssh_start_${forward.kind}_forward`, { terminalId, request: forwardRequest(forward) });
      setOfTab((known) => ({ ...known, [slot]: started.tunnelId }));
      if (unwanted.current.delete(slot)) await stop(started.tunnelId);
      mark(slot, false);
      return started;
    } catch (error) {
      mark(slot, false, String(error));
      throw error;
    }
  }, [mark, stop]);

  const stopInTab = useCallback((terminalId: string, tunnelId: string | undefined, forward?: PortForward) => {
    const slot = forward && slotOf(terminalId, forward);
    wanted.current.set(terminalId, (wanted.current.get(terminalId) ?? []).filter((other) => {
      const own = slotOf(terminalId, other);
      return own !== slot && (!tunnelId || current.current.ofTab[own] !== tunnelId);
    }));
    // While it starts, the number is missing or the one of its last run.
    if (slot && starting.has(slot)) { unwanted.current.add(slot); return Promise.resolve(); }
    return tunnelId ? stop(tunnelId) : Promise.resolve();
  }, [starting, stop]);

  const connected = useRef(new Set<string>());
  useEffect(() => {
    for (const tab of tabs) {
      const terminalId = tab.remoteSessionId;
      if (tab.remoteProtocol !== "ssh" || !terminalId) continue;
      if (tab.status !== "connected") { connected.current.delete(terminalId); continue; }
      if (connected.current.has(terminalId)) continue;
      connected.current.add(terminalId);
      const session = tab.savedId && current.current.sessions.find(({ id }) => id === tab.savedId);
      if (!wanted.current.has(terminalId)) wanted.current.set(terminalId, session ? (session.options?.ssh?.forwards ?? []).filter(({ auto }) => auto) : []);
      const siblings = tab.savedId ? tabs.filter((other) => other !== tab && other.savedId === tab.savedId && other.remoteSessionId) : [];
      for (const forward of wanted.current.get(terminalId)!) {
        // A second tab of the same session leaves the port to the first one.
        const taken = forward.bind_port !== 0 && siblings.some((other) => isOpen(current.current.events.find(({ tunnelId }) => tunnelId === current.current.ofTab[slotOf(other.remoteSessionId!, forward)])));
        if (!taken) startInTab(terminalId, forward).catch((error) => onError(`${tab.label}: the forward ${forward.name || `on port ${forward.bind_port}`} did not start. ${String(error)}`));
      }
    }
  }, [onError, startInTab, tabs]);

  return { events, starting, failures, questions, ofTab, startSaved, stopSaved, answer, startInTab, stopInTab };
}
