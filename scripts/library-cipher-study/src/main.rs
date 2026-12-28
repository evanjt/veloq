//! Compares a plain SQLite library with an encrypted one at the SQLite level:
//! open, reads, a sync-sized write, a backup, the conversion and what a reader
//! without the key sees. Build once with `--features plain` and once for each
//! crypto provider (`openssl`, `awslc`, `rustcrypto`); `run.sh` drives them all,
//! checks that each provider opens the others' files, and prints one table.
//!
//! The library is synthetic: its row counts and blob sizes follow an activity
//! library, its bytes do not. Timings are medians over fresh connections with a
//! warm OS page cache, so they measure the cipher and not the disk.

use rusqlite::{params, Connection, OpenFlags};
use std::path::{Path, PathBuf};
use std::time::Instant;

const TRACK_BYTES: usize = 24_000;
const STREAM_BYTES: usize = 12_000;
const NAME_MARK: &str = "Kestrel Ridge Lap";

/// A raw 32-byte key, so no passphrase derivation runs on open.
const KEY: &str = "x'2f1c9a6e0b7d4c53a8e1f02b6d9c4e7a1b3d5f7092a4c6e8f1a3b5c7d9e0f2a4'";
const WRONG_KEY: &str = "x'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'";
/// With a plain header the salt cannot live in the file's first 16 bytes.
const SALT: &str = "x'0102030405060708090a0b0c0d0e0f10'";

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn blob(&mut self, len: usize) -> Vec<u8> {
        let mut out = Vec::with_capacity(len + 8);
        while out.len() < len {
            out.extend_from_slice(&self.next().to_le_bytes());
        }
        out.truncate(len);
        out
    }
}

fn keyed() -> bool {
    cfg!(feature = "keyed") && std::env::var("STUDY_PLAIN_FILE").is_err()
}

fn label() -> &'static str {
    if cfg!(feature = "openssl") {
        "openssl"
    } else if cfg!(feature = "awslc") {
        "awslc"
    } else if cfg!(feature = "rustcrypto") {
        "rustcrypto"
    } else {
        "plain"
    }
}

fn apply_key(conn: &Connection, key: &str) -> rusqlite::Result<()> {
    conn.execute_batch(&format!(
        "PRAGMA key = \"{key}\";
         PRAGMA cipher_plaintext_header_size = 32;
         PRAGMA cipher_salt = \"{SALT}\";"
    ))
}

fn open(path: &Path) -> Connection {
    let conn = Connection::open(path).expect("open");
    if keyed() {
        apply_key(&conn, KEY).expect("key");
    }
    conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;")
        .expect("pragmas");
    conn
}

fn schema(conn: &Connection) {
    conn.execute_batch(
        "PRAGMA user_version = 79;
         CREATE TABLE IF NOT EXISTS activities (
             id TEXT PRIMARY KEY, name TEXT NOT NULL, sport TEXT NOT NULL,
             start_date INTEGER NOT NULL, distance REAL, moving_time INTEGER,
             min_lat REAL, max_lat REAL, min_lng REAL, max_lng REAL);
         CREATE INDEX IF NOT EXISTS idx_act_date ON activities(start_date);
         CREATE TABLE IF NOT EXISTS tracks (
             activity_id TEXT PRIMARY KEY, data BLOB NOT NULL, points INTEGER);
         CREATE TABLE IF NOT EXISTS streams (
             activity_id TEXT PRIMARY KEY, data BLOB NOT NULL);
         CREATE TABLE IF NOT EXISTS tiles (
             z INTEGER, x INTEGER, y INTEGER, data BLOB, PRIMARY KEY (z, x, y));",
    )
    .expect("schema");
}

fn insert_page(conn: &mut Connection, rng: &mut Rng, from: usize, count: usize) {
    let tx = conn.transaction().expect("tx");
    for i in from..from + count {
        let id = format!("act-{i}");
        let name = if i == 0 {
            NAME_MARK.to_string()
        } else {
            format!("Ride {i}")
        };
        tx.execute(
            "INSERT INTO activities VALUES (?1, ?2, 'Ride', ?3, 20000.0, 3000, 46.0, 46.1, 7.0, 7.1)",
            params![id, name, 1_600_000_000_i64 + i as i64 * 21_600],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO tracks VALUES (?1, ?2, 3000)",
            params![id, rng.blob(TRACK_BYTES)],
        )
        .unwrap();
        tx.execute(
            "INSERT INTO streams VALUES (?1, ?2)",
            params![id, rng.blob(STREAM_BYTES)],
        )
        .unwrap();
    }
    tx.commit().expect("commit");
}

fn generate(path: &Path, n: usize) {
    for ext in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{ext}", path.display()));
    }
    let mut conn = open(path);
    schema(&conn);
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    let mut at = 0;
    while at < n {
        let step = 200.min(n - at);
        insert_page(&mut conn, &mut rng, at, step);
        at += step;
    }
    {
        let tx = conn.transaction().unwrap();
        for i in 0..2_000_i64 {
            tx.execute(
                "INSERT INTO tiles VALUES (12, ?1, ?2, ?3)",
                params![i % 50, i / 50, rng.blob(3_000)],
            )
            .unwrap();
        }
        tx.commit().unwrap();
    }
    conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
        .unwrap();
}

fn median_ms(mut samples: Vec<f64>) -> f64 {
    samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
    samples[samples.len() / 2]
}

fn timed<F: FnMut()>(runs: usize, mut f: F) -> f64 {
    median_ms(
        (0..runs)
            .map(|_| {
                let t = Instant::now();
                f();
                t.elapsed().as_secs_f64() * 1e3
            })
            .collect(),
    )
}

fn file_len(path: &Path) -> u64 {
    std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

fn bench(path: &Path, n: usize) {
    let label = label();
    let size = file_len(path);

    let open_ms = timed(201, || {
        let conn = open(path);
        let v: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        let c: i64 = conn
            .query_row("SELECT count(*) FROM activities", [], |r| r.get(0))
            .unwrap();
        assert!(v == 79 && c as usize >= n);
    });

    let feed_ms = timed(101, || {
        let conn = open(path);
        let mut stmt = conn
            .prepare(
                "SELECT id, name, start_date, distance FROM activities
                 ORDER BY start_date DESC LIMIT 50",
            )
            .unwrap();
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(1))
            .unwrap()
            .count();
        assert_eq!(rows, 50);
    });

    let detail_ms = timed(101, || {
        let conn = open(path);
        let len: i64 = conn
            .query_row(
                "SELECT length(t.data) + length(s.data) FROM tracks t
                 JOIN streams s USING (activity_id) WHERE activity_id = ?1",
                params![format!("act-{}", n / 2)],
                |r| r.get(0),
            )
            .unwrap();
        assert!(len > 0);
    });

    // What a detection run or a heatmap build reads: every track blob once.
    let scan_ms = timed(7, || {
        let conn = open(path);
        let mut stmt = conn.prepare("SELECT data FROM tracks").unwrap();
        let mut rows = stmt.query([]).unwrap();
        let mut total = 0usize;
        while let Some(row) = rows.next().unwrap() {
            total += row.get_ref(0).unwrap().as_blob().unwrap().len();
        }
        assert!(total >= n * TRACK_BYTES);
    });

    let tiles_ms = timed(21, || {
        let conn = open(path);
        let mut stmt = conn
            .prepare("SELECT data FROM tiles WHERE z = 12 AND x BETWEEN 10 AND 13")
            .unwrap();
        let mut rows = stmt.query([]).unwrap();
        let mut total = 0usize;
        while let Some(row) = rows.next().unwrap() {
            total += row.get_ref(0).unwrap().as_blob().unwrap().len();
        }
        assert!(total > 0);
    });

    // A sync page: 100 activities with their blobs in one transaction, then the
    // rows are removed again so every run starts from the same file.
    let mut rng = Rng(0xD1B5_4A32_D192_ED03);
    let mut conn = open(path);
    let sync_ms = median_ms(
        (0..9)
            .map(|_| {
                let t = Instant::now();
                insert_page(&mut conn, &mut rng, 1_000_000, 100);
                conn.execute_batch("PRAGMA wal_checkpoint(PASSIVE);")
                    .unwrap();
                let ms = t.elapsed().as_secs_f64() * 1e3;
                conn.execute_batch(
                    "DELETE FROM streams WHERE activity_id GLOB 'act-1000[0-9][0-9][0-9]';
                     DELETE FROM tracks WHERE activity_id GLOB 'act-1000[0-9][0-9][0-9]';
                     DELETE FROM activities WHERE id GLOB 'act-1000[0-9][0-9][0-9]';
                     PRAGMA wal_checkpoint(TRUNCATE);",
                )
                .unwrap();
                ms
            })
            .collect(),
    );
    drop(conn);

    let backup_ms = timed(5, || {
        backup_once(path);
    });
    let _ = std::fs::remove_file(path.with_extension("copy"));

    println!(
        "ROW {label} n={n} size_mb={:.1} open_ms={open_ms:.3} feed_ms={feed_ms:.3} \
         detail_ms={detail_ms:.3} scan_ms={scan_ms:.1} tiles_ms={tiles_ms:.3} \
         sync_ms={sync_ms:.1} backup_ms={backup_ms:.1}",
        size as f64 / 1e6
    );
}

/// The online backup, which a record backup and a pre-upgrade copy both use.
/// Returns the copy, which the caller removes outside its timing.
fn backup_once(path: &Path) -> PathBuf {
    let copy = path.with_extension("copy");
    let _ = std::fs::remove_file(&copy);
    let src = open(path);
    let mut dst = Connection::open(&copy).unwrap();
    if keyed() {
        apply_key(&dst, KEY).unwrap();
    }
    let b = rusqlite::backup::Backup::new(&src, &mut dst).unwrap();
    b.run_to_completion(1024, std::time::Duration::ZERO, None)
        .unwrap();
    copy
}

/// Whole-file copies only, one line each, for run.sh to interleave providers.
fn copies(path: &Path, runs: usize) {
    for _ in 0..runs {
        let t = Instant::now();
        let copy = backup_once(path);
        println!("COPY {} ms={:.1}", label(), t.elapsed().as_secs_f64() * 1e3);
        let _ = std::fs::remove_file(copy);
    }
}

fn count_rows(conn: &Connection) -> (i64, i64, i64, i64) {
    let one = |sql: &str| -> i64 { conn.query_row(sql, [], |r| r.get(0)).unwrap() };
    (
        one("SELECT count(*) FROM activities"),
        one("SELECT count(*) FROM tracks"),
        one("SELECT count(*) FROM streams"),
        one("SELECT count(*) FROM tiles"),
    )
}

#[cfg(feature = "keyed")]
fn content_sum(conn: &Connection) -> i64 {
    // Each blob reaches the sum through its length and its first and last
    // bytes; `quick_check` covers page integrity.
    conn.query_row(
        "SELECT (SELECT total(length(data)) + total(unicode(hex(substr(data, 1, 1))))
                        + total(unicode(hex(substr(data, -1, 1)))) FROM tracks)
              + (SELECT total(length(data)) FROM streams)
              + (SELECT total(length(data)) FROM tiles)
              + (SELECT total(length(name) + start_date) FROM activities)",
        [],
        |r| r.get::<_, f64>(0),
    )
    .unwrap() as i64
}

/// Plain library in, encrypted library out, through the cipher's own export.
#[cfg(feature = "keyed")]
fn convert(plain: &Path, out: &Path) {
    for ext in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{ext}", out.display()));
    }
    let t = Instant::now();
    let conn = Connection::open(plain).unwrap();
    let before = (count_rows(&conn), content_sum(&conn));
    let t_export = Instant::now();
    conn.execute_batch(&format!(
        "ATTACH DATABASE '{}' AS sealed KEY \"{KEY}\";
         PRAGMA sealed.cipher_plaintext_header_size = 32;
         PRAGMA sealed.cipher_salt = \"{SALT}\";
         SELECT sqlcipher_export('sealed');
         PRAGMA sealed.user_version = 79;
         DETACH DATABASE sealed;",
        out.display()
    ))
    .unwrap();
    let export_ms = t_export.elapsed().as_secs_f64() * 1e3;
    drop(conn);
    let sealed = Connection::open(out).unwrap();
    apply_key(&sealed, KEY).unwrap();
    let after = (count_rows(&sealed), content_sum(&sealed));
    let check: String = sealed
        .query_row("PRAGMA quick_check", [], |r| r.get(0))
        .unwrap();
    println!(
        "CONVERT plain_mb={:.1} sealed_mb={:.1} export_ms={export_ms:.0} total_ms={:.0} \
         rows_equal={} quick_check={check} provider={}",
        file_len(plain) as f64 / 1e6,
        file_len(out) as f64 / 1e6,
        t.elapsed().as_secs_f64() * 1e3,
        before == after,
        label()
    );
}

/// FNV-1a over every value of every row, read in key order, so two libraries
/// hash alike only when every row is equal.
fn digest(path: &Path) {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    if keyed() {
        apply_key(&conn, KEY).unwrap();
    }
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut feed = |bytes: &[u8]| {
        for b in bytes {
            hash ^= u64::from(*b);
            hash = hash.wrapping_mul(0x0100_0000_01b3);
        }
    };
    for sql in [
        "SELECT * FROM activities ORDER BY id",
        "SELECT * FROM tracks ORDER BY activity_id",
        "SELECT * FROM streams ORDER BY activity_id",
        "SELECT * FROM tiles ORDER BY z, x, y",
    ] {
        let mut stmt = conn.prepare(sql).unwrap();
        let columns = stmt.column_count();
        let mut rows = stmt.query([]).unwrap();
        while let Some(row) = rows.next().unwrap() {
            for i in 0..columns {
                use rusqlite::types::ValueRef;
                match row.get_ref(i).unwrap() {
                    ValueRef::Null => feed(b"n"),
                    ValueRef::Integer(v) => {
                        feed(b"i");
                        feed(&v.to_le_bytes());
                    }
                    ValueRef::Real(v) => {
                        feed(b"r");
                        feed(&v.to_le_bytes());
                    }
                    ValueRef::Text(v) | ValueRef::Blob(v) => {
                        feed(b"b");
                        feed(&(v.len() as u64).to_le_bytes());
                        feed(v);
                    }
                }
            }
        }
    }
    let (a, t, s, z) = count_rows(&conn);
    let check: String = conn
        .query_row("PRAGMA quick_check", [], |r| r.get(0))
        .unwrap();
    println!("DIGEST rows={a},{t},{s},{z} hash={hash:016x} quick_check={check}");
}

/// The provider's own page cipher and page HMAC, timed outside SQLite, so a gap
/// in the whole-file copy can be put down to one primitive or the other. Sizes
/// are the cipher's defaults: a 4,096-byte page with 80 bytes reserved.
#[cfg(feature = "keyed")]
fn prims(pages: usize) {
    use library_cipher_study::provider_abi::sqlcipher_get_provider;
    // A keyed open registers the provider.
    let conn = Connection::open_in_memory().unwrap();
    apply_key(&conn, KEY).unwrap();
    conn.execute_batch("CREATE TABLE t(a)").unwrap();
    let p = unsafe { &*sqlcipher_get_provider() };
    let ctx = std::ptr::null_mut();
    let key = [7u8; 32];
    let iv = [9u8; 16];
    let mut rng = Rng(0x2545_F491_4F6C_DD1D);
    let page = rng.blob(4096);
    let mut out = vec![0u8; 4096];
    let mut tag = [0u8; 64];
    let pgno = 7u32.to_le_bytes();
    let mb = (pages * 4096) as f64 / 1e6;
    let report = |what: &str, f: &mut dyn FnMut()| {
        let ms = timed(5, || {
            for _ in 0..pages {
                f();
            }
        });
        println!(
            "PRIM {} {what} ns_per_page={:.0} mb_per_s={:.0}",
            label(),
            ms * 1e6 / pages as f64,
            mb / (ms / 1e3)
        );
    };
    report("encrypt", &mut || unsafe {
        assert_eq!(
            (p.cipher)(
                ctx,
                1,
                key.as_ptr(),
                32,
                iv.as_ptr(),
                page.as_ptr(),
                4016,
                out.as_mut_ptr()
            ),
            0
        );
    });
    let sealed = out.clone();
    report("decrypt", &mut || unsafe {
        assert_eq!(
            (p.cipher)(
                ctx,
                0,
                key.as_ptr(),
                32,
                iv.as_ptr(),
                sealed.as_ptr(),
                4016,
                out.as_mut_ptr()
            ),
            0
        );
    });
    report("hmac_sha512", &mut || unsafe {
        assert_eq!(
            (p.hmac)(
                ctx,
                2,
                key.as_ptr(),
                32,
                page.as_ptr(),
                4032,
                pgno.as_ptr(),
                4,
                tag.as_mut_ptr()
            ),
            0
        );
    });
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|w| w == needle)
}

/// What the bytes on disk give away, and how an open without the right key reads.
fn inspect(path: &Path) {
    // Leave rows in the WAL so the sidecar is inspected with live content.
    {
        let conn = open(path);
        conn.execute_batch("PRAGMA wal_autocheckpoint = 0;")
            .unwrap();
        conn.execute(
            "UPDATE activities SET name = ?1 WHERE id = 'act-1'",
            params![format!("{NAME_MARK} Two")],
        )
        .unwrap();
        let main = std::fs::read(path).unwrap();
        let wal = std::fs::read(format!("{}-wal", path.display())).unwrap_or_default();
        println!(
            "BYTES magic={:?} bytes16_32={:02x?} byte60_63={:02x?} wal_len={} \
             name_in_main={} name_in_wal={}",
            String::from_utf8_lossy(&main[..15]),
            &main[16..32],
            &main[60..64],
            wal.len(),
            contains(&main, NAME_MARK.as_bytes()),
            contains(&wal, NAME_MARK.as_bytes()),
        );
        let v: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        println!("KEYED_READ user_version={v}");
    }
    let attempt = |what: &str, key: Option<&str>| {
        let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE).unwrap();
        if let Some(key) = key {
            if cfg!(feature = "keyed") {
                apply_key(&conn, key).unwrap();
            }
        }
        let got = conn.query_row("SELECT count(*) FROM activities", [], |r| {
            r.get::<_, i64>(0)
        });
        match got {
            Ok(n) => println!("OPEN {what}: ok rows={n}"),
            Err(rusqlite::Error::SqliteFailure(e, msg)) => println!(
                "OPEN {what}: code={:?} extended={} msg={msg:?}",
                e.code, e.extended_code
            ),
            Err(e) => println!("OPEN {what}: {e}"),
        }
    };
    attempt("no key", None);
    attempt("wrong key", Some(WRONG_KEY));
    attempt("right key", Some(KEY));
}

fn main() {
    std::hint::black_box(library_cipher_study::provider_anchor());
    let args: Vec<String> = std::env::args().collect();
    let path = PathBuf::from(args.get(2).expect("path"));
    match args[1].as_str() {
        "facts" => {
            let conn = Connection::open_in_memory().unwrap();
            // The provider pragmas answer only on a keyed connection.
            if keyed() {
                conn.execute_batch(&format!("PRAGMA key = \"{KEY}\";"))
                    .unwrap();
            }
            let v: String = conn
                .query_row("SELECT sqlite_version()", [], |r| r.get(0))
                .unwrap();
            println!("FACTS sqlite={v}");
            for pragma in [
                "cipher_version",
                "cipher_provider",
                "cipher_provider_version",
            ] {
                let got: Option<String> = conn
                    .query_row(&format!("PRAGMA {pragma}"), [], |r| r.get(0))
                    .ok();
                println!("FACTS {pragma}={got:?}");
            }
        }
        "gen" => generate(&path, args[3].parse().unwrap()),
        "bench" => bench(&path, args[3].parse().unwrap()),
        "inspect" => inspect(&path),
        "digest" => digest(&path),
        "copy" => copies(&path, args[3].parse().unwrap()),
        #[cfg(feature = "keyed")]
        "prims" => prims(args[2].parse().unwrap()),
        #[cfg(feature = "keyed")]
        "convert" => convert(&path, Path::new(&args[3])),
        other => panic!("unknown command {other}"),
    }
}
