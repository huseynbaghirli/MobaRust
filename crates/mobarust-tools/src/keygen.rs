use getrandom::SysRng;
use rand_core::UnwrapErr;
use russh::keys::HashAlg;
use russh::keys::ssh_key::{Algorithm, EcdsaCurve, LineEnding, PrivateKey};
use serde::{Deserialize, Serialize};

use crate::ToolError;

const MIN_PASSPHRASE_CHARS: usize = 5;

/// RSA is intentionally absent: MobaRust builds without RSA signing support.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum KeyKind {
    Ed25519,
    EcdsaP256,
    EcdsaP384,
    EcdsaP521,
}

impl KeyKind {
    fn algorithm(self) -> Algorithm {
        match self {
            Self::Ed25519 => Algorithm::Ed25519,
            Self::EcdsaP256 => Algorithm::Ecdsa {
                curve: EcdsaCurve::NistP256,
            },
            Self::EcdsaP384 => Algorithm::Ecdsa {
                curve: EcdsaCurve::NistP384,
            },
            Self::EcdsaP521 => Algorithm::Ecdsa {
                curve: EcdsaCurve::NistP521,
            },
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedKey {
    pub algorithm: String,
    pub private_key: String,
    pub public_key: String,
    pub fingerprint: String,
    pub encrypted: bool,
}

/// Generates an OpenSSH key pair. A non-empty `passphrase` encrypts the
/// private key; the caller owns clearing it from memory and the UI.
pub fn generate_key(
    kind: KeyKind,
    comment: &str,
    passphrase: Option<&str>,
) -> Result<GeneratedKey, ToolError> {
    let passphrase = passphrase.filter(|value| !value.is_empty());
    if passphrase.is_some_and(|value| value.chars().count() < MIN_PASSPHRASE_CHARS) {
        return Err(ToolError::WeakPassphrase);
    }
    let mut rng = UnwrapErr(SysRng);
    let mut key =
        PrivateKey::random(&mut rng, kind.algorithm()).map_err(|_| ToolError::KeyGeneration)?;
    key.set_comment(comment.trim());
    let public_key = key
        .public_key()
        .to_openssh()
        .map_err(|_| ToolError::KeyGeneration)?;
    let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
    let algorithm = key.algorithm().to_string();
    let stored = match passphrase {
        Some(value) => key
            .encrypt(&mut SysRng, value)
            .map_err(|_| ToolError::KeyGeneration)?,
        None => key,
    };
    let private_key = stored
        .to_openssh(LineEnding::LF)
        .map_err(|_| ToolError::KeyGeneration)?
        .to_string();
    Ok(GeneratedKey {
        algorithm,
        private_key,
        public_key,
        fingerprint,
        encrypted: passphrase.is_some(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ed25519_round_trips_through_openssh_text() {
        let key = generate_key(KeyKind::Ed25519, "me@host", None).expect("generate");
        assert!(
            key.private_key
                .starts_with("-----BEGIN OPENSSH PRIVATE KEY-----")
        );
        assert!(key.public_key.starts_with("ssh-ed25519 "));
        assert!(key.public_key.ends_with("me@host"));
        assert!(key.fingerprint.starts_with("SHA256:"));
        let parsed = PrivateKey::from_openssh(&key.private_key).expect("parse");
        assert!(!parsed.is_encrypted());
    }

    #[test]
    fn passphrase_encrypts_and_short_ones_are_refused() {
        let key = generate_key(KeyKind::EcdsaP256, "", Some("correct horse")).expect("generate");
        assert!(key.encrypted);
        assert!(
            PrivateKey::from_openssh(&key.private_key)
                .expect("parse")
                .is_encrypted()
        );
        assert!(matches!(
            generate_key(KeyKind::Ed25519, "", Some("abc")),
            Err(ToolError::WeakPassphrase)
        ));
    }

    #[test]
    fn every_supported_curve_generates() {
        for kind in [KeyKind::EcdsaP256, KeyKind::EcdsaP384, KeyKind::EcdsaP521] {
            let key = generate_key(kind, "t", None).expect("generate");
            assert!(key.public_key.starts_with("ecdsa-sha2-nistp"));
        }
    }
}
