//! Exports that keep each measured part reachable from the module's surface,
//! so the linker cannot drop it and the size is the size a page would carry.

use std::slice;

unsafe fn bytes<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if ptr.is_null() { &[] } else { unsafe { slice::from_raw_parts(ptr, len) } }
}

fn leak(bytes: Vec<u8>) -> *const u8 {
    let boxed = bytes.into_boxed_slice();
    Box::leak(boxed).as_ptr()
}

#[cfg(feature = "core")]
mod core_exports {
    use super::*;
    use veloq_link::frames::{Body, Reassembler, frames, raw_frames};
    use veloq_link::pairing::{self, Role};
    use veloq_link::request;

    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn pair(secret: *const u8, len: usize, id: *const u8, id_len: usize) -> *const u8 {
        let secret = unsafe { bytes(secret, len) };
        let name = String::from_utf8_lossy(unsafe { bytes(id, id_len) }).into_owned();
        let mut out = Vec::new();
        if let Ok(fixed) = <[u8; pairing::SECRET_BYTES]>::try_from(secret) {
            out.extend(pairing::proof(&fixed, Role::Browser, &name, &name));
        }
        out.extend(pairing::room_for(secret, &name, &name).into_bytes());
        out.extend(pairing::wake_id(secret, &name, &name).into_bytes());
        out.extend(pairing::wake_key(secret, &name, &name));
        let direct = pairing::direct_credentials(secret, &name, &name, 0);
        out.extend(format!("{direct:?}").into_bytes());
        out.extend(pairing::fingerprint_of(secret).into_bytes());
        if let Some(code) = pairing::normalised_code(&name) {
            out.extend(pairing::code_room(&code).into_bytes());
            out.extend(pairing::code_secret(&code));
        }
        leak(out)
    }

    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn frame(text: *const u8, len: usize) -> usize {
        let input = unsafe { bytes(text, len) };
        let text = String::from_utf8_lossy(input);
        let mut reassembler = Reassembler::default();
        let mut seen = 0;
        for message in frames(&text).into_iter().chain(raw_frames(7, input)) {
            match reassembler.push(&message) {
                Ok(Some((_, Body::Text(reply)))) => {
                    if request::parse_reply(&reply).is_some() {
                        seen += 1;
                    }
                }
                Ok(Some(_)) => seen += 2,
                _ => {}
            }
        }
        let asked = request::ask(1, &text, &serde_json::Value::Null, 1);
        seen + asked.len() + veloq_link::digest::result_digest(&text).len()
    }
}

#[cfg(feature = "client")]
mod client_exports {
    use std::time::Duration;
    use veloq_link::client::{Connection, Identity, invite};

    #[unsafe(no_mangle)]
    pub extern "C" fn connect(now: i64) -> usize {
        let Ok(identity) = Identity::generate() else { return 0 };
        let Ok(invitation) = invite(&identity, now, &["read"]) else { return 1 };
        let _ = &invitation;
        let Ok((mut connection, offer)) =
            Connection::offer(&identity, &veloq_link::client::offered_addresses(), None)
        else {
            return 2;
        };
        let _ = connection.open(Duration::from_secs(1));
        offer.len()
    }
}

#[cfg(feature = "import")]
mod import_exports {
    use super::*;
    use std::io::{Cursor, Read};

    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn scan(file: *const u8, len: usize) -> usize {
        let input = unsafe { bytes(file, len) };
        let mut count = 0;
        if let Ok(records) = fitparser::from_bytes(input) {
            count += records.iter().map(|r| r.fields().len()).sum::<usize>();
        }
        let mut reader = quick_xml::Reader::from_reader(input);
        let mut buffer = Vec::new();
        while let Ok(event) = reader.read_event_into(&mut buffer) {
            if matches!(event, quick_xml::events::Event::Eof) {
                break;
            }
            count += 1;
            buffer.clear();
        }
        if let Ok(mut archive) = zip::ZipArchive::new(Cursor::new(input)) {
            for index in 0..archive.len() {
                if let Ok(mut entry) = archive.by_index(index) {
                    let mut body = Vec::new();
                    count += entry.read_to_end(&mut body).unwrap_or(0);
                }
            }
        }
        let mut stream = veloq_link::digest::Sha256Stream::new();
        stream.update(input);
        count + usize::from(stream.finish()[0])
    }
}
