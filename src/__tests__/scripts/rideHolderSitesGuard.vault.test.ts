/**
 * Which source holds a ride is decided in one owner module. No other Rust file
 * may decide it from a key's prefix, a source-key helper or an intervals_id
 * column, because a new source that does so would delete or re-ask for the
 * rides it holds.
 */
import { spawnSync } from 'child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';

const guard = join(__dirname, '../../..', 'scripts', 'check-ride-holder-sites.mjs');
const SRC = 'modules/veloqrs/rust/veloqrs/src/';

function run(files: Record<string, string>, ceilings: Record<string, number> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ride-holder-sites-'));
  try {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    const ceilingFile = join(dir, 'ceilings.json');
    writeFileSync(ceilingFile, JSON.stringify(ceilings));
    return spawnSync('node', [guard, '--root', dir, '--ceilings', ceilingFile], {
      encoding: 'utf8',
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const prefixTest = 'let q = "SELECT count(*) FROM activities a WHERE a.id LIKE \'src-%\'";\n';

describe('the ride holder sites guard', () => {
  it('passes a file outside the owners that sits at its ceiling', () => {
    const result = run({ [`${SRC}net/feed.rs`]: prefixTest }, { [`${SRC}net/feed.rs`]: 1 });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('refuses a prefix test added to a file outside the owners, naming the line', () => {
    const result = run({ [`${SRC}net/feed.rs`]: `fn a() {}\n${prefixTest}` });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`${SRC}net/feed.rs:2`);
  });

  it('refuses a file under its ceiling and asks for the lower number', () => {
    const result = run({ [`${SRC}net/feed.rs`]: prefixTest }, { [`${SRC}net/feed.rs`]: 2 });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Lower the ceiling to 1');
  });

  it.each([
    ['the local prefix', "WHERE id LIKE 'local-%'"],
    ['the demo prefix', "WHERE id NOT LIKE 'demo-%'"],
    ['a file-source form', "WHERE activity_id LIKE 'src-file-%'"],
  ])('refuses %s in a file outside the owners', (_label, sql) => {
    const result = run({ [`${SRC}net/feed.rs`]: `let q = "${sql}";\n` });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`${SRC}net/feed.rs:1`);
  });

  it.each([
    ['a key prefix constant', 'use crate::x::LOCAL_KEY_PREFIX;\n'],
    ['a source-key helper', 'let o = origin_of(&key);\n'],
    ['the upstream name helper', 'if names_upstream_activity(&id) {}\n'],
    ['the intervals id ingest helper', 'ingest_intervals_id(&mut row);\n'],
    ['the garmin id helper', 'let g = garmin_id_of_source_key(&k);\n'],
  ])('refuses %s outside the owners', (_label, text) => {
    const result = run({ [`${SRC}net/feed.rs`]: text });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`${SRC}net/feed.rs:1`);
  });

  it('refuses an intervals_id column read on activities', () => {
    const result = run({
      [`${SRC}net/feed.rs`]: 'let q = "SELECT id FROM activities WHERE intervals_id = ?1";\n',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`${SRC}net/feed.rs:1`);
  });

  it('passes an intervals_id read on activity_census itself', () => {
    const result = run({
      [`${SRC}net/feed.rs`]:
        'let q = "SELECT intervals_id FROM activity_census WHERE athlete_id = ?1";\n',
    });
    expect(result.status).toBe(0);
  });

  it('passes the owner modules, which may hold any number', () => {
    const result = run({
      [`${SRC}persistence/origin.rs`]: prefixTest,
      [`${SRC}persistence/ride_sources.rs`]: prefixTest,
    });
    expect(result.status).toBe(0);
  });

  it('passes test files and inline test modules', () => {
    const result = run({
      [`${SRC}net/feed_tests.rs`]: prefixTest,
      [`${SRC}persistence/tests/feed.rs`]: prefixTest,
      [`${SRC}net/feed.rs`]: `fn live() {}\n#[cfg(test)]\nmod tests {\n    fn t() {\n${prefixTest}    }\n}\n`,
    });
    expect(result.status).toBe(0);
  });

  it('refuses a new migration that needs a prefix test', () => {
    const result = run({
      [`${SRC}migrations/m20261218_090000_feed.sql`]:
        "DELETE FROM activities WHERE id LIKE 'local-%';\n",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('m20261218_090000_feed.sql:1');
  });
});
