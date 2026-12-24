import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runScript } from '../__shared__/scriptFixture';

const ROOT = resolve(__dirname, '../../..');
const GUARD = join(ROOT, 'scripts/check-rust-ffi-panic-boundaries.mjs');

function runGuard(root: string): { status: number | null; output: string } {
  const run = runScript(GUARD, ['--root', root], { cwd: ROOT });
  return { status: run.status, output: run.output };
}

function checkFixture(source: string): { status: number | null; output: string } {
  const dir = mkdtempSync(join(tmpdir(), 'rust-ffi-panic-'));
  try {
    writeFileSync(join(dir, 'entry.rs'), source);
    return runGuard(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it('rejects an unwrapped entry point even when another entry is wrapped', () => {
  const result = checkFixture(`
#[unsafe(no_mangle)]
pub extern "C" fn wrapped() -> bool {
    crate::ffi_refuse_on_panic("wrapped", false, || true)
}
#[unsafe(no_mangle)]
pub extern "system" fn exposed() -> bool {
    true
}`);
  expect(result.status).toBe(1);
  expect(result.output).toContain('exposed must be enclosed by ffi_refuse_on_panic');
});

it('rejects work after a panic refusal call', () => {
  const result = checkFixture(`
#[unsafe(no_mangle)]
pub extern "C" fn exposed() -> bool {
    crate::ffi_refuse_on_panic("first", false, || true);
    risky_work()
}`);
  expect(result.status).toBe(1);
  expect(result.output).toContain('exposed must be enclosed by ffi_refuse_on_panic');
});

it('allows a function path as the call, which does no work before the refusal', () => {
  const result = checkFixture(`
#[unsafe(no_mangle)]
pub extern "C" fn exposed() -> bool {
    crate::ffi_refuse_on_panic("exposed", false, super::answer)
}`);
  expect(result).toEqual({ status: 0, output: '' });
});

it('rejects a call result in place of the closure, which runs before the refusal', () => {
  const result = checkFixture(`
#[unsafe(no_mangle)]
pub extern "C" fn exposed() -> bool {
    crate::ffi_refuse_on_panic("exposed", false, super::answer())
}`);
  expect(result.status).toBe(1);
  expect(result.output).toContain('exposed must be enclosed by ffi_refuse_on_panic');
});

it('allows a free function that only releases its input', () => {
  const result = checkFixture(`
#[unsafe(no_mangle)]
pub unsafe extern "C" fn value_free(value: *mut u8) {
    if value.is_null() {
        return;
    }
    drop(unsafe { Box::from_raw(value) });
}`);
  expect(result).toEqual({ status: 0, output: '' });
});

it('allows rustfmt trailing comma after the closure', () => {
  const result = checkFixture(`
#[unsafe(no_mangle)]
pub extern "system" fn exposed() -> bool {
    crate::ffi_refuse_on_panic(
        "exposed",
        false,
        || match work() {
            Some(_) => true,
            None => false,
        },
    )
}`);
  expect(result).toEqual({ status: 0, output: '' });
});

it('still rejects a missing closure behind a trailing comma', () => {
  const result = checkFixture(`
#[unsafe(no_mangle)]
pub extern "system" fn exposed() -> bool {
    crate::ffi_refuse_on_panic("exposed", false,)
}`);
  expect(result.status).toBe(1);
});
