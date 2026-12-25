//! Tunnels that run without a tab, each over a connection of its own.

use tauri::State;

use super::*;
use crate::CredentialResolver;
use mobarust_core::{ForwardKind, PortForward};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenTunnelRequest {
    pub id: String,
    pub request: SshConnectRequest,
    pub forward: PortForward,
}

/// What runs for one tunnel. The listener outlives a lost connection.
struct Plan {
    id: String,
    forward: PortForward,
    listener: Option<TunnelListener>,
    port: u16,
    /// Kept, so the tunnel can be stopped at any time.
    _registered: Registered,
    cancel: watch::Receiver<bool>,
}

/// An idle line without this would look open for hours after it broke.
const KEEPALIVE_SECONDS: u64 = 30;

impl Plan {
    fn event(&self, state: TunnelState, error: Option<String>) -> SshTunnelEvent {
        SshTunnelEvent {
            tunnel_id: self.id.clone(),
            terminal_id: String::new(),
            local_host: self.forward.bind_host.clone(),
            local_port: self.port,
            target_host: match self.forward.kind {
                ForwardKind::Dynamic => "SOCKS5".into(),
                _ => self.forward.target_host.clone(),
            },
            target_port: self.forward.target_port,
            kind: match self.forward.kind {
                ForwardKind::Local => TunnelKind::Local,
                ForwardKind::Remote => TunnelKind::Remote,
                ForwardKind::Dynamic => TunnelKind::Dynamic,
            },
            state,
            connections: 0,
            bytes_forwarded: 0,
            error,
        }
    }

    /// Runs until the user stops it or it fails. A remote listener reports the
    /// port the server gave it.
    async fn run(
        &self,
        manager: &SshManager,
        app: &AppHandle,
        connection: Arc<SshConnection>,
        ready: oneshot::Sender<Result<SshTunnelResponse, String>>,
    ) {
        let emit = |event| manager.emit_tunnel(app, event);
        let bind_host = self.forward.bind_host.clone();
        let answer = SshTunnelResponse {
            tunnel_id: self.id.clone(),
            bind_host: bind_host.clone(),
            bind_port: self.port,
        };
        match (self.forward.kind, self.listener.clone()) {
            (ForwardKind::Local, Some(listener)) => {
                let _ = ready.send(Ok(answer));
                let job = LocalForwardJob {
                    tunnel_id: self.id.clone(),
                    terminal_id: String::new(),
                    bind_host,
                    bind_port: self.port,
                    target_host: self.forward.target_host.clone(),
                    target_port: self.forward.target_port,
                    listener,
                    cancel: self.cancel.clone(),
                };
                run_local_forward(emit, manager.clone(), connection, job).await;
            }
            (ForwardKind::Dynamic, Some(listener)) => {
                let _ = ready.send(Ok(answer));
                let job = DynamicForwardJob {
                    tunnel_id: self.id.clone(),
                    terminal_id: String::new(),
                    bind_host,
                    bind_port: self.port,
                    listener,
                    cancel: self.cancel.clone(),
                };
                run_dynamic_forward(emit, manager.clone(), connection, job).await;
            }
            _ => {
                let job = RemoteForwardJob {
                    tunnel_id: self.id.clone(),
                    terminal_id: String::new(),
                    bind_host,
                    bind_port: self.forward.bind_port,
                    target_host: self.forward.target_host.clone(),
                    target_port: self.forward.target_port,
                    cancel: self.cancel.clone(),
                };
                run_remote_forward(emit, manager.clone(), connection, job, ready).await;
            }
        }
    }
}

/// Holds the entry of a tunnel from the start until its task ends.
struct Registered {
    manager: SshManager,
    id: String,
    stop: watch::Sender<bool>,
}

impl Drop for Registered {
    fn drop(&mut self) {
        self.manager.release_tunnel(&self.id, &self.stop);
    }
}

impl SshManager {
    /// Forgets a saved tunnel, but not one that was started again since.
    fn release_tunnel(&self, id: &str, stop: &watch::Sender<bool>) {
        if let Ok(mut tunnels) = self.tunnels.lock()
            && tunnels
                .get(id)
                .is_some_and(|control| control.cancel.same_channel(stop))
        {
            tunnels.remove(id);
        }
    }

    /// Takes the port, signs in, and answers when the tunnel listens.
    pub async fn open_tunnel(
        &self,
        app: AppHandle,
        vault: Arc<dyn CredentialLookup>,
        wanted: OpenTunnelRequest,
        auth_events: Channel<SshAuthEvent>,
    ) -> Result<SshTunnelResponse, SshManagerError> {
        let OpenTunnelRequest {
            id,
            mut request,
            forward,
        } = wanted;
        forward
            .validate()
            .map_err(|error| SshManagerError::InvalidRequest(error.into()))?;
        validate_ssh_connection_policy(&request)?;
        request
            .server_alive_interval
            .get_or_insert(KEEPALIVE_SECONDS);
        let mut shutdown = self.shutdown.subscribe();
        if *shutdown.borrow() {
            return Err(SshManagerError::Closed);
        }
        let (stop, mut cancelled) = watch::channel(false);
        {
            let mut tunnels = self.tunnels.lock().map_err(|_| SshManagerError::Closed)?;
            if tunnels.contains_key(&id) {
                return Err(SshManagerError::InvalidRequest(
                    "this tunnel is already running".into(),
                ));
            }
            tunnels.insert(
                id.clone(),
                TunnelControl {
                    terminal_id: String::new(),
                    cancel: stop.clone(),
                },
            );
        }
        let registered = Registered {
            manager: self.clone(),
            id: id.clone(),
            stop,
        };
        // A port that is taken is known before any password is asked for.
        let listener = match forward.kind {
            ForwardKind::Remote => None,
            _ => Some(
                bind_tunnel_listener(&forward.bind_host, forward.bind_port)
                    .await
                    .map_err(|error| {
                        listener_error(&forward.bind_host, forward.bind_port, &error)
                    })?,
            ),
        };
        let port = match &listener {
            Some(listener) => listener
                .local_addr()
                .map_err(|error| SshManagerError::InvalidRequest(error.to_string()))?
                .port(),
            None => forward.bind_port,
        };
        let connection = tokio::select! {
            biased;
            _ = shutdown.changed() => return Err(SshManagerError::Closed),
            _ = cancelled.changed() => return Err(SshManagerError::InvalidRequest("the tunnel was stopped".into())),
            connection = connect_transport(vault.as_ref(), &request, self, &auth_events, None) => Arc::new(connection?),
        };
        let plan = Plan {
            id,
            forward,
            listener,
            port,
            _registered: registered,
            cancel: cancelled,
        };
        let (ready, answer) = oneshot::channel();
        tauri::async_runtime::spawn(keep_open(
            self.clone(),
            app,
            vault,
            request,
            auth_events,
            plan,
            connection,
            ready,
        ));
        answer
            .await
            .map_err(|_| SshManagerError::Closed)?
            .map_err(SshManagerError::InvalidRequest)
    }
}

/// Keeps one tunnel open until it is stopped, or the tries are used up.
#[allow(clippy::too_many_arguments)]
async fn keep_open(
    manager: SshManager,
    app: AppHandle,
    vault: Arc<dyn CredentialLookup>,
    request: SshConnectRequest,
    auth_events: Channel<SshAuthEvent>,
    plan: Plan,
    mut connection: Arc<SshConnection>,
    ready: oneshot::Sender<Result<SshTunnelResponse, String>>,
) {
    #[cfg(target_os = "macos")]
    let _activity = session_activity::SshActivity::begin();
    let mut shutdown = manager.shutdown.subscribe();
    let mut cancel = plan.cancel.clone();
    // The first answer goes to the caller, and tells whether the start worked.
    let (mut answer, listens) = oneshot::channel();
    let mut first = Some(tokio::spawn(async move {
        let result: Result<SshTunnelResponse, String> = listens
            .await
            .unwrap_or_else(|_| Err("the SSH connection was lost".into()));
        let opened = result.is_ok();
        let _ = ready.send(result);
        opened
    }));
    // Kept for a whole try: a listener on the server ends when nobody waits for
    // its answer.
    let mut _waits = None;
    let mut started = Instant::now();
    let mut tries = 0;
    loop {
        let line_closed = tokio::select! {
            () = plan.run(&manager, &app, Arc::clone(&connection), answer) => false,
            () = connection.closed() => true,
            _ = shutdown.changed() => {
                let _ = connection.disconnect().await;
                return;
            }
        };
        if let Some(first) = first.take()
            && !first.await.unwrap_or(false)
        {
            // The caller knows; a tunnel that never listened does not try again.
            if line_closed {
                let reason = "the SSH connection was lost".to_owned();
                manager.emit_tunnel(&app, plan.event(TunnelState::Failed, Some(reason)));
            }
            let _ = connection.disconnect().await;
            return;
        }
        let mut lost = "the SSH connection was lost".to_owned();
        if !line_closed {
            // Stopped by the user, or it failed and said why. A remote listener
            // also ends when the line does, a moment before the connection counts
            // as closed.
            let line_is_gone = !*cancel.borrow()
                && tokio::time::timeout(Duration::from_secs(1), connection.closed())
                    .await
                    .is_ok();
            // The server may hold the port of the lost line for a while.
            let port_is_held =
                plan.forward.kind == ForwardKind::Remote && tries > 0 && !*cancel.borrow();
            if !line_is_gone && !port_is_held {
                let _ = connection.disconnect().await;
                return;
            }
            if !line_is_gone {
                lost = "the server did not open the port again".to_owned();
            }
        }
        let _ = connection.disconnect().await;
        if *cancel.borrow() {
            manager.emit_tunnel(&app, plan.event(TunnelState::Stopped, None));
            return;
        }
        let outcome = match next_shell_reconnect_count(
            tries,
            started.elapsed(),
            request.reconnect_attempts,
        ) {
            None => ReconnectOutcome::Failed {
                attempts: request.reconnect_attempts,
                last_error: lost,
            },
            Some(next) => {
                tries = next;
                reconnect_with_backoff(
                    &mut cancel,
                    lost,
                    request.reconnect_attempts,
                    |attempt, error| {
                        manager.emit_tunnel(
                            &app,
                            plan.event(
                                TunnelState::Reconnecting,
                                Some(format!("Try {attempt}: {error}")),
                            ),
                        );
                    },
                    |_| connect_transport(vault.as_ref(), &request, &manager, &auth_events, None),
                    |attempt| Duration::from_secs(1_u64 << (attempt - 1).min(5)),
                )
                .await
            }
        };
        match outcome {
            ReconnectOutcome::Connected { value, .. } => {
                connection = Arc::new(value);
                started = Instant::now();
                let (again, waits) = oneshot::channel();
                answer = again;
                _waits = Some(waits);
            }
            ReconnectOutcome::Cancelled => {
                manager.emit_tunnel(&app, plan.event(TunnelState::Stopped, None));
                return;
            }
            ReconnectOutcome::Failed { last_error, .. } => {
                manager.emit_tunnel(&app, plan.event(TunnelState::Failed, Some(last_error)));
                return;
            }
        }
    }
}

#[tauri::command]
pub async fn ssh_open_tunnel(
    app: AppHandle,
    manager: State<'_, SshManager>,
    vault: State<'_, CredentialResolver>,
    request: OpenTunnelRequest,
    auth_events: Channel<SshAuthEvent>,
) -> Result<SshTunnelResponse, crate::SshConnectFailure> {
    let vault: Arc<dyn CredentialLookup> = Arc::new(vault.inner().clone());
    let explain = crate::SshConnectFailure::explainer(&request.request);
    manager
        .open_tunnel(app, vault, request, auth_events)
        .await
        .map_err(explain)
}
