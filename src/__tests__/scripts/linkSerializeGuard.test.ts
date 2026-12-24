/**
 * Scenario: a uniffi record that holds key material derives serde::Serialize, so a link method
 * can return it and one read sends the key out over the link.
 *
 * Expected behaviour: the guard fails a record marked `// link-secret: <reason>` that derives
 * Serialize, passes the same record without the derive, fails a marker with no reason, and still
 * fails an unmarked record that lacks the derive.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runScript } from '../__shared__/scriptFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-link-serialize.mjs');
const FILE = 'modules/veloqrs/rust/veloqrs/src/objects/engine.rs';
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function runGuard(source: string): { status: number | null; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'link-serialize-'));
  roots.push(root);
  mkdirSync(join(root, FILE, '..'), { recursive: true });
  writeFileSync(join(root, FILE), source);
  return runScript(SCRIPT, ['--root', root]);
}

const SECRET_MARK = '// link-secret: the data key, which opens every backup sealed under it\n';

describe('link serialize guard', () => {
  it('fails a record that derives Serialize and lacks the derive it needs', () => {
    const run = runGuard(
      '#[derive(Clone, uniffi::Record)]\npub struct Plain {\n    pub name: String,\n}\n'
    );
    expect(run.status).toBe(1);
    expect(run.output).toContain('Plain derives uniffi but not serde::Serialize');
  });

  it('passes an unmarked record that derives Serialize', () => {
    const run = runGuard(
      '#[derive(Clone, serde::Serialize, uniffi::Record)]\n' +
        '#[serde(rename_all = "camelCase")]\n' +
        'pub struct Plain {\n    pub name: String,\n}\n'
    );
    expect(run.status).toBe(0);
  });

  it('fails a link-secret record that derives Serialize', () => {
    const run = runGuard(
      SECRET_MARK +
        '#[derive(Clone, serde::Serialize, uniffi::Record)]\n' +
        '#[serde(rename_all = "camelCase")]\n' +
        'pub struct FfiSeal {\n    #[serde(with = "crate::remote::bytes")]\n    pub dek: Vec<u8>,\n}\n'
    );
    expect(run.status).toBe(1);
    expect(run.output).toContain('FfiSeal is a link-secret record and derives serde::Serialize');
  });

  it('passes a link-secret record without the derive, byte fields included', () => {
    const run = runGuard(
      SECRET_MARK +
        '#[derive(Clone, uniffi::Record)]\n' +
        'pub struct FfiSeal {\n    pub dek: Vec<u8>,\n}\n'
    );
    expect(run.status).toBe(0);
  });

  it('fails a link-secret marker with no reason', () => {
    const run = runGuard(
      '// link-secret:\n' +
        '#[derive(Clone, uniffi::Record)]\n' +
        'pub struct FfiSeal {\n    pub dek: Vec<u8>,\n}\n'
    );
    expect(run.status).toBe(1);
    expect(run.output).toContain('a link-secret marker gives no reason');
  });
});
