//! Embeds the connect page's build in the binary: every file under the folder named by
//! `VELOQ_CONNECT_PAGE`, else `connect-page` in the crate, else `connect-page` at the repository
//! root, which `scripts/package-connect-page.mjs --dir connect-page` writes. A release build
//! without it fails.

use std::env;
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};

#[path = "src/embed_check.rs"]
mod embed_check;

fn collect(root: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) {
    let mut entries: Vec<_> = fs::read_dir(dir)
        .unwrap_or_else(|e| panic!("cannot read {}: {e}", dir.display()))
        .map(|entry| entry.expect("entry").path())
        .collect();
    entries.sort();
    for path in entries {
        if path.is_dir() {
            collect(root, &path, out);
        } else {
            let name = path
                .strip_prefix(root)
                .expect("under root")
                .to_string_lossy()
                .replace('\\', "/");
            out.push((name, path));
        }
    }
}

fn main() {
    println!("cargo:rerun-if-env-changed=VELOQ_CONNECT_PAGE");
    println!("cargo:rerun-if-env-changed=PROFILE");
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=src/embed_check.rs");
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("manifest dir"));
    // The published crate holds the page beside its manifest.
    let packed = manifest.join("connect-page");
    let dir = env::var_os("VELOQ_CONNECT_PAGE").map_or_else(
        || {
            if packed.is_dir() {
                packed
            } else {
                manifest.join("../../../../connect-page")
            }
        },
        PathBuf::from,
    );
    if let Some(watched) = embed_check::watched_page(&dir) {
        println!("cargo:rerun-if-changed={}", watched.display());
    }
    let found = dir.join("index.html").is_file();
    let release = env::var("PROFILE").is_ok_and(|profile| profile == "release");
    let embed = embed_check::decide(found, release).unwrap_or_else(|why| panic!("{why}"));
    let mut files = Vec::new();
    if embed == embed_check::Embed::Page {
        collect(&dir, &dir, &mut files);
    }
    let mut source = String::from("pub static FILES: &[(&str, &[u8])] = &[\n");
    for (name, path) in &files {
        let path = path.canonicalize().expect("canonical path");
        writeln!(
            source,
            "    ({name:?}, include_bytes!({:?})),",
            path.to_string_lossy()
        )
        .expect("write");
    }
    source.push_str("];\n");
    let out = PathBuf::from(env::var("OUT_DIR").expect("out dir")).join("connect_page.rs");
    fs::write(out, source).expect("write embedded list");
}
