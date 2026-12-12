import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const MODULE = join(__dirname, '../../../modules/veloqrs');

const SCRIPT = join(MODULE, 'scripts/fix-generated.sh');

const roots: string[] = [];

function moduleTree(): string {
  const root = mkdtempSync(join(tmpdir(), 'fix-generated-'));
  roots.push(root);
  return root;
}

function run(root: string): void {
  execFileSync('bash', [SCRIPT], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
}

const ERROR_CLASSES = `  class Busy_
    extends UniffiError
    implements Busy__interface
  {
    static instanceOf(obj: any): obj is Busy_ {
      return obj.tag === 1;
    }
  }
  class Plain_ extends Base implements Plain__interface {
    static instanceOf(obj: any): obj is Plain_ {
      return true;
    }
  }
  class NotFound_ extends UniffiError implements NotFound__interface {
    static instanceOf(obj: any): obj is NotFound_ {
      return obj.tag === 2;
    }
    static hasInner(obj: any): obj is NotFound_ {
      return false;
    }
  }
`;

function bindingsOf(root: string): string {
  return readFileSync(join(root, 'src/generated/veloqrs.ts'), 'utf8');
}

const projectRoot = path.join(__dirname, '../../..');

let root: string;

function executable(file: string, source: string) {
  fs.writeFileSync(path.join(root, file), source, { mode: 0o755 });
}

function install(version: string) {
  const dir = path.join(root, 'node_modules/uniffi-bindgen-react-native');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version }));
}

function lock(version: string | null) {
  const packages: Record<string, { version: string }> = { '': { version: '0.0.0' } };
  if (version) packages['node_modules/uniffi-bindgen-react-native'] = { version };
  fs.writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({ packages }));
}

function generate(host: string, library: string, cache = path.join(root, 'engine cache')) {
  return spawnSync('bash', ['scripts/generate-bindings.sh'], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      VELOQ_ENGINE_CACHE: cache,
      VELOQ_CARGO_SLOT_DIR: path.join(root, 'slots'),
      VELOQ_CARGO_SLOT_HELD: '',
      PATH: `${path.join(root, 'bin')}${path.delimiter}${process.env.PATH}`,
      CARGO_TARGET_DIR: path.join(root, 'external target'),
      TEST_HOST: host,
      TEST_LIBRARY: library,
      TEST_BUILD_ARGS: path.join(root, 'build-args.json'),
      TEST_SELECTED_LIBRARY: path.join(root, 'selected-library'),
    },
  });
}

describe('fixGenerated', () => {
  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  vaultIt('is executable, since the generator runs it directly', () => {
    expect(statSync(SCRIPT).mode & 0o111).not.toBe(0);
  });

  describe('error classes in the generated bindings', () => {
    function treeWithBindings(body: string): string {
      const root = moduleTree();
      mkdirSync(join(root, 'src/generated'), { recursive: true });
      writeFileSync(join(root, 'src/generated/veloqrs.ts'), body);
      return root;
    }

    it('marks the instanceOf override on UniffiError subclasses only', () => {
      const root = treeWithBindings(ERROR_CLASSES);
      run(root);
      const fixed = bindingsOf(root);

      expect(fixed).toContain('static override instanceOf(obj: any): obj is Busy_');
      expect(fixed).toContain('static override instanceOf(obj: any): obj is NotFound_');
      expect(fixed).toContain('  static instanceOf(obj: any): obj is Plain_');
      expect(fixed).toContain('static hasInner(obj: any): obj is NotFound_');
    });

    vaultIt('changes nothing on a second run', () => {
      const root = treeWithBindings(ERROR_CLASSES);
      run(root);
      const once = bindingsOf(root);
      run(root);

      expect(bindingsOf(root)).toBe(once);
    });

    vaultIt('leaves the committed bindings byte-identical, since they are already fixed', () => {
      const committed = readFileSync(join(MODULE, 'src/generated/veloqrs.ts'), 'utf8');
      const root = treeWithBindings(committed);
      run(root);

      expect(bindingsOf(root)).toBe(committed);
    });
  });

  describe('a tree already in its fixed form', () => {
    // CMake and Ninja rebuild by modification time, so a file rewritten with the
    // same bytes reconfigures and recompiles the JNI bridge for every ABI.
    const FILES = [
      'cpp/generated/veloqrs.cpp',
      'cpp/generated/veloqrs.hpp',
      'src/generated/veloqrs.ts',
      'src/generated/veloqrs-ffi.ts',
    ];
    const PAST = new Date('2020-01-01T00:00:00Z');

    function fixedTree(): string {
      const root = moduleTree();
      mkdirSync(join(root, 'cpp/generated'), { recursive: true });
      mkdirSync(join(root, 'src/generated'), { recursive: true });
      writeFileSync(join(root, 'cpp/generated/veloqrs.cpp'), '// a \u2014 b\nint x;\n');
      writeFileSync(join(root, 'cpp/generated/veloqrs.hpp'), '// c\u2014d\n');
      writeFileSync(join(root, 'src/generated/veloqrs.ts'), ERROR_CLASSES);
      writeFileSync(join(root, 'src/generated/veloqrs-ffi.ts'), '// e \u2014 f\n');
      run(root);
      for (const file of FILES) utimesSync(join(root, file), PAST, PAST);
      return root;
    }

    vaultIt('leaves every file untouched on disk', () => {
      const root = fixedTree();
      run(root);

      const moved = FILES.filter((file) => statSync(join(root, file)).mtimeMs !== PAST.getTime());
      expect(moved).toEqual([]);
    });

    it('still writes a file that needs a fix', () => {
      const root = fixedTree();
      writeFileSync(join(root, 'cpp/generated/veloqrs.cpp'), '// a \u2014 b\nint x;\n');
      utimesSync(join(root, 'cpp/generated/veloqrs.cpp'), PAST, PAST);
      run(root);

      expect(readFileSync(join(root, 'cpp/generated/veloqrs.cpp'), 'utf8')).toBe(
        '// a, b\nint x;\n'
      );
      expect(statSync(join(root, 'cpp/generated/veloqrs.cpp')).mtimeMs).not.toBe(PAST.getTime());
    });
  });
});

describe('hostBindingLibrary', () => {
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'host-bindings-'));
    for (const dir of ['bin', 'scripts', 'rust/target/release', 'external target/release']) {
      fs.mkdirSync(path.join(root, dir), { recursive: true });
    }
    for (const script of [
      'generate-bindings.sh',
      'host-library.sh',
      'with-cargo-slot.sh',
      'rust-inputs.js',
    ]) {
      fs.copyFileSync(
        path.join(projectRoot, 'modules/veloqrs/scripts', script),
        path.join(root, 'scripts', script)
      );
      fs.chmodSync(path.join(root, 'scripts', script), 0o755);
    }
    executable('scripts/fix-generated.sh', '#!/bin/sh\nexit 0\n');
    install('1.4.0-3');
    lock('1.4.0-3');
    executable('bin/rustc', '#!/bin/sh\nprintf "host: %s\\n" "$TEST_HOST"\n');
    executable(
      'bin/cargo',
      `#!/usr/bin/env node
const fs = require('fs');
fs.writeFileSync(process.env.TEST_BUILD_ARGS, JSON.stringify(process.argv.slice(2)));
console.log(JSON.stringify({reason:'compiler-artifact', target:{name:'veloqrs', kind:['cdylib']}, filenames:[process.env.TEST_LIBRARY]}));
`
    );
    executable(
      'bin/npx',
      `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
if (args[0] === 'prettier') process.exit(0);
const library = args.find(arg => /\\.(so|dylib)$/.test(arg));
fs.writeFileSync(process.env.TEST_SELECTED_LIBRARY, library || '');
if (!library || !fs.existsSync(library)) process.exit(1);
`
    );
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it.each([
    ['aarch64-apple-darwin', 'dylib'],
    ['x86_64-unknown-linux-gnu', 'so'],
  ])('uses the artifact Cargo reports for host %s', (host, extension) => {
    const library = path.join(root, `external target/release/libveloqrs.${extension}`);
    fs.writeFileSync(library, 'host metadata');
    fs.writeFileSync(path.join(root, 'rust/target/release/libveloqrs.so'), 'stale metadata');

    const result = generate(host, library);

    expect(result.status).toBe(0);
    const selected = fs.readFileSync(path.join(root, 'selected-library'), 'utf8');
    expect(selected.endsWith(`libveloqrs.${extension}`)).toBe(true);
    expect(fs.readFileSync(selected, 'utf8')).toBe('host metadata');
    const args = JSON.parse(fs.readFileSync(path.join(root, 'build-args.json'), 'utf8'));
    expect(args.slice(args.indexOf('--target'), args.indexOf('--target') + 2)).toEqual([
      '--target',
      host,
    ]);
  });

  it('hands the generator the artifact itself when the machine cache is off', () => {
    const library = path.join(root, 'external target/release/libveloqrs.so');
    fs.writeFileSync(library, 'host metadata');
    fs.writeFileSync(path.join(root, 'rust/target/release/libveloqrs.so'), 'stale metadata');

    const result = generate('x86_64-unknown-linux-gnu', library, 'off');

    expect(result.status).toBe(0);
    expect(fs.readFileSync(path.join(root, 'selected-library'), 'utf8')).toBe(library);
  });

  it('builds the host library in debug, which carries the same metadata as release', () => {
    const library = path.join(root, 'external target/debug/libveloqrs.so');
    fs.mkdirSync(path.dirname(library), { recursive: true });
    fs.writeFileSync(library, 'host metadata');

    const result = generate('x86_64-unknown-linux-gnu', library);

    expect(result.status).toBe(0);
    const args = JSON.parse(fs.readFileSync(path.join(root, 'build-args.json'), 'utf8'));
    expect(args).not.toContain('--release');
  });

  it('rejects missing host output before running the generator', () => {
    const result = generate('aarch64-apple-darwin', path.join(root, 'missing.dylib'));

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Host library not found');
    expect(fs.existsSync(path.join(root, 'selected-library'))).toBe(false);
  });

  vaultIt('leaves fixed bindings, so the fixer runs after the generator writes', () => {
    const library = path.join(root, 'external target/release/libveloqrs.so');
    fs.writeFileSync(library, 'host metadata');
    fs.copyFileSync(SCRIPT, path.join(root, 'scripts/fix-generated.sh'));
    fs.chmodSync(path.join(root, 'scripts/fix-generated.sh'), 0o755);
    executable(
      'bin/npx',
      `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2);
if (args[0] === 'prettier') process.exit(0);
const tsDir = args[args.indexOf('--ts-dir') + 1];
const cppDir = args[args.indexOf('--cpp-dir') + 1];
fs.mkdirSync(tsDir, { recursive: true });
fs.mkdirSync(cppDir, { recursive: true });
fs.writeFileSync(path.join(tsDir, 'veloqrs.ts'), '// Unconditional \\u2014 a no-op\\n');
`
    );

    const result = generate('x86_64-unknown-linux-gnu', library);

    expect(result.status).toBe(0);
    expect(fs.readFileSync(path.join(root, 'src/generated/veloqrs.ts'), 'utf8')).toBe(
      '// Unconditional, a no-op\n'
    );
  });

  describe('the installed generator', () => {
    const library = () => {
      const file = path.join(root, 'external target/debug/libveloqrs.so');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'host metadata');
      return file;
    };

    it('refuses an install older than the lockfile before building or writing anything', () => {
      install('1.4.0-1');

      const result = generate('x86_64-unknown-linux-gnu', library());

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('1.4.0-1');
      expect(result.stderr).toContain('1.4.0-3');
      expect(fs.existsSync(path.join(root, 'build-args.json'))).toBe(false);
      expect(fs.existsSync(path.join(root, 'selected-library'))).toBe(false);
    });

    it('refuses an install newer than the lockfile', () => {
      install('1.5.0');

      const result = generate('x86_64-unknown-linux-gnu', library());

      expect(result.status).not.toBe(0);
      expect(fs.existsSync(path.join(root, 'selected-library'))).toBe(false);
    });

    it('refuses when the lockfile records no generator', () => {
      lock(null);

      const result = generate('x86_64-unknown-linux-gnu', library());

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('uniffi-bindgen-react-native');
      expect(fs.existsSync(path.join(root, 'selected-library'))).toBe(false);
    });

    it('refuses when no generator is installed', () => {
      fs.rmSync(path.join(root, 'node_modules'), { recursive: true });

      const result = generate('x86_64-unknown-linux-gnu', library());

      expect(result.status).not.toBe(0);
      expect(fs.existsSync(path.join(root, 'selected-library'))).toBe(false);
    });

    it('runs the generator when the install matches the lockfile', () => {
      const result = generate('x86_64-unknown-linux-gnu', library());

      expect(result.status).toBe(0);
      expect(fs.existsSync(path.join(root, 'selected-library'))).toBe(true);
    });
  });
});
