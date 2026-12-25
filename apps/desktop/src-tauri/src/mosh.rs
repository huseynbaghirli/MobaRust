//! A terminal over Mosh. SSH signs in and starts the server; the Mosh client of
//! this computer then runs in a local terminal. Mosh has no Windows version, so
//! there it runs inside WSL.

use std::path::PathBuf;

use portable_pty::CommandBuilder;
use tauri::State;

use super::*;
use crate::CredentialResolver;
use crate::terminal::TerminalManager;

#[cfg(not(windows))]
const PLACES: [&str; 4] = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/opt/local/bin",
    "/usr/bin",
];

enum Client {
    #[cfg_attr(windows, allow(dead_code))]
    Program(PathBuf),
    #[cfg(windows)]
    Wsl(String),
}

/// An app started from the desktop often has a short search path.
#[cfg(not(windows))]
async fn client() -> Option<Client> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .chain(PLACES.map(PathBuf::from))
        .map(|folder| folder.join("mosh-client"))
        .find(|file| file.is_file())
        .map(Client::Program)
}

/// The first distribution that has Mosh. WSL lists the default one first.
#[cfg(windows)]
async fn client() -> Option<Client> {
    for name in crate::terminal::list_wsl_distributions().await.ok()? {
        let mut look = tokio::process::Command::new("wsl.exe");
        look.args(["--distribution", &name, "--exec", "sh", "-c"])
            .arg("command -v mosh-client")
            .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true);
        // A stopped distribution has to start first.
        let found = tokio::time::timeout(Duration::from_secs(20), look.status()).await;
        if matches!(found, Ok(Ok(status)) if status.success()) {
            return Some(Client::Wsl(name));
        }
    }
    None
}

fn missing_client() -> SshManagerError {
    SshManagerError::Mosh(
        if cfg!(windows) {
            "On Windows, Mosh runs inside WSL, and no WSL system here has it. In Ubuntu, install it with “sudo apt install mosh”, or turn Mosh off in this session."
        } else if cfg!(target_os = "macos") {
            "Mosh is not installed on this computer. Install it with “brew install mosh”, or turn Mosh off in this session."
        } else {
            "Mosh is not installed on this computer. Install the package mosh, or turn Mosh off in this session."
        }
        .into(),
    )
}

fn command(client: Client, server: &mobarust_ssh::MoshServer) -> CommandBuilder {
    // Mosh takes its key only from the environment. It never stands on the command line.
    let mut command = match client {
        Client::Program(program) => {
            let mut command = CommandBuilder::new(program);
            if let Some(locale) = missing_locale() {
                command.env("LC_ALL", locale);
            }
            command
        }
        #[cfg(windows)]
        Client::Wsl(distribution) => {
            let mut command = CommandBuilder::new("wsl.exe");
            command.args(["--distribution", &distribution, "--exec", "mosh-client"]);
            command.env("LC_ALL", "C.UTF-8");
            let shared = std::env::var("WSLENV").unwrap_or_default();
            let ours = "MOSH_KEY/u:MOSH_TITLE_NOPREFIX/u:TERM/u:COLORTERM/u:LC_ALL/u";
            command.env("WSLENV", format!("{shared}:{ours}").trim_start_matches(':'));
            command
        }
    };
    command.arg(server.address.to_string());
    command.arg(server.port.to_string());
    command.env("MOSH_KEY", &server.key);
    command.env("MOSH_TITLE_NOPREFIX", "1");
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    command
}

fn missing_locale() -> Option<&'static str> {
    let speaks_utf8 = ["LC_ALL", "LC_CTYPE", "LANG"]
        .into_iter()
        .filter_map(|name| std::env::var(name).ok())
        .find(|value| !value.is_empty())
        .is_some_and(|value| value.to_lowercase().replace('-', "").ends_with("utf8"));
    (!speaks_utf8).then_some(if cfg!(target_os = "macos") {
        "en_US.UTF-8"
    } else {
        "C.UTF-8"
    })
}

impl SshManager {
    async fn start_mosh(
        &self,
        vault: &dyn CredentialLookup,
        request: &SshConnectRequest,
        auth_events: &Channel<SshAuthEvent>,
    ) -> Result<mobarust_ssh::MoshServer, SshManagerError> {
        validate_ssh_connection_policy(request)?;
        let mut shutdown = self.shutdown.subscribe();
        let start = async {
            let connection = connect_transport(vault, request, self, auth_events, None).await?;
            let ports = request.ssh.mosh.and_then(|mosh| mosh.ports);
            let server = connection.start_mosh(ports).await;
            let _ = tokio::time::timeout(Duration::from_secs(2), connection.disconnect()).await;
            Ok(server?)
        };
        tokio::select! {
            biased;
            _ = shutdown.changed() => Err(SshManagerError::Closed),
            server = start => server,
        }
    }
}

#[tauri::command]
pub async fn mosh_connect(
    app: AppHandle,
    manager: State<'_, SshManager>,
    terminals: State<'_, TerminalManager>,
    vault: State<'_, CredentialResolver>,
    request: SshConnectRequest,
    auth_events: Channel<SshAuthEvent>,
) -> Result<SshConnectResponse, crate::SshConnectFailure> {
    let explain = crate::SshConnectFailure::explainer(&request);
    let connect = async {
        if !request.jump_hosts.is_empty() || request.ssh.proxy.is_some() {
            return Err(SshManagerError::Mosh(
                "Mosh needs a direct way to the server. This session uses a proxy or a jump host."
                    .into(),
            ));
        }
        let client = client().await.ok_or_else(missing_client)?;
        let server = manager
            .start_mosh(vault.inner(), &request, &auth_events)
            .await?;
        let size = |cells: u32| u16::try_from(cells).unwrap_or(u16::MAX);
        let terminal_id = terminals
            .start(
                app,
                size(request.cols),
                size(request.rows),
                command(client, &server),
                request.startup_command.clone(),
            )
            .map_err(|error| SshManagerError::Mosh(error.to_string()))?;
        Ok(SshConnectResponse {
            terminal_id,
            host: request.host.clone(),
        })
    };
    connect.await.map_err(explain)
}
