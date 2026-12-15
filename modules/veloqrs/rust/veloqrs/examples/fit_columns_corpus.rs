//! The fit-columns round trip over a directory of FIT files supplied at run time.
//!
//! Every `.fit` file under the directories given is tokenised, encoded into the
//! container and decoded again. A file counts as exact only when the tokens
//! written back and the decoded container both equal the bytes read. Files are
//! grouped by the manufacturer number their `file_id` message carries, and
//! counted once per distinct content.
//!
//! It prints counts, tail sizes and size ratios only, never a file name unless
//! `VELOQ_NAME_FAILURES=1`, and asserts nothing.
//!
//! Usage:
//!   cargo run --release -p veloqrs --features measure --example fit_columns_corpus -- DIR...

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use flate2::Compression;
use flate2::write::DeflateEncoder;
use sha2::{Digest, Sha256};
use veloq_import::fit_raw::{Definition, Message, RawFit};
use veloqrs::persistence::fit_columns;

#[derive(Default)]
struct Group {
    files: usize,
    exact: usize,
    token_mismatch: usize,
    decode_error: usize,
    decode_mismatch: usize,
    no_segment: usize,
    tails: Vec<usize>,
    chained: usize,
    compressed_timestamps: usize,
    developer_fields: usize,
    big_endian: usize,
    raw: usize,
    deflate: usize,
    columns: usize,
    columns_smaller: usize,
    large_raw: usize,
    large_columns: usize,
    large_deflate: usize,
}

const LARGE: usize = 400 * 1024;

fn collect(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect(&path, out);
        } else if path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("fit"))
        {
            out.push(path);
        }
    }
}

fn deflate9(bytes: &[u8]) -> usize {
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::best());
    encoder.write_all(bytes).expect("write to a vector");
    encoder.finish().expect("finish a vector").len()
}

struct Shape {
    manufacturer: Option<u16>,
    compressed_timestamps: bool,
    developer_fields: bool,
    big_endian: bool,
}

fn shape(tokens: &RawFit<'_>) -> Shape {
    let mut shape = Shape {
        manufacturer: None,
        compressed_timestamps: false,
        developer_fields: false,
        big_endian: false,
    };
    for segment in &tokens.segments {
        let mut slots: [Option<&Definition<'_>>; 16] = [None; 16];
        for message in &segment.messages {
            match message {
                Message::Definition(d) => {
                    shape.big_endian |= d.big_endian;
                    shape.developer_fields |= !d.developer_fields.is_empty();
                    slots[usize::from(d.local & 0x0f)] = Some(d);
                }
                Message::Data(m) => {
                    shape.compressed_timestamps |= m.time_offset.is_some();
                    let Some(d) = slots[usize::from(m.local & 0x0f)] else {
                        continue;
                    };
                    if d.global != 0 || shape.manufacturer.is_some() {
                        continue;
                    }
                    let mut rest = m.body;
                    for def in &d.fields {
                        let Some((bytes, tail)) = rest.split_at_checked(usize::from(def.size))
                        else {
                            break;
                        };
                        rest = tail;
                        if def.number == 1 && bytes.len() == 2 {
                            let pair = [bytes[0], bytes[1]];
                            shape.manufacturer = Some(if d.big_endian {
                                u16::from_be_bytes(pair)
                            } else {
                                u16::from_le_bytes(pair)
                            });
                        }
                    }
                }
            }
        }
    }
    shape
}

fn ratio(part: usize, whole: usize) -> String {
    if whole == 0 {
        "-".to_owned()
    } else {
        #[allow(clippy::cast_precision_loss)]
        let r = part as f64 / whole as f64;
        format!("{r:.3}")
    }
}

fn print(label: &str, g: &Group) {
    let mut tails = g.tails.clone();
    tails.sort_unstable();
    let tail_sum: usize = tails.iter().sum();
    println!(
        "{label:>12} files {:>4} exact {:>4} token-mismatch {} decode-error {} decode-mismatch {} | no-segment {} tails {} (max {} sum {}) | chained {} compressed-ts {} dev-fields {} big-endian {} | raw {} deflate {} columns {} columns<deflate {} | over-400KB deflate {} columns {}",
        g.files,
        g.exact,
        g.token_mismatch,
        g.decode_error,
        g.decode_mismatch,
        g.no_segment,
        tails.len(),
        tails.last().copied().unwrap_or(0),
        tail_sum,
        g.chained,
        g.compressed_timestamps,
        g.developer_fields,
        g.big_endian,
        g.raw,
        ratio(g.deflate, g.raw),
        ratio(g.columns, g.raw),
        g.columns_smaller,
        ratio(g.large_deflate, g.large_raw),
        ratio(g.large_columns, g.large_raw),
    );
}

fn main() {
    let mut paths = Vec::new();
    for dir in std::env::args().skip(1) {
        collect(Path::new(&dir), &mut paths);
    }
    paths.sort();
    let name_failures = std::env::var_os("VELOQ_NAME_FAILURES").is_some();

    let mut seen = HashSet::new();
    let mut duplicates = 0usize;
    let mut groups: BTreeMap<Option<u16>, Group> = BTreeMap::new();
    let mut all = Group::default();

    for path in &paths {
        let Ok(bytes) = fs::read(path) else {
            continue;
        };
        if !seen.insert(Sha256::digest(&bytes).to_vec()) {
            duplicates += 1;
            continue;
        }
        let tokens = RawFit::tokenise(&bytes);
        let shape = shape(&tokens);
        let token_ok = tokens.to_bytes() == bytes;
        let container = fit_columns::encode(&tokens);
        let decoded = fit_columns::decode(&container);
        let deflate = deflate9(&bytes);

        for g in [groups.entry(shape.manufacturer).or_default(), &mut all] {
            g.files += 1;
            match &decoded {
                _ if !token_ok => g.token_mismatch += 1,
                Err(_) => g.decode_error += 1,
                Ok(d) if *d != bytes => g.decode_mismatch += 1,
                Ok(_) => g.exact += 1,
            }
            if tokens.segments.is_empty() {
                g.no_segment += 1;
            }
            if !tokens.tail.is_empty() {
                g.tails.push(tokens.tail.len());
            }
            g.chained += usize::from(tokens.segments.len() > 1);
            g.compressed_timestamps += usize::from(shape.compressed_timestamps);
            g.developer_fields += usize::from(shape.developer_fields);
            g.big_endian += usize::from(shape.big_endian);
            g.raw += bytes.len();
            g.deflate += deflate;
            g.columns += container.len();
            g.columns_smaller += usize::from(container.len() < deflate);
            if bytes.len() > LARGE {
                g.large_raw += bytes.len();
                g.large_deflate += deflate;
                g.large_columns += container.len();
            }
        }
        let failed = !token_ok || decoded.as_ref().map_or(true, |d| *d != bytes);
        if name_failures && (failed || !tokens.tail.is_empty()) {
            println!(
                "{} {} bytes, tail {}, segments {}: {}",
                if failed { "FAILED" } else { "tail" },
                bytes.len(),
                tokens.tail.len(),
                tokens.segments.len(),
                path.display()
            );
        }
    }

    println!(
        "{} files read, {duplicates} duplicate contents skipped",
        paths.len()
    );
    for (manufacturer, g) in &groups {
        let label = manufacturer.map_or_else(|| "no file_id".to_owned(), |m| format!("mfr {m}"));
        print(&label, g);
    }
    print("all", &all);
}
