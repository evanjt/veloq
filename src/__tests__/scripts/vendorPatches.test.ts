import { appendFileSync, cpSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = resolve(__dirname, '../../..');
const VENDOR = 'modules/veloqrs/rust/vendor';

function guard(root: string) {
  return spawnSync('node', [join(ROOT, 'scripts/check-vendor-patches.mjs'), root], {
    encoding: 'utf8',
  });
}

/** A root holding only the vendor folder, copied from the tree. */
function vendorCopy() {
  const dir = mkdtempSync(join(tmpdir(), 'veloq-vendor-root-'));
  mkdirSync(join(dir, 'modules/veloqrs/rust'), { recursive: true });
  cpSync(join(ROOT, VENDOR), join(dir, VENDOR), { recursive: true });
  return dir;
}

describe('vendored decoders', () => {
  it('differ from the recorded upstream by exactly the patch files', () => {
    const dir = vendorCopy();
    try {
      const result = guard(dir);
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('name a source edited without a patch file', () => {
    const dir = vendorCopy();
    try {
      const reader = join(dir, VENDOR, 'sevenz-rust2/src/reader.rs');
      appendFileSync(reader, '\n// edited by hand\n');
      const result = guard(dir);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('sevenz-rust2/src/reader.rs');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('name the checksum change when its patch file is missing', () => {
    const dir = vendorCopy();
    try {
      rmSync(join(dir, VENDOR, 'patches/reader-checksum.patch'));
      const result = guard(dir);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('sevenz-rust2/src/reader.rs');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('staging the veloq command crate', () => {
  it('refuses while a patch changes how a vendored decoder behaves', () => {
    const dir = mkdtempSync(join(tmpdir(), 'veloq-stage-root-'));
    const page = join(dir, 'page');
    try {
      mkdirSync(page);
      writeFileSync(join(page, 'index.html'), '');
      mkdirSync(join(dir, VENDOR, 'patches'), { recursive: true });
      writeFileSync(join(dir, VENDOR, 'patches/reader-checksum.patch'), '');
      const result = spawnSync(
        'node',
        [
          join(ROOT, 'scripts/stage-cli-crate.mjs'),
          '--root',
          dir,
          '--page',
          page,
          '--out',
          join(dir, 'out'),
        ],
        { encoding: 'utf8' }
      );
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('reader-checksum.patch');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
