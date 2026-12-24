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

function generate(
  host: string,
  library: string,
  cache = path.join(root, 'engine cache'),
  extra: Record<string, string> = {}
) {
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
      TEST_NPX_LOG: path.join(root, 'npx-calls.log'),
      TEST_CLANG_LOG: path.join(root, 'clang-calls.log'),
      ...extra,
    },
  });
}

/** The argument vectors a stub logged, one JSON array per line. */
function calls(file: string): string[][] {
  const log = path.join(root, file);
  if (!fs.existsSync(log)) return [];
  return fs
    .readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

describe('fixGenerated', () => {
  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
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
fs.appendFileSync(process.env.TEST_NPX_LOG, JSON.stringify(args) + '\\n');
if (args[0] === 'oxfmt') process.exit(process.env.TEST_OXFMT_FAIL ? 1 : 0);
const library = args.find(arg => /\\.(so|dylib)$/.test(arg));
fs.writeFileSync(process.env.TEST_SELECTED_LIBRARY, library || '');
if (!library || !fs.existsSync(library)) process.exit(1);
`
    );
    executable(
      'bin/clang-format',
      `#!/usr/bin/env node
const fs = require('fs');
fs.appendFileSync(process.env.TEST_CLANG_LOG, JSON.stringify(process.argv.slice(2)) + '\\n');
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

  describe('formatting', () => {
    // The generator writes unformatted text and the script formats it once, so
    // the bindings are not formatted twice, which took forty seconds of prettier.
    const debugLibrary = () => {
      const file = path.join(root, 'external target/debug/libveloqrs.so');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'host metadata');
      return file;
    };

    it('runs the generator without its own formatter', () => {
      const result = generate('x86_64-unknown-linux-gnu', debugLibrary());

      expect(result.status).toBe(0);
      const generator = calls('npx-calls.log').find(
        (args) => args[0] === 'uniffi-bindgen-react-native'
      );
      expect(generator).toContain('--no-format');
      expect(calls('npx-calls.log').some((args) => args.includes('prettier'))).toBe(false);
    });

    it('formats the TypeScript with oxfmt at the width the bindings are committed at', () => {
      const result = generate('x86_64-unknown-linux-gnu', debugLibrary());

      expect(result.status).toBe(0);
      const oxfmt = calls('npx-calls.log').find((args) => args[0] === 'oxfmt');
      expect(oxfmt).toEqual(
        expect.arrayContaining([
          '-c',
          expect.stringMatching(/scripts\/oxfmt-bindings\.json$/),
          expect.stringMatching(/src\/generated\/veloqrs\.ts$/),
          expect.stringMatching(/src\/generated\/veloqrs-ffi\.ts$/),
        ])
      );
      const config = JSON.parse(
        fs.readFileSync(
          path.join(projectRoot, 'modules/veloqrs/scripts/oxfmt-bindings.json'),
          'utf8'
        )
      );
      expect(config).toEqual({ printWidth: 80 });
    });

    it('formats the C++ with clang-format in the repository style', () => {
      const result = generate('x86_64-unknown-linux-gnu', debugLibrary());

      expect(result.status).toBe(0);
      const clang = calls('clang-calls.log')[0] ?? [];
      expect(clang).toEqual(
        expect.arrayContaining(['-i', '--style=file', '--fallback-style=LLVM'])
      );
      expect(clang.some((arg) => arg.endsWith('cpp/generated/veloqrs.cpp'))).toBe(true);
      expect(clang.some((arg) => arg.endsWith('cpp/generated/veloqrs.hpp'))).toBe(true);
    });

    it('fails the generation when oxfmt fails rather than passing unformatted bindings', () => {
      const result = generate('x86_64-unknown-linux-gnu', debugLibrary(), undefined, {
        TEST_OXFMT_FAIL: '1',
      });

      expect(result.status).not.toBe(0);
    });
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
