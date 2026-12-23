use std::io;
#[cfg(feature = "fixture-ca")]
use std::io::BufReader;
#[cfg(feature = "fixture-ca")]
use std::path::Path;

use std::sync::Arc;

use sha2::{Digest as _, Sha256};
use tokio::io::{AsyncRead, AsyncWrite, AsyncWriteExt as _};
use tokio_rustls::rustls;
use tokio_rustls::rustls::client::danger::{
    HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier,
};
use tokio_rustls::rustls::pki_types::{CertificateDer, ServerName, UnixTime};

pub type TlsStream<S> = tokio_rustls::client::TlsStream<S>;

fn server_name_from_target(value: &str) -> io::Result<ServerName<'static>> {
    ServerName::try_from(value.to_owned())
        .map_err(|error| io::Error::other(format!("invalid RDP server name: {error}")))
}

pub fn validate_server_name(value: &str) -> io::Result<()> {
    server_name_from_target(value).map(|_| ())
}

#[cfg(feature = "fixture-ca")]
fn fixture_root_store() -> io::Result<Option<rustls::RootCertStore>> {
    let Some(path) = std::env::var_os("MOBARUST_RDP_FIXTURE_CA") else {
        return Ok(None);
    };
    let path = Path::new(&path);
    let metadata = std::fs::symlink_metadata(path)
        .map_err(|error| io::Error::other(format!("inspect test-only RDP fixture CA: {error}")))?;
    if !metadata.file_type().is_file() {
        return Err(io::Error::other(
            "test-only RDP fixture CA must be a regular file",
        ));
    }
    let temporary_root = std::env::temp_dir()
        .canonicalize()
        .map_err(|error| io::Error::other(format!("resolve test temporary directory: {error}")))?;
    let path = path
        .canonicalize()
        .map_err(|error| io::Error::other(format!("resolve test-only RDP fixture CA: {error}")))?;
    if !path.starts_with(&temporary_root) {
        return Err(io::Error::other(
            "test-only RDP fixture CA must be inside the temporary directory",
        ));
    }
    let file = std::fs::File::open(&path)
        .map_err(|error| io::Error::other(format!("open test-only RDP fixture CA: {error}")))?;
    let mut reader = BufReader::new(file);
    let mut roots = rustls::RootCertStore::empty();
    let mut count = 0usize;
    for certificate in rustls_pemfile::certs(&mut reader) {
        let certificate = certificate
            .map_err(|error| io::Error::other(format!("read test-only RDP fixture CA: {error}")))?;
        roots
            .add(certificate)
            .map_err(|error| io::Error::other(format!("add test-only RDP fixture CA: {error}")))?;
        count += 1;
    }
    if count == 0 {
        return Err(io::Error::other(
            "test-only RDP fixture CA contains no certificates",
        ));
    }
    Ok(Some(roots))
}

#[cfg(feature = "fixture-ca")]
fn client_config() -> io::Result<rustls::ClientConfig> {
    if let Some(roots) = fixture_root_store()? {
        // This branch is compiled only for the explicit local RDP fixture
        // feature. It is never enabled by the packaged helper and is only
        // selected when the test supplies a CA file in its private temp dir.
        return Ok(rustls::ClientConfig::builder()
            .with_root_certificates(roots)
            .with_no_client_auth());
    }
    platform_client_config()
}

#[cfg(not(feature = "fixture-ca"))]
fn client_config() -> io::Result<rustls::ClientConfig> {
    platform_client_config()
}

pub(crate) fn classify_tls(
    cause: &(dyn std::error::Error + 'static),
) -> Option<super::TransportFailure> {
    match cause.downcast_ref::<rustls::Error>()? {
        rustls::Error::InvalidCertificate(_) => Some(super::TransportFailure::UntrustedCertificate),
        _ => Some(super::TransportFailure::Tls),
    }
}

/// The platform check, plus the one certificate the user approved.
#[derive(Debug)]
struct PinnedOrPlatformVerifier {
    platform: rustls_platform_verifier::Verifier,
}

impl ServerCertVerifier for PinnedOrPlatformVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        ocsp_response: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        let fingerprint: [u8; 32] = Sha256::digest(end_entity).into();
        let trusted = super::TRUSTED_CERTIFICATE
            .lock()
            .is_ok_and(|trusted| *trusted == Some(fingerprint));
        if trusted {
            return Ok(ServerCertVerified::assertion());
        }
        self.platform
            .verify_server_cert(end_entity, intermediates, server_name, ocsp_response, now)
            .inspect_err(|_| {
                if let Ok(mut rejected) = super::REJECTED_CERTIFICATE.lock() {
                    *rejected = Some(fingerprint);
                }
            })
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &rustls::DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        self.platform.verify_tls12_signature(message, cert, dss)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &rustls::DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        self.platform.verify_tls13_signature(message, cert, dss)
    }

    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        self.platform.supported_verify_schemes()
    }
}

fn platform_client_config() -> io::Result<rustls::ClientConfig> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let platform = rustls_platform_verifier::Verifier::new(Arc::clone(&provider))
        .map_err(|error| io::Error::other(format!("platform certificate verifier: {error}")))?;
    Ok(rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|error| io::Error::other(format!("TLS protocol versions: {error}")))?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(PinnedOrPlatformVerifier { platform }))
        .with_no_client_auth())
}

#[cfg(feature = "fixture-ca")]
pub fn install_fixture_crypto_provider() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

pub async fn upgrade<S>(
    stream: S,
    server_name: &str,
) -> io::Result<(TlsStream<S>, x509_cert::Certificate)>
where
    S: Unpin + AsyncRead + AsyncWrite,
{
    let mut config = client_config()?;
    config.resumption = rustls::client::Resumption::disabled();

    let server_name = server_name_from_target(server_name)?;
    let mut tls_stream = tokio_rustls::TlsConnector::from(std::sync::Arc::new(config))
        .connect(server_name, stream)
        .await?;
    tls_stream.flush().await?;

    let certificate = {
        use x509_cert::der::Decode as _;

        let der = tls_stream
            .get_ref()
            .1
            .peer_certificates()
            .and_then(|certificates| certificates.first())
            .ok_or_else(|| io::Error::other("peer certificate is missing"))?;
        x509_cert::Certificate::from_der(der).map_err(io::Error::other)?
    };

    Ok((tls_stream, certificate))
}

pub fn negotiated<S>(stream: &TlsStream<S>) -> super::NegotiatedTls {
    let (_, connection) = stream.get_ref();
    super::NegotiatedTls {
        version: connection
            .protocol_version()
            .map(|version| format!("{version:?}")),
        cipher_suite: connection
            .negotiated_cipher_suite()
            .map(|suite| format!("{:?}", suite.suite())),
    }
}
