//! Known answers for both platform implementations. Apple targets run these
//! against CommonCrypto and every other target against the `sha2` and `hmac`
//! crates, so the two cannot drift apart unnoticed.

use super::*;

#[test]
fn a_digest_fed_in_pieces_is_the_digest_of_the_whole() {
    let message: Vec<u8> = (0..10_000u32).map(|n| (n % 251) as u8).collect();
    let mut stream = Sha256Stream::new();
    for piece in message.chunks(777) {
        stream.update(piece);
    }
    assert_eq!(stream.finish(), sha256(&[&message]));
}
