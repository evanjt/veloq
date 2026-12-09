//! The certificate the phone presents while a client pairs at its direct
//! listener.
//!
//! A browser cannot connect to a certificate it does not know: it refuses an
//! answer with no fingerprint, and its handshake fails on any certificate but
//! the one named. So a client that pairs with no relay makes a P-256 key, signs
//! the certificate below with it, and puts the key and the signature in its
//! invitation. The phone scans them and presents that certificate to that
//! client for the life of the pairing, and the client names its fingerprint.
//!
//! The certificate is a fixed template in which only the public key and a
//! serial taken from it vary, so the invitation carries 160 bytes rather than
//! a certificate, and every side writes the same DER from them. The key is as
//! secret as the invitation's own secret and travels beside it: the proofs
//! that follow bind the phone's own certificate, which the reconnects use.

use crate::pairing::fingerprint_of;

/// The bytes an invitation's `dtls` field carries, in this order: the private
/// scalar, the public point's two coordinates, then the signature's `r` and
/// `s`, each 32 bytes big-endian.
pub const PAIRING_KEY_BYTES: usize = 160;

/// `ecdsa-with-SHA256`, the signature algorithm, as its DER.
const ECDSA_SHA256: [u8; 12] = [
    0x30, 0x0a, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02,
];

/// `ecPublicKey` on `prime256v1`, the key's algorithm, as its DER.
const P256_KEY: [u8; 21] = [
    0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48,
    0xce, 0x3d, 0x03, 0x01, 0x07,
];

/// The issuer and subject: one common name, `veloq`.
const NAME: [u8; 18] = [
    0x30, 0x10, 0x31, 0x0e, 0x30, 0x0c, 0x06, 0x03, 0x55, 0x04, 0x03, 0x0c, 0x05, b'v', b'e', b'l',
    b'o', b'q',
];

/// The validity: from 2025-01-01 to the last second `UTCTime` can write. A
/// pairing lasts two minutes and no WebRTC stack reads the dates, so they are
/// fixed rather than taken from a clock the two sides may not agree on.
const VALIDITY: [u8; 32] = *b"\x30\x1e\x17\x0d250101000000Z\x17\x0d491231235959Z";

/// The private key, the public point and the signature an invitation carries.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PairingKey {
    pub private: [u8; 32],
    /// The uncompressed point's `x` then `y`.
    pub public: [u8; 64],
    /// The signature over [`to_be_signed`]: `r` then `s`.
    pub signature: [u8; 64],
}

/// The certificate a pairing key gives, and its private key, as DER.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PairingCertificate {
    pub certificate: Vec<u8>,
    /// PKCS#8, carrying the public point, which some signers need beside the
    /// scalar.
    pub private_key: Vec<u8>,
}

impl PairingKey {
    /// Read the 160 bytes of an invitation's `dtls` field.
    pub fn from_bytes(bytes: &[u8]) -> Option<Self> {
        if bytes.len() != PAIRING_KEY_BYTES {
            return None;
        }
        let mut key = Self {
            private: [0; 32],
            public: [0; 64],
            signature: [0; 64],
        };
        key.private.copy_from_slice(&bytes[..32]);
        key.public.copy_from_slice(&bytes[32..96]);
        key.signature.copy_from_slice(&bytes[96..]);
        Some(key)
    }

    /// The 160 bytes, as [`PairingKey::from_bytes`] reads them.
    pub fn to_bytes(&self) -> Vec<u8> {
        [&self.private[..], &self.public, &self.signature].concat()
    }

    /// The certificate and private key the phone presents.
    pub fn certificate(&self) -> PairingCertificate {
        PairingCertificate {
            certificate: certificate(&self.public, &self.signature),
            private_key: pkcs8(&self.private, &self.public),
        }
    }

    /// The fingerprint a client names for the phone while it pairs.
    pub fn fingerprint(&self) -> String {
        fingerprint_of(&certificate(&self.public, &self.signature))
    }
}

/// A DER length.
fn length(size: usize, out: &mut Vec<u8>) {
    match size {
        0..=0x7f => out.push(size as u8),
        0x80..=0xff => out.extend([0x81, size as u8]),
        _ => out.extend([0x82, (size >> 8) as u8, size as u8]),
    }
}

/// A DER element: its tag, its length and its contents.
fn element(tag: u8, contents: &[u8]) -> Vec<u8> {
    let mut out = vec![tag];
    length(contents.len(), &mut out);
    out.extend_from_slice(contents);
    out
}

/// A non-negative big-endian number as a DER INTEGER: leading zeros dropped,
/// and one put back where the top bit would read as a sign.
fn unsigned(number: &[u8]) -> Vec<u8> {
    let first = number
        .iter()
        .position(|&byte| byte != 0)
        .unwrap_or(number.len() - 1);
    let digits = &number[first..];
    if digits[0] & 0x80 == 0 {
        element(0x02, digits)
    } else {
        element(0x02, &[&[0][..], digits].concat())
    }
}

/// The serial: the first 16 bytes of `x`, with the top two bits of the first
/// set to `01`, so it is positive, written in full, and differs between keys,
/// which one browser requires of every certificate it meets.
fn serial(public: &[u8; 64]) -> [u8; 16] {
    let mut serial = [0; 16];
    serial.copy_from_slice(&public[..16]);
    serial[0] = (serial[0] & 0x3f) | 0x40;
    serial
}

/// The bytes a client signs: the certificate's body for the public point
/// `public`. Every field but the key and the serial is fixed.
pub fn to_be_signed(public: &[u8; 64]) -> Vec<u8> {
    let point = element(0x03, &[&[0x00, 0x04][..], public].concat());
    let key = element(0x30, &[&P256_KEY[..], &point].concat());
    let body = [
        &[0xa0, 0x03, 0x02, 0x01, 0x02][..],
        &element(0x02, &serial(public)),
        &ECDSA_SHA256,
        &NAME,
        &VALIDITY,
        &NAME,
        &key,
    ]
    .concat();
    element(0x30, &body)
}

/// The certificate: the body, the algorithm and the signature `r` then `s`.
pub fn certificate(public: &[u8; 64], signature: &[u8; 64]) -> Vec<u8> {
    let value = element(
        0x30,
        &[unsigned(&signature[..32]), unsigned(&signature[32..])].concat(),
    );
    let bits = element(0x03, &[&[0x00][..], &value].concat());
    element(
        0x30,
        &[&to_be_signed(public)[..], &ECDSA_SHA256, &bits].concat(),
    )
}

/// The private key as PKCS#8, with the public point in its SEC1 body.
fn pkcs8(private: &[u8; 32], public: &[u8; 64]) -> Vec<u8> {
    let point = element(0x03, &[&[0x00, 0x04][..], public].concat());
    let sec1 = element(
        0x30,
        &[
            &[0x02, 0x01, 0x01][..],
            &element(0x04, private),
            &element(0xa1, &point),
        ]
        .concat(),
    );
    element(
        0x30,
        &[&[0x02, 0x01, 0x00][..], &P256_KEY, &element(0x04, &sec1)].concat(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key() -> PairingKey {
        let mut public = [0x11; 64];
        public[0] = 0xff;
        let mut signature = [0x22; 64];
        signature[0] = 0x80;
        signature[32..34].copy_from_slice(&[0, 0]);
        PairingKey {
            private: [0x5a; 32],
            public,
            signature,
        }
    }

    #[test]
    fn the_bytes_read_back_and_a_wrong_length_is_refused() {
        let key = key();
        assert_eq!(PairingKey::from_bytes(&key.to_bytes()), Some(key.clone()));
        assert_eq!(PairingKey::from_bytes(&key.to_bytes()[1..]), None);
    }

    /// Scenario: a key whose `x` starts with a set top bit, a signature whose
    /// `r` starts with one and whose `s` starts with two zero bytes.
    /// Expected behaviour: the serial stays positive in 16 bytes, `r` gains a
    /// leading zero, `s` loses its two, and every length is the DER one.
    #[test]
    fn the_der_is_minimal_and_its_lengths_hold() {
        let key = key();
        let body = to_be_signed(&key.public);
        assert_eq!(&body[..3], &[0x30, 0x81, 0xc2]);
        assert_eq!(body.len(), 197);
        assert_eq!(&body[8..12], &[0x02, 0x10, 0x7f, 0x11]);
        let certificate = key.certificate().certificate;
        let r_at = 4 + body.len() + ECDSA_SHA256.len() + 5;
        assert_eq!(&certificate[r_at..r_at + 4], &[0x02, 0x21, 0x00, 0x80]);
        let s_at = r_at + 2 + 33;
        assert_eq!(&certificate[s_at..s_at + 3], &[0x02, 0x1e, 0x22]);
        assert_eq!(&certificate[..2], &[0x30, 0x82]);
        assert_eq!(
            certificate.len() - 4,
            usize::from(certificate[2]) << 8 | usize::from(certificate[3])
        );
        let private = key.certificate().private_key;
        assert_eq!(&private[..3], &[0x30, 0x81, 0x87]);
        assert_eq!(private.len(), 138);
    }
}
