#![cfg(feature = "local-rdp-fixture")]

use std::collections::VecDeque;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use bytes::Bytes;
use ironrdp_cliprdr::backend::{ClipboardMessage, CliprdrBackend, CliprdrBackendFactory};
use ironrdp_cliprdr::pdu::{
    ClipboardFormat, ClipboardFormatId, ClipboardGeneralCapabilityFlags, FileContentsRequest,
    FileContentsResponse, FormatDataRequest, FormatDataResponse, LockDataId,
};
use ironrdp_server::{
    CliprdrServerFactory, ServerEventSender,
    BitmapUpdate, ConnectionHandler, Credentials, DesktopSize, DisplayUpdate, PostConnectionAction,
    RdpServer, RdpServerDisplay, RdpServerDisplayUpdates, RdpServerInputHandler, ServerEvent,
    TlsIdentityCtx,
};
use mobarust_remote_desktop::{
    DesktopProtocol, DisplaySize, HelperCommand, HelperCredential, HelperEvent,
    HelperLaunchConfig, HelperState, HelperSupervisor, WIRE_VERSION,
    decode_event_frame, encode_command_frame, encode_credential_frame, read_frame,
    write_frame_with_timeout,
};
use tokio::io::{AsyncWrite, AsyncWriteExt};
use tokio::process::{ChildStdout, Command};
use tokio::sync::{mpsc, oneshot};
use tokio::time::{sleep, timeout};

const WIDTH: u16 = 320;
const HEIGHT: u16 = 200;
const RESIZED_WIDTH: u16 = 400;
const RESIZED_HEIGHT: u16 = 240;
const FIXTURE_USER: &str = "fixture-user";
const FIXTURE_DOMAIN: &str = "fixture-domain";
const FIXTURE_PASSWORD: &str = "fixture-rdp-password";
const FIXTURE_WRONG_PASSWORD: &str = "fixture-wrong-password";

static LOCAL_RDP_TEST_LOCK: StdMutex<()> = StdMutex::new(());

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum InputKind {
    Keyboard,
    Mouse,
}

struct RecordingInputHandler {
    events: Arc<StdMutex<Vec<InputKind>>>,
}

impl RdpServerInputHandler for RecordingInputHandler {
    fn keyboard(&mut self, _event: ironrdp_server::KeyboardEvent) {
        self.events
            .lock()
            .expect("fixture input mutex poisoned")
            .push(InputKind::Keyboard);
    }

    fn mouse(&mut self, _event: ironrdp_server::MouseEvent) {
        self.events
            .lock()
            .expect("fixture input mutex poisoned")
            .push(InputKind::Mouse);
    }
}

struct StopAfterDisconnect {
    stop_after: usize,
    disconnects: usize,
}

impl StopAfterDisconnect {
    fn new(stop_after: usize) -> Self {
        Self {
            stop_after,
            disconnects: 0,
        }
    }
}

impl ConnectionHandler for StopAfterDisconnect {
    fn on_disconnected(
        &mut self,
        _peer: SocketAddr,
        _duration: Duration,
        _error: Option<&anyhow::Error>,
    ) -> PostConnectionAction {
        self.disconnects += 1;
        if self.disconnects >= self.stop_after {
            PostConnectionAction::Stop
        } else {
            PostConnectionAction::Continue
        }
    }
}

struct CountDisconnects(Arc<StdMutex<u32>>);

impl ConnectionHandler for CountDisconnects {
    fn on_disconnected(
        &mut self,
        _peer: SocketAddr,
        _duration: Duration,
        _error: Option<&anyhow::Error>,
    ) -> PostConnectionAction {
        *self.0.lock().unwrap() += 1;
        PostConnectionAction::Continue
    }
}

struct FixtureDisplay {
    size: DesktopSize,
    updates: VecDeque<mpsc::Receiver<DisplayUpdate>>,
    layouts: Arc<StdMutex<Vec<(u32, u32)>>>,
    /// When set, the server applies a requested size as Windows does.
    resized: Option<mpsc::Sender<DisplayUpdate>>,
}

struct FixtureDisplayUpdates {
    updates: mpsc::Receiver<DisplayUpdate>,
}

#[async_trait::async_trait]
impl RdpServerDisplayUpdates for FixtureDisplayUpdates {
    async fn next_update(&mut self) -> anyhow::Result<Option<DisplayUpdate>> {
        Ok(self.updates.recv().await)
    }
}

#[async_trait::async_trait]
impl RdpServerDisplay for FixtureDisplay {
    async fn size(&mut self) -> DesktopSize {
        self.size
    }

    async fn updates(&mut self) -> anyhow::Result<Box<dyn RdpServerDisplayUpdates>> {
        let updates = self
            .updates
            .pop_front()
            .expect("fixture display has no stream for this connection");
        Ok(Box::new(FixtureDisplayUpdates { updates }))
    }

    fn request_layout(&mut self, layout: ironrdp_displaycontrol::pdu::DisplayControlMonitorLayout) {
        if let Some(monitor) = layout.monitors().first() {
            let (width, height) = monitor.dimensions();
            if let Some(resized) = &self.resized {
                let size = DesktopSize {
                    width: u16::try_from(width).expect("fixture width"),
                    height: u16::try_from(height).expect("fixture height"),
                };
                let _ = resized.try_send(DisplayUpdate::Resize(size));
            }
            self.layouts
                .lock()
                .expect("fixture layout mutex poisoned")
                .push(monitor.dimensions());
        }
    }
}

struct DisposableFixtureDirectory(PathBuf);

impl Drop for DisposableFixtureDirectory {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn fixture_directory() -> DisposableFixtureDirectory {
    let directory = std::env::temp_dir().join(format!(
        "mobarust-rdp-server-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("system clock is before the Unix epoch")
            .as_nanos()
    ));
    std::fs::create_dir(&directory).expect("create disposable RDP fixture directory");
    DisposableFixtureDirectory(directory)
}

fn create_fixture_identity(directory: &Path) -> (PathBuf, PathBuf, PathBuf) {
    let ca_certificate = directory.join("fixture-ca-cert.pem");
    let ca_private_key = directory.join("fixture-ca-key.pem");
    let certificate = directory.join("server-cert.pem");
    let private_key = directory.join("server-key.pem");
    let csr = directory.join("server.csr");
    let ca_config = directory.join("fixture-ca.cnf");
    let extensions = directory.join("server-ext.cnf");
    std::fs::write(
        &ca_config,
        "[req]\nprompt = no\ndistinguished_name = fixture_dn\nx509_extensions = fixture_ca\n\n[fixture_dn]\nCN = MobaRust local RDP fixture CA\n\n[fixture_ca]\nbasicConstraints = critical, CA:TRUE\nkeyUsage = critical, keyCertSign, cRLSign\n",
    )
    .expect("write local RDP fixture CA configuration");
    let generated_ca = std::process::Command::new("openssl")
        .args(["req", "-x509", "-newkey", "rsa:2048", "-nodes"])
        .arg("-config")
        .arg(&ca_config)
        .args(["-days", "1", "-keyout"])
        .arg(&ca_private_key)
        .arg("-out")
        .arg(&ca_certificate)
        .output()
        .expect("openssl is required for the local RDP fixture");
    assert!(
        generated_ca.status.success(),
        "openssl could not create the local RDP fixture CA"
    );
    let generated_request = std::process::Command::new("openssl")
        .args([
            "req",
            "-new",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-subj",
            "/CN=127.0.0.1",
            "-keyout",
        ])
        .arg(&private_key)
        .arg("-out")
        .arg(&csr)
        .output()
        .expect("openssl is required for the local RDP fixture");
    assert!(
        generated_request.status.success(),
        "openssl could not create the local RDP fixture CSR"
    );

    std::fs::write(
        &extensions,
        "basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nsubjectAltName=IP:127.0.0.1\n",
    )
    .expect("write local RDP fixture certificate extensions");
    let generated_certificate = std::process::Command::new("openssl")
        .args(["x509", "-req", "-in"])
        .arg(&csr)
        .args(["-CA"])
        .arg(&ca_certificate)
        .args(["-CAkey"])
        .arg(&ca_private_key)
        .args(["-CAcreateserial", "-days", "1", "-out"])
        .arg(&certificate)
        .args(["-extfile"])
        .arg(&extensions)
        .output()
        .expect("openssl is required for the local RDP fixture");
    assert!(
        generated_certificate.status.success(),
        "openssl could not sign the local RDP fixture certificate"
    );
    (certificate, private_key, ca_certificate)
}

fn fixture_bitmap(pixel: [u8; 4]) -> BitmapUpdate {
    let width = std::num::NonZeroU16::new(WIDTH).expect("fixture width is non-zero");
    let height = std::num::NonZeroU16::new(HEIGHT).expect("fixture height is non-zero");
    let data = pixel.repeat(usize::from(WIDTH) * usize::from(HEIGHT));
    BitmapUpdate {
        x: 0,
        y: 0,
        width,
        height,
        format: ironrdp_server::PixelFormat::ARgb32,
        data: Bytes::from(data),
        stride: std::num::NonZeroUsize::new(usize::from(WIDTH) * pixel.len())
            .expect("fixture stride is non-zero"),
    }
}

async fn queued_bitmap(
    pixel: [u8; 4],
) -> (mpsc::Sender<DisplayUpdate>, mpsc::Receiver<DisplayUpdate>) {
    let (sender, receiver) = mpsc::channel(1);
    sender
        .send(DisplayUpdate::Bitmap(fixture_bitmap(pixel)))
        .await
        .expect("queue the disposable RDP framebuffer");
    (sender, receiver)
}

async fn next_event(stdout: &mut ChildStdout, phase: &str) -> HelperEvent {
    let frame = timeout(Duration::from_secs(8), read_frame(stdout))
        .await
        .unwrap_or_else(|_| panic!("RDP helper event timed out during {phase}"))
        .unwrap_or_else(|_| panic!("RDP helper event read failed during {phase}"))
        .unwrap_or_else(|| panic!("RDP helper closed its event pipe during {phase}"));
    decode_event_frame(&frame).expect("RDP helper emitted an invalid event frame")
}

async fn next_event_with_exit_info(
    stdout: &mut ChildStdout,
    child: &mut tokio::process::Child,
    phase: &str,
) -> HelperEvent {
    let frame = timeout(Duration::from_secs(8), read_frame(stdout))
        .await
        .unwrap_or_else(|_| panic!("RDP helper event timed out during {phase}"))
        .unwrap_or_else(|_| panic!("RDP helper event read failed during {phase}"));
    let Some(frame) = frame else {
        let status = child
            .try_wait()
            .expect("could not inspect RDP helper after event pipe close");
        panic!("RDP helper closed its event pipe during {phase}; status={status:?}");
    };
    decode_event_frame(&frame).expect("RDP helper emitted an invalid event frame")
}

async fn send_frame<W: AsyncWrite + Unpin>(writer: &mut W, frame: &[u8]) {
    write_frame_with_timeout(writer, frame)
        .await
        .expect("RDP helper native pipe write failed");
}

async fn server_port(sender: &tokio::sync::mpsc::UnboundedSender<ServerEvent>) -> u16 {
    let (reply_tx, reply_rx) = oneshot::channel();
    sender
        .send(ServerEvent::GetLocalAddr(reply_tx))
        .expect("RDP fixture server event channel closed before bind");
    let address = timeout(Duration::from_secs(5), reply_rx)
        .await
        .expect("RDP fixture server did not report its bound address")
        .expect("RDP fixture server address response was dropped")
        .expect("RDP fixture server did not bind an address");
    address.port()
}

#[tokio::test(flavor = "current_thread")]
async fn real_helper_controls_a_real_loopback_rdp_server() {
    let _test_lock = LOCAL_RDP_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    tokio::task::LocalSet::new()
        .run_until(async {
            let _ = ironrdp_server::tokio_rustls::rustls::crypto::ring::default_provider()
                .install_default();
            let fixture = fixture_directory();
            let (certificate, private_key, ca_certificate) = create_fixture_identity(&fixture.0);
            let identity = TlsIdentityCtx::init_from_paths(&certificate, &private_key)
                .expect("load the disposable RDP fixture identity");
            let input_events = Arc::new(StdMutex::new(Vec::new()));
            let layouts = Arc::new(StdMutex::new(Vec::new()));
            let (_display_tx, display_rx) = queued_bitmap([0xff, 0x19, 0x4d, 0x74]).await;

            let mut server = RdpServer::builder()
                .with_addr(([127, 0, 0, 1], 0))
                .with_hybrid(
                    identity
                        .make_acceptor()
                        .expect("build fixture TLS acceptor"),
                    identity.pub_key.clone(),
                )
                .with_input_handler(RecordingInputHandler {
                    events: Arc::clone(&input_events),
                })
                .with_display_handler(FixtureDisplay {
                    size: DesktopSize {
                        width: WIDTH,
                        height: HEIGHT,
                    },
                    updates: VecDeque::from([display_rx]),
                    layouts: Arc::clone(&layouts),
                    resized: None,
                })
                .with_connection_handler(Some(Box::new(StopAfterDisconnect::new(1))))
                .build();
            server.set_credentials(Some(Credentials {
                username: FIXTURE_USER.to_owned(),
                password: FIXTURE_PASSWORD.to_owned(),
                domain: Some(FIXTURE_DOMAIN.to_owned()),
            }));
            let server_events = server.event_sender().clone();
            let server_task = tokio::task::spawn_local(async move { server.run().await });
            let port = server_port(&server_events).await;

            let mut child = Command::new(env!("CARGO_BIN_EXE_mobarust-rdp-helper"))
                .args([
                    "--mobarust-protocol",
                    "rdp",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    &port.to_string(),
                    "--username",
                    FIXTURE_USER,
                    "--domain",
                    FIXTURE_DOMAIN,
                    "--reconnect-attempts",
                    "0",
                    "--width",
                    &WIDTH.to_string(),
                    "--height",
                    &HEIGHT.to_string(),
                    "--color-depth",
                    "32",
                ])
                .env("MOBARUST_RDP_FIXTURE_CA", &ca_certificate)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .kill_on_drop(true)
                .spawn()
                .expect("start the locally built RDP helper");
            let mut stdin = child.stdin.take().expect("RDP helper stdin unavailable");
            let mut stdout = child.stdout.take().expect("RDP helper stdout unavailable");

            assert!(matches!(
                next_event(&mut stdout, "hello").await,
                HelperEvent::Hello {
                    version: WIRE_VERSION
                }
            ));
            assert!(matches!(
                next_event(&mut stdout, "starting").await,
                HelperEvent::State {
                    state: HelperState::Starting
                }
            ));
            send_frame(
                &mut stdin,
                &encode_command_frame(&HelperCommand::Start {
                    protocol: mobarust_remote_desktop::DesktopProtocol::Rdp,
                    display: DisplaySize {
                        width: WIDTH,
                        height: HEIGHT,
                    },
                })
                .expect("encode RDP start command"),
            )
            .await;
            send_frame(
                &mut stdin,
                &encode_credential_frame(&HelperCredential::new(FIXTURE_PASSWORD))
                    .expect("encode RDP fixture credential"),
            )
            .await;
            stdin.flush().await.expect("flush RDP start frames");

            assert!(matches!(
                next_event(&mut stdout, "ready").await,
                HelperEvent::State {
                    state: HelperState::Ready
                }
            ));
            assert!(matches!(
                next_event(&mut stdout, "capabilities").await,
                HelperEvent::Capabilities { capabilities }
                    if capabilities.protocol == mobarust_remote_desktop::DesktopProtocol::Rdp
                        && capabilities.transport_encrypted
                        && capabilities.color_depths == vec![16, 32]
            ));

            let mut saw_active = false;
            let mut saw_frame = false;
            for _ in 0..8 {
                match next_event(&mut stdout, "real server session").await {
                    HelperEvent::State {
                        state: HelperState::Active,
                    } => saw_active = true,
                    HelperEvent::Framebuffer {
                        width,
                        height,
                        pixels,
                    } => {
                        assert_eq!((width, height), (WIDTH, HEIGHT));
                        assert_eq!(pixels.len(), usize::from(WIDTH) * usize::from(HEIGHT) * 4);
                        assert!(
                            pixels
                                .as_chunks::<4>()
                                .0
                                .iter()
                                .any(|pixel| pixel[0] != 0 || pixel[1] != 0 || pixel[2] != 0),
                            "real RDP fixture returned only black pixels; first pixel: {:?}",
                            pixels.get(..4)
                        );
                        saw_frame = true;
                    }
                    HelperEvent::Diagnostic { message, .. } => {
                        assert!(!message.contains(FIXTURE_PASSWORD));
                        panic!("real RDP fixture emitted a diagnostic: {message}");
                    }
                    _ => {}
                }
                if saw_active && saw_frame {
                    break;
                }
            }
            assert!(saw_active, "real RDP helper never reported Active");
            assert!(
                saw_frame,
                "real RDP helper never forwarded the server framebuffer"
            );

            send_frame(
                &mut stdin,
                &encode_command_frame(&HelperCommand::Key {
                    scancode: 0x1e,
                    pressed: true,
                })
                .expect("encode RDP keyboard input"),
            )
            .await;
            send_frame(
                &mut stdin,
                &encode_command_frame(&HelperCommand::Pointer {
                    x: 17,
                    y: 23,
                    buttons: 0,
                })
                .expect("encode RDP pointer input"),
            )
            .await;
            stdin.flush().await.expect("flush RDP input frames");

            timeout(Duration::from_secs(3), async {
                loop {
                    let events = input_events
                        .lock()
                        .expect("fixture input mutex poisoned")
                        .clone();
                    if events.contains(&InputKind::Keyboard) && events.contains(&InputKind::Mouse) {
                        break;
                    }
                    sleep(Duration::from_millis(25)).await;
                }
            })
            .await
            .expect("real RDP server did not receive helper keyboard and pointer input");

            send_frame(
                &mut stdin,
                &encode_command_frame(&HelperCommand::Resize {
                    display: DisplaySize {
                        width: RESIZED_WIDTH,
                        height: RESIZED_HEIGHT,
                    },
                })
                .expect("encode RDP resize input"),
            )
            .await;
            stdin.flush().await.expect("flush RDP resize frame");

            timeout(Duration::from_secs(3), async {
                loop {
                    let received = layouts
                        .lock()
                        .expect("fixture layout mutex poisoned")
                        .contains(&(u32::from(RESIZED_WIDTH), u32::from(RESIZED_HEIGHT)));
                    if received {
                        break;
                    }
                    sleep(Duration::from_millis(25)).await;
                }
            })
            .await
            .expect("real RDP server did not receive the helper resize");

            send_frame(
                &mut stdin,
                &encode_command_frame(&HelperCommand::Stop).expect("encode RDP stop command"),
            )
            .await;
            assert!(matches!(
                next_event(&mut stdout, "stopping").await,
                HelperEvent::State {
                    state: HelperState::Stopping
                }
            ));
            assert!(matches!(
                next_event(&mut stdout, "stopped").await,
                HelperEvent::State {
                    state: HelperState::Stopped
                }
            ));

            let status = timeout(Duration::from_secs(5), child.wait())
                .await
                .expect("RDP helper did not exit after Stop")
                .expect("could not wait for RDP helper");
            assert!(
                status.success(),
                "RDP helper exited unsuccessfully: {status}"
            );

            let server_result = timeout(Duration::from_secs(5), server_task)
                .await
                .expect("RDP fixture server did not stop after the helper disconnected")
                .expect("RDP fixture server task panicked");
            assert!(
                server_result.is_ok(),
                "RDP fixture server failed: {server_result:?}"
            );
        })
        .await;
}

#[tokio::test(flavor = "current_thread")]
async fn real_helper_reconnects_after_real_loopback_server_loss() {
    let _test_lock = LOCAL_RDP_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    tokio::task::LocalSet::new()
        .run_until(async {
            let _ = ironrdp_server::tokio_rustls::rustls::crypto::ring::default_provider()
                .install_default();
            let fixture = fixture_directory();
            let (certificate, private_key, ca_certificate) = create_fixture_identity(&fixture.0);
            let identity = TlsIdentityCtx::init_from_paths(&certificate, &private_key)
                .expect("load the disposable RDP fixture identity");
            let (first_sender, first_receiver) = queued_bitmap([0xff, 0x19, 0x4d, 0x74]).await;
            let (second_sender, second_receiver) = queued_bitmap([0xff, 0xa4, 0x3f, 0x7a]).await;

            let mut server = RdpServer::builder()
                .with_addr(([127, 0, 0, 1], 0))
                .with_hybrid(
                    identity
                        .make_acceptor()
                        .expect("build fixture TLS acceptor"),
                    identity.pub_key.clone(),
                )
                .with_no_input()
                .with_display_handler(FixtureDisplay {
                    size: DesktopSize {
                        width: WIDTH,
                        height: HEIGHT,
                    },
                    updates: VecDeque::from([first_receiver, second_receiver]),
                    layouts: Arc::new(StdMutex::new(Vec::new())),
                    resized: None,
                })
                .with_connection_handler(Some(Box::new(StopAfterDisconnect::new(2))))
                .build();
            server.set_credentials(Some(Credentials {
                username: FIXTURE_USER.to_owned(),
                password: FIXTURE_PASSWORD.to_owned(),
                domain: Some(FIXTURE_DOMAIN.to_owned()),
            }));
            let server_events = server.event_sender().clone();
            let server_task = tokio::task::spawn_local(async move { server.run().await });
            let port = server_port(&server_events).await;

            let mut child = Command::new(env!("CARGO_BIN_EXE_mobarust-rdp-helper"))
                .args([
                    "--mobarust-protocol",
                    "rdp",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    &port.to_string(),
                    "--username",
                    FIXTURE_USER,
                    "--domain",
                    FIXTURE_DOMAIN,
                    "--reconnect-enabled",
                    "--reconnect-attempts",
                    "1",
                    "--width",
                    &WIDTH.to_string(),
                    "--height",
                    &HEIGHT.to_string(),
                    "--color-depth",
                    "32",
                ])
                .env("MOBARUST_RDP_FIXTURE_CA", &ca_certificate)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .kill_on_drop(true)
                .spawn()
                .expect("start the locally built RDP helper");
            let mut stdin = child.stdin.take().expect("RDP helper stdin unavailable");
            let mut stdout = child.stdout.take().expect("RDP helper stdout unavailable");

            assert!(matches!(
                next_event(&mut stdout, "hello").await,
                HelperEvent::Hello {
                    version: WIRE_VERSION
                }
            ));
            assert!(matches!(
                next_event(&mut stdout, "starting").await,
                HelperEvent::State {
                    state: HelperState::Starting
                }
            ));
            send_frame(
                &mut stdin,
                &encode_command_frame(&HelperCommand::Start {
                    protocol: mobarust_remote_desktop::DesktopProtocol::Rdp,
                    display: DisplaySize {
                        width: WIDTH,
                        height: HEIGHT,
                    },
                })
                .expect("encode RDP start command"),
            )
            .await;
            send_frame(
                &mut stdin,
                &encode_credential_frame(&HelperCredential::new(FIXTURE_PASSWORD))
                    .expect("encode RDP fixture credential"),
            )
            .await;
            stdin.flush().await.expect("flush RDP start frames");

            assert!(matches!(
                next_event(&mut stdout, "ready").await,
                HelperEvent::State {
                    state: HelperState::Ready
                }
            ));
            assert!(matches!(
                next_event(&mut stdout, "capabilities").await,
                HelperEvent::Capabilities { capabilities }
                    if capabilities.protocol == mobarust_remote_desktop::DesktopProtocol::Rdp
                        && capabilities.transport_encrypted
            ));

            let mut first_pixels = None;
            let mut first_active = false;
            for _ in 0..8 {
                match next_event_with_exit_info(
                    &mut stdout,
                    &mut child,
                    "first real server session",
                )
                .await
                {
                    HelperEvent::State {
                        state: HelperState::Active,
                    } => first_active = true,
                    HelperEvent::Framebuffer {
                        width,
                        height,
                        pixels,
                    } => {
                        assert_eq!((width, height), (WIDTH, HEIGHT));
                        assert_eq!(pixels.len(), usize::from(WIDTH) * usize::from(HEIGHT) * 4);
                        first_pixels = Some(pixels);
                    }
                    HelperEvent::Diagnostic { message, .. } => {
                        assert!(!message.contains(FIXTURE_PASSWORD));
                        panic!("real RDP reconnect fixture emitted a diagnostic: {message}");
                    }
                    _ => {}
                }
                if first_active && first_pixels.is_some() {
                    break;
                }
            }
            let first_pixels =
                first_pixels.expect("first RDP fixture framebuffer was not received");
            assert!(
                first_active,
                "first RDP fixture session never became Active"
            );
            drop(first_sender);

            let mut saw_reconnecting = false;
            let mut saw_fresh_starting = false;
            let mut second_active = false;
            let mut second_pixels = None;
            for _ in 0..20 {
                match next_event(&mut stdout, "RDP reconnect").await {
                    HelperEvent::State {
                        state: HelperState::Reconnecting,
                    } => saw_reconnecting = true,
                    HelperEvent::State {
                        state: HelperState::Starting,
                    } if saw_reconnecting => saw_fresh_starting = true,
                    HelperEvent::State {
                        state: HelperState::Active,
                    } if saw_fresh_starting => second_active = true,
                    HelperEvent::Framebuffer {
                        width,
                        height,
                        pixels,
                    } if saw_fresh_starting => {
                        assert_eq!((width, height), (WIDTH, HEIGHT));
                        assert_eq!(pixels.len(), usize::from(WIDTH) * usize::from(HEIGHT) * 4);
                        second_pixels = Some(pixels);
                    }
                    HelperEvent::State {
                        state: HelperState::Failed,
                    } => panic!("RDP helper failed instead of reconnecting"),
                    HelperEvent::Diagnostic { message, .. } => {
                        assert!(!message.contains(FIXTURE_PASSWORD));
                        panic!("real RDP reconnect fixture emitted a diagnostic: {message}");
                    }
                    _ => {}
                }
                if second_active && second_pixels.is_some() {
                    break;
                }
            }
            assert!(
                saw_reconnecting,
                "RDP helper did not report the real connection loss"
            );
            assert!(
                saw_fresh_starting,
                "RDP helper did not start a fresh attempt after connection loss"
            );
            assert!(second_active, "reconnected RDP session never became Active");
            let second_pixels =
                second_pixels.expect("reconnected RDP framebuffer was not received");
            assert_ne!(
                first_pixels, second_pixels,
                "reconnected fixture framebuffer was stale"
            );

            send_frame(
                &mut stdin,
                &encode_command_frame(&HelperCommand::Stop).expect("encode RDP stop command"),
            )
            .await;
            stdin.flush().await.expect("flush RDP stop frame");
            assert!(matches!(
                next_event(&mut stdout, "stopping").await,
                HelperEvent::State {
                    state: HelperState::Stopping
                }
            ));
            assert!(matches!(
                next_event(&mut stdout, "stopped").await,
                HelperEvent::State {
                    state: HelperState::Stopped
                }
            ));
            drop(second_sender);

            let status = timeout(Duration::from_secs(5), child.wait())
                .await
                .expect("RDP helper did not exit after Stop")
                .expect("could not wait for RDP helper");
            assert!(
                status.success(),
                "RDP helper exited unsuccessfully after reconnect: {status}"
            );

            let server_result = timeout(Duration::from_secs(5), server_task)
                .await
                .expect("RDP fixture server did not stop after the second disconnect")
                .expect("RDP fixture server task panicked");
            assert!(
                server_result.is_ok(),
                "RDP reconnect fixture server failed: {server_result:?}"
            );
        })
        .await;
}

#[tokio::test(flavor = "current_thread")]
async fn real_helper_reports_rejected_credentials_from_real_loopback_server() {
    let _test_lock = LOCAL_RDP_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    tokio::task::LocalSet::new()
        .run_until(async {
            let _ = ironrdp_server::tokio_rustls::rustls::crypto::ring::default_provider()
                .install_default();
            let fixture = fixture_directory();
            let (certificate, private_key, ca_certificate) = create_fixture_identity(&fixture.0);
            let identity = TlsIdentityCtx::init_from_paths(&certificate, &private_key)
                .expect("load the disposable RDP fixture identity");
            let (_display_sender, display_receiver) = queued_bitmap([0xff, 0x19, 0x4d, 0x74]).await;

            let mut server = RdpServer::builder()
                .with_addr(([127, 0, 0, 1], 0))
                .with_hybrid(
                    identity
                        .make_acceptor()
                        .expect("build fixture TLS acceptor"),
                    identity.pub_key.clone(),
                )
                .with_no_input()
                .with_display_handler(FixtureDisplay {
                    size: DesktopSize {
                        width: WIDTH,
                        height: HEIGHT,
                    },
                    updates: VecDeque::from([display_receiver]),
                    layouts: Arc::new(StdMutex::new(Vec::new())),
                    resized: None,
                })
                .with_connection_handler(Some(Box::new(StopAfterDisconnect::new(1))))
                .build();
            server.set_credentials(Some(Credentials {
                username: FIXTURE_USER.to_owned(),
                password: FIXTURE_PASSWORD.to_owned(),
                domain: Some(FIXTURE_DOMAIN.to_owned()),
            }));
            let server_events = server.event_sender().clone();
            let server_task = tokio::task::spawn_local(async move { server.run().await });
            let port = server_port(&server_events).await;

            let mut child = Command::new(env!("CARGO_BIN_EXE_mobarust-rdp-helper"))
                .args([
                    "--mobarust-protocol",
                    "rdp",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    &port.to_string(),
                    "--username",
                    FIXTURE_USER,
                    "--domain",
                    FIXTURE_DOMAIN,
                    "--reconnect-attempts",
                    "0",
                    "--width",
                    &WIDTH.to_string(),
                    "--height",
                    &HEIGHT.to_string(),
                    "--color-depth",
                    "32",
                ])
                .env("MOBARUST_RDP_FIXTURE_CA", &ca_certificate)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .kill_on_drop(true)
                .spawn()
                .expect("start the locally built RDP helper");
            let mut stdin = child.stdin.take().expect("RDP helper stdin unavailable");
            let mut stdout = child.stdout.take().expect("RDP helper stdout unavailable");

            assert!(matches!(
                next_event(&mut stdout, "hello").await,
                HelperEvent::Hello {
                    version: WIRE_VERSION
                }
            ));
            assert!(matches!(
                next_event(&mut stdout, "starting").await,
                HelperEvent::State {
                    state: HelperState::Starting
                }
            ));
            send_frame(
                &mut stdin,
                &encode_command_frame(&HelperCommand::Start {
                    protocol: mobarust_remote_desktop::DesktopProtocol::Rdp,
                    display: DisplaySize {
                        width: WIDTH,
                        height: HEIGHT,
                    },
                })
                .expect("encode RDP start command"),
            )
            .await;
            send_frame(
                &mut stdin,
                &encode_credential_frame(&HelperCredential::new(FIXTURE_WRONG_PASSWORD))
                    .expect("encode incorrect RDP fixture credential"),
            )
            .await;
            stdin.flush().await.expect("flush RDP start frames");

            assert!(matches!(
                next_event(&mut stdout, "ready").await,
                HelperEvent::State {
                    state: HelperState::Ready
                }
            ));
            assert!(matches!(
                next_event(&mut stdout, "capabilities").await,
                HelperEvent::Capabilities { capabilities }
                    if capabilities.protocol == mobarust_remote_desktop::DesktopProtocol::Rdp
                        && capabilities.transport_encrypted
            ));

            let diagnostic = loop {
                match next_event(&mut stdout, "rejected credentials").await {
                    HelperEvent::Diagnostic { message, .. } => break message,
                    HelperEvent::State {
                        state: HelperState::Failed,
                    } => panic!("RDP helper failed before reporting the auth diagnostic"),
                    _ => {}
                }
            };
            assert_eq!(diagnostic, "RDP authentication or access was rejected");
            assert!(!diagnostic.contains(FIXTURE_PASSWORD));
            assert!(!diagnostic.contains(FIXTURE_WRONG_PASSWORD));
            assert!(matches!(
                next_event(&mut stdout, "failed").await,
                HelperEvent::State {
                    state: HelperState::Failed
                }
            ));

            let status = timeout(Duration::from_secs(5), child.wait())
                .await
                .expect("RDP helper did not exit after rejected credentials")
                .expect("could not wait for RDP helper");
            assert!(
                status.success(),
                "RDP helper exited unsuccessfully after rejected credentials: {status}"
            );

            let server_result = timeout(Duration::from_secs(5), server_task)
                .await
                .expect("RDP fixture server did not stop after rejected credentials")
                .expect("RDP fixture server task panicked");
            assert!(
                server_result.is_ok(),
                "RDP rejected-credentials fixture server failed: {server_result:?}"
            );
        })
        .await;
}

/// Starts the helper exactly as the application does.
async fn launch_like_application(port: u16, trusted: Option<String>) -> HelperSupervisor {
    let display = DisplaySize {
        width: WIDTH,
        height: HEIGHT,
    };
    let config = HelperLaunchConfig {
        program: env!("CARGO_BIN_EXE_mobarust-rdp-helper").into(),
        protocol: DesktopProtocol::Rdp,
        host: "127.0.0.1".into(),
        port,
        username: FIXTURE_USER.into(),
        domain: Some(FIXTURE_DOMAIN.into()),
        gateway_endpoint: None,
        gateway_username: None,
        gateway_credential_ref: None,
        display,
        color_depth: 32,
        audio_enabled: false,
        clipboard_enabled: true,
        vnc_quality: "balanced".into(),
        allow_insecure_vnc: false,
        trusted_certificate: trusted,
        desktop_scale: 125,
        credential_ref: "fixture".into(),
        reconnect_enabled: false,
        reconnect_attempts: 0,
    };
    let mut helper = HelperSupervisor::spawn(&config).expect("spawn the helper");
    helper
        .send_command(&HelperCommand::Start {
            protocol: DesktopProtocol::Rdp,
            display,
        })
        .await
        .expect("send start");
    helper
        .send_credentials(&HelperCredential::new(FIXTURE_PASSWORD))
        .await
        .expect("send credential");
    helper
}

/// Returns the first event `pick` accepts, or the diagnostic a user would see.
async fn wait_for<T>(
    helper: &mut HelperSupervisor,
    mut pick: impl FnMut(HelperEvent) -> Option<T>,
) -> Result<T, String> {
    timeout(Duration::from_secs(15), async {
        loop {
            match helper.read_event().await.expect("read helper event") {
                Some(HelperEvent::Diagnostic { message, .. }) => return Err(message),
                Some(event) => {
                    if let Some(found) = pick(event) {
                        return Ok(found);
                    }
                }
                None => return Err("helper exited".into()),
            }
        }
    })
    .await
    .expect("helper produced no result")
}

fn frame_size(event: HelperEvent) -> Option<(u16, u16)> {
    match event {
        HelperEvent::Framebuffer { width, height, .. } => Some((width, height)),
        _ => None,
    }
}

type ServerSender = Arc<StdMutex<Option<mpsc::UnboundedSender<ServerEvent>>>>;

/// The server side of the clipboard: copies one text and records what the
/// client offers.
#[derive(Clone, Debug)]
struct ServerClipboard {
    sender: ServerSender,
    pasted: Arc<StdMutex<Vec<String>>>,
}

const SERVER_TEXT: &str = "serverdən ə\r\nikinci sətir";

impl ServerClipboard {
    fn send(&self, message: ClipboardMessage) {
        let sender = self.sender.lock().unwrap();
        let _ = sender
            .as_ref()
            .expect("server sender")
            .send(ServerEvent::Clipboard(message));
    }
}

ironrdp_core::impl_as_any!(ServerClipboard);

impl CliprdrBackend for ServerClipboard {
    fn temporary_directory(&self) -> &str {
        ".cliprdr"
    }
    fn client_capabilities(&self) -> ClipboardGeneralCapabilityFlags {
        ClipboardGeneralCapabilityFlags::empty()
    }
    fn on_ready(&mut self) {}
    fn on_request_format_list(&mut self) {}
    fn on_process_negotiated_capabilities(&mut self, _: ClipboardGeneralCapabilityFlags) {}
    fn on_remote_copy(&mut self, formats: &[ClipboardFormat]) {
        if !formats.is_empty() {
            self.send(ClipboardMessage::SendInitiatePaste(
                ClipboardFormatId::CF_UNICODETEXT,
            ));
        }
    }
    fn on_format_data_request(&mut self, _: FormatDataRequest) {
        self.send(ClipboardMessage::SendFormatData(
            FormatDataResponse::new_unicode_string(SERVER_TEXT),
        ));
    }
    fn on_format_data_response(&mut self, response: FormatDataResponse<'_>) {
        if let Ok(text) = response.to_unicode_string() {
            self.pasted.lock().unwrap().push(text);
        }
    }
    fn on_file_contents_request(&mut self, _: FileContentsRequest) {}
    fn on_file_contents_response(&mut self, _: FileContentsResponse<'_>) {}
    fn on_lock(&mut self, _: LockDataId) {}
    fn on_unlock(&mut self, _: LockDataId) {}
}

impl CliprdrBackendFactory for ServerClipboard {
    fn build_cliprdr_backend(&self) -> Box<dyn CliprdrBackend> {
        Box::new(self.clone())
    }
}

impl ServerEventSender for ServerClipboard {
    fn set_sender(&mut self, sender: mpsc::UnboundedSender<ServerEvent>) {
        *self.sender.lock().unwrap() = Some(sender);
    }
}

impl CliprdrServerFactory for ServerClipboard {}

/// A default Windows host: self-signed certificate and nothing newer than
/// TLS 1.2, reached through the application's own launch path.
#[tokio::test(flavor = "current_thread")]
async fn application_session_pins_the_certificate_and_shares_clipboard_and_mouse() {
    use ironrdp_server::tokio_rustls::{TlsAcceptor, rustls};

    let _test_lock = LOCAL_RDP_TEST_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    tokio::task::LocalSet::new()
        .run_until(async {
            let _ = rustls::crypto::ring::default_provider().install_default();
            let fixture = fixture_directory();
            let (certificate, private_key, _) = create_fixture_identity(&fixture.0);
            let identity = TlsIdentityCtx::init_from_paths(&certificate, &private_key)
                .expect("load the fixture identity");
            let tls12 = rustls::ServerConfig::builder_with_protocol_versions(&[
                &rustls::version::TLS12,
            ])
            .with_no_client_auth()
            .with_single_cert(identity.certs.clone(), identity.priv_key.clone_key())
            .expect("build the TLS 1.2 fixture");
            let (display_tx, display_rx) = mpsc::channel(8);
            display_tx
                .send(DisplayUpdate::Bitmap(fixture_bitmap([0xff, 0x19, 0x4d, 0x74])))
                .await
                .expect("queue the first frame");
            // The server opens a second stream after it changed its size.
            let (_resized_tx, resized_rx) = queued_bitmap([0xff, 0x80, 0x20, 0x10]).await;
            let disconnects = Arc::new(StdMutex::new(0));
            let input_events = Arc::new(StdMutex::new(Vec::new()));
            let clipboard = ServerClipboard {
                sender: Arc::default(),
                pasted: Arc::default(),
            };
            let mut server = RdpServer::builder()
                .with_addr(([127, 0, 0, 1], 0))
                .with_hybrid(
                    TlsAcceptor::from(Arc::new(tls12)),
                    identity.pub_key.clone(),
                )
                .with_input_handler(RecordingInputHandler {
                    events: Arc::clone(&input_events),
                })
                .with_display_handler(FixtureDisplay {
                    size: DesktopSize {
                        width: WIDTH,
                        height: HEIGHT,
                    },
                    updates: VecDeque::from([display_rx, resized_rx]),
                    layouts: Arc::new(StdMutex::new(Vec::new())),
                    resized: Some(display_tx.clone()),
                })
                .with_connection_handler(Some(Box::new(CountDisconnects(Arc::clone(
                    &disconnects,
                )))))
                .with_cliprdr_factory(Some(Box::new(clipboard.clone())))
                .build();
            server.set_credentials(Some(Credentials {
                username: FIXTURE_USER.to_owned(),
                password: FIXTURE_PASSWORD.to_owned(),
                domain: Some(FIXTURE_DOMAIN.to_owned()),
            }));
            let server_events = server.event_sender().clone();
            let server_task = tokio::task::spawn_local(async move { server.run().await });
            let port = server_port(&server_events).await;

            // Unknown certificate: refused, with its fingerprint. Repeated
            // because the reason once lost a race with the task exit.
            let mut fingerprint = String::new();
            for _ in 0..8 {
                let mut helper = launch_like_application(port, None).await;
                let message = wait_for(&mut helper, frame_size).await.unwrap_err();
                fingerprint = message
                    .strip_prefix("The RDP server certificate is not trusted (SHA-256 ")
                    .and_then(|rest| rest.strip_suffix(')'))
                    .unwrap_or_else(|| panic!("unexpected message: {message}"))
                    .to_owned();
                let _ = helper.stop(Duration::from_millis(200)).await;
            }
            assert_eq!(fingerprint.len(), 64);
            // Approving another certificate does not help.
            let mut helper = launch_like_application(port, Some("00".repeat(32))).await;
            assert!(wait_for(&mut helper, frame_size).await.is_err());
            let _ = helper.stop(Duration::from_millis(200)).await;

            // The approved one connects and shows the desktop.
            let mut helper = launch_like_application(port, Some(fingerprint)).await;
            assert_eq!(
                wait_for(&mut helper, frame_size).await,
                Ok((WIDTH, HEIGHT))
            );

            // A new size keeps the same connection, so nobody signs in again.
            let disconnects_before = *disconnects.lock().unwrap();
            helper
                .send_command(&HelperCommand::Resize {
                    display: DisplaySize {
                        width: RESIZED_WIDTH,
                        height: RESIZED_HEIGHT,
                    },
                })
                .await
                .expect("send a new size");
            let resized = wait_for(&mut helper, |event| {
                assert!(
                    !matches!(
                        event,
                        HelperEvent::State {
                            state: HelperState::Reconnecting | HelperState::Starting
                        }
                    ),
                    "a new size must not reconnect"
                );
                frame_size(event).filter(|size| *size != (WIDTH, HEIGHT))
            })
            .await;
            assert_eq!(resized, Ok((RESIZED_WIDTH, RESIZED_HEIGHT)));
            assert_eq!(*disconnects.lock().unwrap(), disconnects_before);

            // Server to client.
            clipboard.send(ClipboardMessage::SendInitiateCopy(vec![
                ClipboardFormat::new(ClipboardFormatId::CF_UNICODETEXT),
            ]));
            let received = wait_for(&mut helper, |event| match event {
                HelperEvent::Clipboard { text } => Some(text.to_string()),
                _ => None,
            })
            .await;
            assert_eq!(received.as_deref(), Ok(SERVER_TEXT));

            // Client to server, and mouse movement without a pressed button.
            helper
                .send_command(&HelperCommand::Clipboard {
                    text: "client ş\nline two".to_owned().into(),
                })
                .await
                .expect("send clipboard text");
            helper
                .send_command(&HelperCommand::Pointer {
                    x: 12,
                    y: 34,
                    buttons: 0,
                })
                .await
                .expect("send mouse move");
            timeout(Duration::from_secs(5), async {
                loop {
                    let pasted = clipboard.pasted.lock().unwrap().clone();
                    let moved = input_events.lock().unwrap().contains(&InputKind::Mouse);
                    if moved && pasted == ["client ş\r\nline two"] {
                        break;
                    }
                    sleep(Duration::from_millis(25)).await;
                }
            })
            .await
            .expect("the server did not receive the clipboard text and mouse move");
            let _ = helper.stop(Duration::from_millis(200)).await;
            server_task.abort();
        })
        .await;
}
