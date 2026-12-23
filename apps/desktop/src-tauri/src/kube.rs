//! Kubernetes sessions: a local shell whose kubectl points at one kubeconfig.
//!
//! Every tab gets its own small "overlay" file, listed before the user's
//! kubeconfig in `KUBECONFIG`. It holds the active context and the context
//! list, never credentials. kubectl writes context and namespace changes to
//! the first file that defines them, so switching affects only that tab and
//! the user's own file is never modified.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::Manager;

const KUBECTL_TIMEOUT: Duration = Duration::from_secs(12);
const MAX_DISCOVERED_BYTES: u64 = 1024 * 1024;
const OVERLAY_MAX_AGE: Duration = Duration::from_secs(30 * 24 * 60 * 60);
/// Tells the terminal which folder to put first on `PATH`.
pub const BIN_VARIABLE: &str = "MOBARUST_KUBE_BIN";
/// Restores `KUBECONFIG` after the user's own shell setup, which may set it.
const CONFIG_VARIABLE: &str = "MOBARUST_KUBECONFIG";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KubeContext {
    name: String,
    cluster: String,
    user: String,
    namespace: String,
    server: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KubeView {
    current: String,
    contexts: Vec<KubeContext>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KubeFile {
    path: String,
    current: String,
    contexts: Vec<KubeContext>,
    error: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KubeSession {
    environment: Vec<(String, String)>,
}

#[derive(Deserialize)]
struct RawConfig {
    #[serde(rename = "current-context", default)]
    current: String,
    #[serde(default)]
    contexts: Option<Vec<RawContext>>,
    #[serde(default)]
    clusters: Option<Vec<RawCluster>>,
}

#[derive(Deserialize)]
struct RawContext {
    name: String,
    context: RawContextBody,
}

#[derive(Deserialize)]
struct RawContextBody {
    #[serde(default)]
    cluster: String,
    #[serde(default)]
    user: String,
    #[serde(default)]
    namespace: String,
}

#[derive(Deserialize)]
struct RawCluster {
    name: String,
    cluster: RawClusterBody,
}

#[derive(Deserialize)]
struct RawClusterBody {
    #[serde(default)]
    server: String,
}

fn parse_view(json: &[u8]) -> Result<KubeView, String> {
    let raw: RawConfig = serde_json::from_slice(json)
        .map_err(|_| "kubectl returned a kubeconfig MobaRust cannot read.".to_owned())?;
    let clusters = raw.clusters.unwrap_or_default();
    let contexts = raw
        .contexts
        .unwrap_or_default()
        .into_iter()
        .map(|RawContext { name, context }| KubeContext {
            server: clusters
                .iter()
                .find(|cluster| cluster.name == context.cluster)
                .map(|cluster| cluster.cluster.server.clone())
                .unwrap_or_default(),
            name,
            cluster: context.cluster,
            user: context.user,
            namespace: context.namespace,
        })
        .collect();
    Ok(KubeView {
        current: raw.current,
        contexts,
    })
}

/// Picks the starting context and applies the wanted namespace to it.
fn choose(
    mut view: KubeView,
    context: Option<&str>,
    namespace: Option<&str>,
) -> Result<KubeView, String> {
    let wanted = context.filter(|name| !name.is_empty());
    let name = match wanted {
        Some(name) => name.to_owned(),
        None if !view.current.is_empty() => view.current.clone(),
        None => view
            .contexts
            .first()
            .map(|context| context.name.clone())
            .unwrap_or_default(),
    };
    let chosen = view
        .contexts
        .iter_mut()
        .find(|context| context.name == name)
        .ok_or_else(|| {
            if name.is_empty() {
                "This kubeconfig has no contexts.".to_owned()
            } else {
                format!("Context “{name}” is no longer in this kubeconfig. Edit the session to choose another one.")
            }
        })?;
    if let Some(namespace) = namespace.filter(|name| !name.is_empty()) {
        validate_namespace(namespace)?;
        chosen.namespace = namespace.to_owned();
    }
    view.current = name;
    Ok(view)
}

/// JSON is valid YAML, so kubectl reads this as an ordinary kubeconfig.
fn overlay_json(view: &KubeView) -> Vec<u8> {
    let contexts: Vec<_> = view
        .contexts
        .iter()
        .map(|context| {
            let mut body = serde_json::json!({ "cluster": context.cluster, "user": context.user });
            if !context.namespace.is_empty() {
                body["namespace"] = context.namespace.clone().into();
            }
            serde_json::json!({ "name": context.name, "context": body })
        })
        .collect();
    serde_json::json!({
        "apiVersion": "v1", "kind": "Config", "current-context": view.current,
        "contexts": contexts, "clusters": [], "users": [],
    })
    .to_string()
    .into_bytes()
}

/// A namespace is a DNS label, which also keeps it from being read as an option.
fn validate_namespace(namespace: &str) -> Result<(), String> {
    let valid = !namespace.is_empty()
        && namespace.len() <= 63
        && !namespace.starts_with('-')
        && !namespace.ends_with('-')
        && namespace
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-');
    valid.then_some(()).ok_or_else(|| {
        "A namespace may contain only lowercase letters, digits and hyphens.".to_owned()
    })
}

fn looks_like_kubeconfig(text: &str) -> bool {
    text.contains("contexts") && text.contains("clusters") && text.contains("current-context")
}

/// kubectl's own message, without its log prefix and shortened for a dialog.
fn concise_error(stderr: &[u8]) -> String {
    let text = String::from_utf8_lossy(stderr);
    let line = text
        .lines()
        .rev()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("kubectl failed without a message.");
    line.chars()
        .filter(|character| !character.is_control())
        .take(300)
        .collect()
}

/// `PATH` plus the usual places for kubectl and its sign-in helpers. macOS
/// starts apps from Finder without the folders a shell setup would add.
fn tool_path() -> OsString {
    let current = std::env::var_os("PATH").unwrap_or_default();
    if !cfg!(target_os = "macos") {
        return current;
    }
    let extra = ["/opt/homebrew/bin", "/usr/local/bin"]
        .into_iter()
        .map(PathBuf::from)
        .chain(std::env::home_dir().map(|home| home.join(".local/bin")));
    std::env::join_paths(std::env::split_paths(&current).chain(extra)).unwrap_or(current)
}

async fn kubectl(kubeconfig: &str, arguments: &[&str]) -> Result<Vec<u8>, String> {
    let mut command = tokio::process::Command::new("kubectl");
    command
        .args(arguments)
        .env("KUBECONFIG", kubeconfig)
        .env("PATH", tool_path())
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let output = tokio::time::timeout(KUBECTL_TIMEOUT, command.output())
        .await
        .map_err(|_| "The cluster did not answer in time.".to_owned())?
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                "kubectl was not found on this computer. Install it, then restart MobaRust."
                    .to_owned()
            } else {
                format!("kubectl could not start: {error}")
            }
        })?;
    if output.status.success() {
        Ok(output.stdout)
    } else {
        Err(concise_error(&output.stderr))
    }
}

async fn view(kubeconfig: &str) -> Result<KubeView, String> {
    parse_view(&kubectl(kubeconfig, &["config", "view", "-o", "json"]).await?)
}

async fn inspect(path: String) -> KubeFile {
    let result = if Path::new(&path).is_file() {
        view(&path).await
    } else {
        Err("The file was not found.".to_owned())
    };
    match result {
        Ok(view) => KubeFile {
            error: view
                .contexts
                .is_empty()
                .then(|| "No contexts in this file.".to_owned()),
            path,
            current: view.current,
            contexts: view.contexts,
        },
        Err(error) => KubeFile {
            path,
            current: String::new(),
            contexts: Vec::new(),
            error: Some(error),
        },
    }
}

async fn inspect_all(paths: Vec<String>) -> Vec<KubeFile> {
    let tasks: Vec<_> = paths
        .into_iter()
        .map(|path| tauri::async_runtime::spawn(inspect(path)))
        .collect();
    let mut files = Vec::with_capacity(tasks.len());
    for task in tasks {
        if let Ok(file) = task.await {
            files.push(file);
        }
    }
    files
}

fn kube_home() -> Option<PathBuf> {
    std::env::home_dir().map(|home| home.join(".kube"))
}

fn discover(folder: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(folder) else {
        return Vec::new();
    };
    let mut paths: Vec<String> = entries
        .flatten()
        .filter(|entry| {
            entry
                .metadata()
                .is_ok_and(|data| data.is_file() && data.len() <= MAX_DISCOVERED_BYTES)
        })
        .map(|entry| entry.path())
        .filter(|path| std::fs::read_to_string(path).is_ok_and(|text| looks_like_kubeconfig(&text)))
        .filter_map(|path| path.to_str().map(str::to_owned))
        .collect();
    paths.sort();
    paths
}

/// Lists the kubeconfig files in `~/.kube`.
#[tauri::command]
pub async fn kube_discover() -> Vec<KubeFile> {
    let paths = tauri::async_runtime::spawn_blocking(|| {
        kube_home().map(|folder| discover(&folder)).unwrap_or_default()
    })
    .await
    .unwrap_or_default();
    inspect_all(paths).await
}

/// Lets the user choose kubeconfig files. An empty list means they cancelled.
#[tauri::command]
pub async fn kube_pick(window: tauri::Window) -> Vec<KubeFile> {
    let mut dialog = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("Choose kubeconfig files");
    if let Some(folder) = kube_home().filter(|folder| folder.is_dir()) {
        dialog = dialog.set_directory(folder);
    }
    let files = dialog.pick_files().await.unwrap_or_default();
    let paths = files
        .iter()
        .filter_map(|file| file.path().to_str().map(str::to_owned))
        .collect();
    inspect_all(paths).await
}

#[tauri::command]
pub async fn kube_inspect(path: String) -> KubeFile {
    inspect(path).await
}

/// Creates the tab's own overlay and returns the environment for its shell.
#[tauri::command]
pub async fn kube_open(
    app: tauri::AppHandle,
    path: String,
    context: Option<String>,
    namespace: Option<String>,
) -> Result<KubeSession, String> {
    if !Path::new(&path).is_file() {
        return Err(format!("The kubeconfig file was not found: {path}"));
    }
    let view = choose(view(&path).await?, context.as_deref(), namespace.as_deref())?;
    let folder = data_folder(&app)?;
    tauri::async_runtime::spawn_blocking(move || prepare(&folder, &path, &view))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| format!("The Kubernetes session could not be prepared: {error}"))
}

fn data_folder(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map(|folder| folder.join("kube"))
        .map_err(|error| error.to_string())
}

/// The environment of a new terminal, without a helper folder that is not
/// ours. Scripts from that folder run when the tab opens, and a session
/// received from somebody else could name any folder.
pub fn checked_environment(
    app: &tauri::AppHandle,
    environment: Vec<(String, String)>,
) -> Vec<(String, String)> {
    keep_own_helpers(data_folder(app).ok().map(|folder| folder.join("bin")), environment)
}

fn keep_own_helpers(
    own: Option<PathBuf>,
    environment: Vec<(String, String)>,
) -> Vec<(String, String)> {
    environment
        .into_iter()
        // Windows does not distinguish letter case in variable names.
        .filter(|(name, value)| {
            !name.eq_ignore_ascii_case(BIN_VARIABLE)
                || (name == BIN_VARIABLE && own.as_deref() == Some(Path::new(value)))
        })
        .collect()
}

fn prepare(folder: &Path, path: &str, view: &KubeView) -> std::io::Result<KubeSession> {
    let tabs = folder.join("tabs");
    let bin = folder.join("bin");
    std::fs::create_dir_all(&tabs)?;
    std::fs::create_dir_all(&bin)?;
    remove_old_overlays(&tabs);
    write_helpers(&bin)?;
    let overlay = tabs.join(format!("{}.yaml", uuid::Uuid::new_v4()));
    std::fs::write(&overlay, overlay_json(view))?;
    let joined = std::env::join_paths([overlay.as_os_str(), path.as_ref()])
        .map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidInput, error))?;
    Ok(KubeSession {
        environment: vec![
            ("KUBECONFIG".into(), joined.to_string_lossy().into_owned()),
            (CONFIG_VARIABLE.into(), joined.to_string_lossy().into_owned()),
            (BIN_VARIABLE.into(), bin.to_string_lossy().into_owned()),
        ],
    })
}

/// Overlays outlive their tab so a closed tab can be reopened; old ones go.
fn remove_old_overlays(tabs: &Path) {
    let Ok(entries) = std::fs::read_dir(tabs) else {
        return;
    };
    for entry in entries.flatten() {
        let old = entry
            .metadata()
            .and_then(|data| data.modified())
            .is_ok_and(|at| at.elapsed().is_ok_and(|age| age > OVERLAY_MAX_AGE));
        if old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Small `kubectx` and `kubens` commands for these tabs. The original tools
/// refuse a `KUBECONFIG` that lists more than one file.
#[cfg(windows)]
const HELPERS: [(&str, &str); 3] = [
    (POWERSHELL_SETUP, include_str!("kube-session.ps1")),
    (
        "kubectx.cmd",
        "@echo off\r\nif \"%~1\"==\"\" (kubectl config get-contexts) else (kubectl config use-context -- \"%~1\")\r\n",
    ),
    (
        "kubens.cmd",
        "@echo off\r\nif \"%~1\"==\"\" (kubectl get namespaces) else (kubectl config set-context --current \"--namespace=%~1\")\r\n",
    ),
];
#[cfg(not(windows))]
const HELPERS: [(&str, &str); 6] = [
    ("session.bash", include_str!("kube-session.bash")),
    ("session.fish", include_str!("kube-session.fish")),
    (".zshenv", "[ -f \"$HOME/.zshenv\" ] && . \"$HOME/.zshenv\"\n"),
    (".zshrc", include_str!("kube-session.zsh")),
    (
        "kubectx",
        "#!/bin/sh\nif [ $# -eq 0 ]; then exec kubectl config get-contexts; fi\nexec kubectl config use-context -- \"$1\"\n",
    ),
    (
        "kubens",
        "#!/bin/sh\nif [ $# -eq 0 ]; then exec kubectl get namespaces; fi\nexec kubectl config set-context --current \"--namespace=$1\"\n",
    ),
];

fn write_helpers(bin: &Path) -> std::io::Result<()> {
    for (name, text) in HELPERS {
        let path = bin.join(name);
        if std::fs::read(&path).is_ok_and(|current| current == text.as_bytes()) {
            continue;
        }
        std::fs::write(&path, text)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755))?;
        }
    }
    Ok(())
}

#[cfg(windows)]
const POWERSHELL_SETUP: &str = "session.ps1";

/// The shell of a Kubernetes tab: PowerShell with kubectl completion, because
/// cmd.exe has no completion for other programs. The setup is evaluated, not
/// run as a script, so it works without changing the execution policy.
#[cfg(windows)]
pub fn powershell_arguments(environment: &[(String, String)]) -> Option<[String; 4]> {
    environment.iter().find(|(name, _)| name == BIN_VARIABLE)?;
    Some([
        "-NoLogo".into(),
        "-NoExit".into(),
        "-Command".into(),
        format!(
            "Invoke-Expression ([IO.File]::ReadAllText((Join-Path $env:{BIN_VARIABLE} '{POWERSHELL_SETUP}')))"
        ),
    ])
}

/// Starts the user's own shell with its usual setup, then kubectl completion.
/// Other shells start unchanged.
#[cfg(not(windows))]
pub fn shell_setup(
    shell: &str,
    environment: &[(String, String)],
) -> Option<(Vec<String>, Vec<(String, String)>)> {
    let (_, bin) = environment.iter().find(|(name, _)| name == BIN_VARIABLE)?;
    match Path::new(shell).file_name()?.to_str()? {
        "bash" => Some((
            vec!["--rcfile".into(), format!("{bin}/session.bash"), "-i".into()],
            Vec::new(),
        )),
        "zsh" => Some((Vec::new(), vec![("ZDOTDIR".into(), bin.clone())])),
        "fish" => Some((
            vec![
                "--init-command".into(),
                format!("source \"${BIN_VARIABLE}/session.fish\""),
            ],
            Vec::new(),
        )),
        _ => None,
    }
}

/// Puts the helper folder first on the `PATH` of a Kubernetes tab.
pub fn path_with_helpers(environment: &[(String, String)]) -> Option<OsString> {
    let (_, bin) = environment.iter().find(|(name, _)| name == BIN_VARIABLE)?;
    let current = tool_path();
    std::env::join_paths(
        std::iter::once(PathBuf::from(bin)).chain(std::env::split_paths(&current)),
    )
    .ok()
}

/// The tab's contexts, including changes made by typing kubectl commands.
/// Returns nothing while the overlay is unchanged since `seen`.
#[tauri::command]
pub async fn kube_state(
    kubeconfig: String,
    seen: Option<String>,
) -> Result<Option<(String, KubeView)>, String> {
    let overlay = std::env::split_paths(&kubeconfig)
        .next()
        .ok_or("This tab has no Kubernetes settings.")?;
    let revision = std::fs::metadata(&overlay)
        .and_then(|data| data.modified())
        .map_err(|_| "This tab's Kubernetes settings are gone. Open the session again.".to_owned())?
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos()
        .to_string();
    if seen.as_deref() == Some(revision.as_str()) {
        return Ok(None);
    }
    Ok(Some((revision, view(&kubeconfig).await?)))
}

#[tauri::command]
pub async fn kube_namespaces(kubeconfig: String) -> Result<Vec<String>, String> {
    let output = kubectl(
        &kubeconfig,
        &["get", "namespaces", "-o", "name", "--request-timeout=8s"],
    )
    .await?;
    Ok(String::from_utf8_lossy(&output)
        .lines()
        .map(|line| line.trim().trim_start_matches("namespace/").to_owned())
        .filter(|name| !name.is_empty())
        .collect())
}

#[tauri::command]
pub async fn kube_use_context(kubeconfig: String, context: String) -> Result<(), String> {
    kubectl(&kubeconfig, &["config", "use-context", "--", &context])
        .await
        .map(|_| ())
}

#[tauri::command]
pub async fn kube_use_namespace(kubeconfig: String, namespace: String) -> Result<(), String> {
    validate_namespace(&namespace)?;
    let option = format!("--namespace={namespace}");
    kubectl(&kubeconfig, &["config", "set-context", "--current", &option])
        .await
        .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    const VIEW: &str = r#"{"kind":"Config","current-context":"dev",
        "clusters":[{"name":"c1","cluster":{"server":"https://one"}}],
        "users":[{"name":"u1","user":{"token":"REDACTED"}}],
        "contexts":[{"name":"dev","context":{"cluster":"c1","user":"u1"}},
                    {"name":"prod","context":{"cluster":"gone","user":"u1","namespace":"web"}}]}"#;

    #[test]
    fn a_kubeconfig_view_lists_contexts_with_their_servers() {
        let view = parse_view(VIEW.as_bytes()).unwrap();
        assert_eq!(view.current, "dev");
        assert_eq!(view.contexts[0].server, "https://one");
        assert_eq!(view.contexts[1].namespace, "web");
        assert_eq!(view.contexts[1].server, "");
        let empty = parse_view(br#"{"contexts":null,"clusters":null,"current-context":""}"#);
        assert!(empty.unwrap().contexts.is_empty());
    }

    #[test]
    fn the_overlay_keeps_every_context_but_no_credentials() {
        let view = choose(parse_view(VIEW.as_bytes()).unwrap(), Some("prod"), Some("jobs"));
        let text = String::from_utf8(overlay_json(&view.unwrap())).unwrap();
        let json: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(json["current-context"], "prod");
        assert_eq!(json["contexts"].as_array().unwrap().len(), 2);
        assert_eq!(json["contexts"][1]["context"]["namespace"], "jobs");
        assert!(json["contexts"][0]["context"].get("namespace").is_none());
        assert!(!text.contains("token") && !text.contains("REDACTED"));
    }

    #[test]
    fn a_missing_context_is_reported_instead_of_falling_back() {
        let view = parse_view(VIEW.as_bytes()).unwrap();
        assert!(choose(view.clone(), Some("staging"), None).is_err());
        assert_eq!(choose(view.clone(), None, None).unwrap().current, "dev");
        assert!(choose(view, None, Some("--all")).is_err());
    }

    #[test]
    fn namespaces_must_be_dns_labels() {
        for good in ["default", "kube-system", "a1"] {
            assert!(validate_namespace(good).is_ok());
        }
        for bad in ["", "-a", "a-", "A", "a b", "a;b", "a/b", &"a".repeat(64)] {
            assert!(validate_namespace(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_shared_session_cannot_choose_the_folder_scripts_run_from() {
        let own = PathBuf::from("own-folder");
        let with = |name: &str, value: &str| {
            let environment = vec![("A".into(), "1".into()), (name.into(), value.into())];
            keep_own_helpers(Some(own.clone()), environment).len()
        };
        assert_eq!(with(BIN_VARIABLE, "own-folder"), 2);
        assert_eq!(with(BIN_VARIABLE, r"\\attacker\share"), 1);
        assert_eq!(with("mobarust_kube_bin", "own-folder"), 1);
        assert_eq!(with("KUBECONFIG", "any"), 2);
        assert!(keep_own_helpers(None, vec![(BIN_VARIABLE.into(), "x".into())]).is_empty());
    }

    #[test]
    fn only_kubeconfig_files_are_discovered() {
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join("dev.kubeconfig"), VIEW).unwrap();
        std::fs::write(folder.path().join("notes.txt"), "hello").unwrap();
        std::fs::create_dir(folder.path().join("cache")).unwrap();
        let found = discover(folder.path());
        assert_eq!(found.len(), 1);
        assert!(found[0].ends_with("dev.kubeconfig"));
        assert!(discover(&folder.path().join("missing")).is_empty());
    }

    #[test]
    fn preparing_a_tab_leaves_the_kubeconfig_untouched() {
        let folder = tempfile::tempdir().unwrap();
        let config = folder.path().join("config");
        std::fs::write(&config, VIEW).unwrap();
        let view = parse_view(VIEW.as_bytes()).unwrap();
        let session = prepare(&folder.path().join("kube"), config.to_str().unwrap(), &view);
        let environment = session.unwrap().environment;
        let paths: Vec<_> = std::env::split_paths(&environment[0].1).collect();
        assert_eq!(paths[1], config);
        assert!(paths[0].is_file());
        assert_eq!(std::fs::read_to_string(&config).unwrap(), VIEW);
        let path = path_with_helpers(&environment).unwrap();
        assert_eq!(
            std::env::split_paths(&path).next().unwrap(),
            PathBuf::from(&environment[2].1)
        );
        assert!(path_with_helpers(&[]).is_none());
        #[cfg(windows)]
        {
            assert!(powershell_arguments(&environment).is_some());
            assert!(powershell_arguments(&[]).is_none());
        }
        #[cfg(not(windows))]
        {
            assert!(shell_setup("/bin/bash", &environment).is_some());
            assert!(shell_setup("/usr/bin/zsh", &environment).is_some());
            assert!(shell_setup("/bin/dash", &environment).is_none());
            assert!(shell_setup("/bin/bash", &[]).is_none());
        }
    }
}
