//! Known answers for both platform implementations: Apple targets run these
//! against CommonCrypto and every other target against the `aes-gcm` crate.

use super::*;

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn unhex(text: &str) -> Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&text[at..at + 2], 16).unwrap())
        .collect()
}

// The two published cases below are GCM test cases 13 and 14: AES-256 with an
// all-zero key and nonce and no associated data.
#[test]
fn all_zero_key_and_empty_message_gives_the_published_tag() {
    let sealed = encrypt(&[0; KEY_LEN], &[0; NONCE_LEN], &[], &[]).unwrap();
    assert_eq!(hex(&sealed), "530f8afbc74536b9a963b4f1c4cb738b");
}

#[test]
fn all_zero_key_and_one_zero_block_gives_the_published_answer() {
    let sealed = encrypt(&[0; KEY_LEN], &[0; NONCE_LEN], &[], &[0; 16]).unwrap();
    assert_eq!(
        hex(&sealed),
        "cea7403d4d606b6e074ec5d3baf39d18d0d1c8a799996bf0265b98b5d48ab919"
    );
}

// GCM test case 16: AES-256 with a 20-byte associated data field, the only
// published case here that authenticates any.
#[test]
fn aes_256_with_associated_data_gives_the_published_answer() {
    let key: [u8; KEY_LEN] =
        unhex("feffe9928665731c6d6a8f9467308308feffe9928665731c6d6a8f9467308308")
            .try_into()
            .unwrap();
    let nonce: [u8; NONCE_LEN] = unhex("cafebabefacedbaddecaf888").try_into().unwrap();
    let aad = unhex("feedfacedeadbeeffeedfacedeadbeefabaddad2");
    let message = unhex(
        "d9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a721c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b39",
    );
    let sealed = encrypt(&key, &nonce, &aad, &message).unwrap();
    assert_eq!(
        hex(&sealed),
        "522dc1f099567d07f47f37a32a84427d643a8cdcbfe5c0c97598a2bd2555d1aa8cb08e48590dbb3da7b08b1056828838c5f61e6393ba7a0abcc9f662\
         76fc6ece0f4e1768cddf8853bb2d551b"
    );
    assert_eq!(decrypt(&key, &nonce, &aad, &sealed).unwrap(), message);
}

#[test]
fn round_trips_with_associated_data() {
    let key = [7u8; KEY_LEN];
    let nonce = [9u8; NONCE_LEN];
    let sealed = encrypt(&key, &nonce, b"header", b"payload").unwrap();
    assert_eq!(sealed.len(), 7 + TAG_LEN);
    assert_eq!(
        decrypt(&key, &nonce, b"header", &sealed).unwrap(),
        b"payload"
    );
}

#[test]
fn a_changed_byte_in_any_input_is_refused() {
    let key = [7u8; KEY_LEN];
    let nonce = [9u8; NONCE_LEN];
    let sealed = encrypt(&key, &nonce, b"header", b"payload").unwrap();
    assert_eq!(decrypt(&key, &nonce, b"headeR", &sealed), Err(Failed));
    assert_eq!(
        decrypt(&[8u8; KEY_LEN], &nonce, b"header", &sealed),
        Err(Failed)
    );
    assert_eq!(
        decrypt(&key, &[1u8; NONCE_LEN], b"header", &sealed),
        Err(Failed)
    );
    for at in [0, 6, 7, sealed.len() - 1] {
        let mut bad = sealed.clone();
        bad[at] ^= 1;
        assert_eq!(decrypt(&key, &nonce, b"header", &bad), Err(Failed));
    }
}

#[test]
fn input_shorter_than_a_tag_is_refused() {
    assert_eq!(
        decrypt(&[0; KEY_LEN], &[0; NONCE_LEN], &[], &[0; TAG_LEN - 1]),
        Err(Failed)
    );
}
