/**
 * Scenario: a lead starts dozens of jobs on one host, each in a fresh worktree
 * with no `node_modules` and an empty target directory. Each job installed its
 * own packages and its gates compiled the engine, the same compile once per
 * tree.
 *
 * Expected behaviour: `scripts/provision-job-tree.sh`, run in the new tree,
 * links the main checkout's install one entry at a time with `veloqrs` the
 * tree's own, and fills the machine's engine library cache for the tree's Rust
 * source, so the second tree at that source compiles nothing. A tree on another
 * lockfile, or beside a main checkout with no install, installs its own.
 *
 * Scenario: a tree an earlier job used is handed to the next job on another
 * branch. It can carry an empty engine submodule, a whole-directory link to the
 * main checkout's install, or an install of its own made for another lockfile,
 * and the generated bindings' declarations an earlier branch built.
 *
 * Expected behaviour: provisioning it again leaves it as a new tree would be:
 * the engine at this branch's pin, the install linked with `veloqrs` its own,
 * and the declarations built from this branch's bindings.
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const REPO = join(__dirname, '../../..');
const SCRIPT = join(REPO, 'scripts/provision-job-tree.sh');
const MODULE_SCRIPTS = ['host-library.sh', 'with-cargo-slot.sh', 'rust-inputs.js'];

let box: string;

beforeEach(() => {
  box = realpathSync(mkdtempSync(join(tmpdir(), 'provision-job-')));
});

afterEach(() => rmSync(box, { recursive: true, force: true }));

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', ['-c', 'protocol.file.allow=always', ...args], {
    cwd,
    env: gitFreeEnv(),
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout;
}

function write(root: string, file: string, contents: string, mode = 0o644): void {
  const full = join(root, file);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, contents, { mode });
}

/** Stand-ins for the toolchain and npm, each recording that it ran. */
function tools(): string {
  const bin = join(box, 'bin');
  write(
    bin,
    'rustc',
    '#!/bin/sh\nprintf "rustc 1.95.0\\nhost: x86_64-unknown-linux-gnu\\n"\n',
    0o755
  );
  write(
    bin,
    'cargo',
    `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
fs.appendFileSync(process.env.TEST_BUILDS, process.cwd() + '\\n');
const dir = path.join(process.cwd(), 'target/x86_64-unknown-linux-gnu/debug');
fs.mkdirSync(dir, { recursive: true });
const library = path.join(dir, 'libveloqrs.so');
fs.writeFileSync(library, 'engine');
console.log(JSON.stringify({ reason: 'compiler-artifact', target: { name: 'veloqrs' }, filenames: [library] }));
`,
    0o755
  );
  write(
    bin,
    'npm',
    `#!/bin/sh
echo "$*" >> "$TEST_NPM"
if [ "$1" = ci ]; then
  mkdir -p node_modules/own-install
  echo '{}' > node_modules/.package-lock.json
fi
`,
    0o755
  );
  return bin;
}

const ENGINE = 'modules/veloqrs/rust/tracematch';
const GENERATED = 'modules/veloqrs/src/generated/veloqrs.ts';
const DECLARATIONS = '.tsbuild/generated/modules/veloqrs/src/generated/veloqrs.d.ts';

/** An engine repository with two commits, the second the one a checkout pins. */
function engine(): string {
  const dir = join(box, 'engine');
  mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  write(dir, 'lib.rs', 'pub fn one() {}\n');
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first');
  write(dir, 'lib.rs', 'pub fn two() {}\n');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'second');
  return dir;
}

/**
 * The bindings a tree typechecks through the declarations `tsconfig.generated.json`
 * builds, and the real compiler installed in the main checkout to build them.
 */
function generatedProject(main: string): void {
  write(
    main,
    'tsconfig.generated.json',
    JSON.stringify({
      compilerOptions: {
        composite: true,
        emitDeclarationOnly: true,
        declaration: true,
        types: [],
        outDir: '.tsbuild/generated',
        tsBuildInfoFile: '.tsbuild/generated.tsbuildinfo',
      },
      include: ['modules/veloqrs/src/generated/**/*.ts'],
    })
  );
  write(main, GENERATED, 'export function current(): number {\n  return 1;\n}\n');
}

function installCompiler(main: string): void {
  symlinkSync(
    realpathSync(join(REPO, 'node_modules/typescript')),
    join(main, 'node_modules/typescript')
  );
  mkdirSync(join(main, 'node_modules/.bin'));
  symlinkSync('../typescript/bin/tsc', join(main, 'node_modules/.bin/tsc'));
}

/** A main checkout with an installed `node_modules`, and two job trees made from it. */
function fixture(options: { engine?: boolean; generated?: boolean } = {}) {
  const main = join(box, 'veloq');
  mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  write(main, '.gitignore', 'node_modules/\ntarget/\n.tsbuild/\n');
  write(main, 'package.json', '{ "name": "fixture", "private": true }\n');
  write(main, 'package-lock.json', '{ "lockfileVersion": 3, "packages": {} }\n');
  write(main, 'modules/veloqrs/index.ts', 'export const engine = 1;\n');
  write(main, 'modules/veloqrs/rust/Cargo.toml', '[workspace]\nmembers = []\n');
  write(main, 'modules/veloqrs/rust/src/lib.rs', 'pub fn engine() {}\n');
  for (const file of MODULE_SCRIPTS) {
    const target = join(main, 'modules/veloqrs/scripts', file);
    mkdirSync(join(target, '..'), { recursive: true });
    copyFileSync(join(REPO, 'modules/veloqrs/scripts', file), target);
    chmodSync(target, 0o755);
  }
  if (options.engine) git(main, 'submodule', 'add', '-q', engine(), ENGINE);
  if (options.generated) generatedProject(main);
  git(main, 'add', '-A');
  git(main, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');

  write(main, 'node_modules/left-pad/index.js', 'module.exports = 1;\n');
  symlinkSync(join(main, 'modules/veloqrs'), join(main, 'node_modules/veloqrs'));
  write(main, 'node_modules/.package-lock.json', '{ "lockfileVersion": 3, "packages": {} }\n');
  if (options.generated) installCompiler(main);

  const first = join(box, 'job-first');
  const second = join(box, 'job-second');
  git(main, 'worktree', 'add', '-q', '-b', 'job-first', first);
  git(main, 'worktree', 'add', '-q', '-b', 'job-second', second);
  return { main, first, second };
}

const bin = () => join(box, 'bin');
const builds = () => join(box, 'builds.log');
const npmLog = () => join(box, 'npm.log');
const count = (file: string) =>
  existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0;

function provision(tree: string, ...args: string[]) {
  const result = spawnSync('bash', [SCRIPT, ...args], {
    cwd: tree,
    encoding: 'utf8',
    env: {
      ...gitFreeEnv(),
      PATH: `${bin()}:${process.env.PATH}`,
      VELOQ_ENGINE_CACHE: join(box, 'engine cache'),
      VELOQ_CARGO_SLOT_DIR: join(box, 'slots'),
      VELOQ_CARGO_SLOT_HELD: '',
      TEST_BUILDS: builds(),
      TEST_NPM: npmLog(),
    },
  });
  return { status: result.status ?? -1, output: `${result.stdout}${result.stderr}` };
}

beforeEach(() => {
  tools();
});

it('links the main checkout’s install with veloqrs the tree’s own, and installs nothing', () => {
  const { main, first } = fixture();

  const { status, output } = provision(first);

  expect(output).not.toMatch(/fatal/);
  expect(status).toBe(0);
  expect(lstatSync(join(first, 'node_modules')).isSymbolicLink()).toBe(false);
  expect(readlinkSync(join(first, 'node_modules/left-pad'))).toBe(
    join(main, 'node_modules/left-pad')
  );
  expect(readlinkSync(join(first, 'node_modules/veloqrs'))).toBe(join(first, 'modules/veloqrs'));
  expect(count(npmLog())).toBe(0);
});

it('brings the main checkout’s google-services.json into a tree that has none, and keeps its own', () => {
  const { main, first, second } = fixture();
  write(main, 'google-services.json', '{"project_info":"main"}');
  write(second, 'google-services.json', '{"project_info":"own"}');

  expect(provision(first).status).toBe(0);
  expect(provision(second).status).toBe(0);

  expect(readFileSync(join(first, 'google-services.json'), 'utf8')).toBe('{"project_info":"main"}');
  expect(readFileSync(join(second, 'google-services.json'), 'utf8')).toBe('{"project_info":"own"}');
});

it('provisions a tree when the main checkout holds no google-services.json', () => {
  const { first } = fixture();

  expect(provision(first).status).toBe(0);
  expect(existsSync(join(first, 'google-services.json'))).toBe(false);
});

it('builds the engine for the first tree at a Rust source and none for the second', () => {
  const { first, second } = fixture();

  expect(provision(first).status).toBe(0);
  expect(count(builds())).toBe(1);

  expect(provision(second).status).toBe(0);

  expect(count(builds())).toBe(1);
  expect(existsSync(join(second, 'modules/veloqrs/rust/target'))).toBe(false);
});

it('gives a tree on another lockfile an install of its own, with nothing linked into it', () => {
  const { first } = fixture();
  write(first, 'package-lock.json', '{ "lockfileVersion": 3, "packages": { "x": {} } }\n');

  const { status, output } = provision(first);

  expect(status).toBe(0);
  expect(output).toContain('lockfile');
  expect(readFileSync(npmLog(), 'utf8')).toMatch(/^ci/m);
  expect(existsSync(join(first, 'node_modules/own-install'))).toBe(true);
  expect(existsSync(join(first, 'node_modules/left-pad'))).toBe(false);
});

it('installs in the tree when the main checkout has no install, and says how to spare the next', () => {
  const { main, first } = fixture();
  rmSync(join(main, 'node_modules'), { recursive: true });

  const { status, output } = provision(first);

  expect(status).toBe(0);
  expect(readFileSync(npmLog(), 'utf8')).toMatch(/^ci/m);
  expect(output).toContain('npm ci');
});

it('leaves an install of its own alone when run again', () => {
  const { first } = fixture();
  write(first, 'package-lock.json', '{ "lockfileVersion": 3, "packages": { "x": {} } }\n');
  expect(provision(first).status).toBe(0);

  expect(provision(first).status).toBe(0);

  expect(count(npmLog())).toBe(1);
});

it('does nothing in the main checkout', () => {
  const { main } = fixture();

  const { status } = provision(main);

  expect(status).toBe(0);
  expect(count(builds())).toBe(0);
  expect(count(npmLog())).toBe(0);
});

it('links a package a scope gained in the main checkout after the tree was provisioned', () => {
  const { main, first } = fixture();
  write(main, 'node_modules/@mantine/dates/index.js', 'module.exports = 1;\n');
  expect(provision(first).status).toBe(0);
  write(main, 'node_modules/@mantine/core/index.js', 'module.exports = 2;\n');

  expect(provision(first).status).toBe(0);

  expect(readlinkSync(join(first, 'node_modules/@mantine/core'))).toBe(
    join(main, 'node_modules/@mantine/core')
  );
});

it('reports the entries the install gained until a provisioning links them', () => {
  const { main, first } = fixture();
  write(main, 'node_modules/@mantine/dates/index.js', 'module.exports = 1;\n');
  expect(provision(first).status).toBe(0);
  write(main, 'node_modules/@mantine/core/index.js', 'module.exports = 2;\n');
  write(main, 'node_modules/probe-pkg/index.js', 'module.exports = 3;\n');

  const stale = provision(first, '--stale');

  expect(stale.status).toBe(1);
  expect(stale.output).toContain('@mantine/core');
  expect(stale.output).toContain('probe-pkg');
  expect(count(npmLog())).toBe(0);

  expect(provision(first).status).toBe(0);
  expect(provision(first, '--stale').status).toBe(0);
});

/** A package.json declaring `probe-pkg`, which no fixture install holds until a test writes it. */
const declaringProbe = (): string =>
  `${JSON.stringify({ name: 'fixture', private: true, dependencies: { 'probe-pkg': '1.0.0' } })}\n`;

it('refuses to link a main checkout install that lacks a package the tree declares, and names it', () => {
  const { first } = fixture();
  write(first, 'package.json', declaringProbe());

  const { status, output } = provision(first);

  expect(status).not.toBe(0);
  expect(output).toContain('probe-pkg');
  expect(existsSync(join(first, 'node_modules'))).toBe(false);
  expect(count(npmLog())).toBe(0);
});

it('reports a declared package the tree’s install lacks until the main checkout holds it', () => {
  const { main, first } = fixture();
  expect(provision(first).status).toBe(0);
  write(first, 'package.json', declaringProbe());

  const stale = provision(first, '--stale');

  expect(stale.status).toBe(1);
  expect(stale.output).toContain('probe-pkg');

  write(main, 'node_modules/probe-pkg/package.json', '{ "name": "probe-pkg" }\n');
  expect(provision(first).status).toBe(0);
  expect(provision(first, '--stale').status).toBe(0);
});

it('installs again a tree’s own install that lacks a package the tree declares, and refuses when still absent', () => {
  const { first } = fixture();
  write(first, 'package-lock.json', '{ "lockfileVersion": 3, "packages": { "x": {} } }\n');
  expect(provision(first).status).toBe(0);
  write(first, 'package.json', declaringProbe());

  const { status, output } = provision(first);

  expect(status).not.toBe(0);
  expect(output).toContain('probe-pkg');
  expect(count(npmLog())).toBe(2);
});

it('leaves an install of its own alone when it holds every package the tree declares', () => {
  const { first } = fixture();
  write(first, 'package-lock.json', '{ "lockfileVersion": 3, "packages": { "x": {} } }\n');
  expect(provision(first).status).toBe(0);
  write(first, 'package.json', declaringProbe());
  write(first, 'node_modules/probe-pkg/package.json', '{ "name": "probe-pkg" }\n');

  expect(provision(first).status).toBe(0);

  expect(count(npmLog())).toBe(1);
});

it('refuses the main checkout’s own install when it lacks a package the main checkout declares', () => {
  const { main } = fixture();
  write(main, 'package.json', declaringProbe());

  const { status, output } = provision(main);

  expect(status).not.toBe(0);
  expect(output).toContain('probe-pkg');
});

it('reports nothing stale in a tree with its own install, or in the main checkout', () => {
  const { main, first } = fixture();
  write(main, 'node_modules/probe-pkg/index.js', 'module.exports = 3;\n');
  write(first, 'package-lock.json', '{ "lockfileVersion": 3, "packages": { "x": {} } }\n');
  expect(provision(first).status).toBe(0);

  expect(provision(first, '--stale').status).toBe(0);
  expect(provision(main, '--stale').status).toBe(0);
});

it('reports a tree whose own install was made for an earlier lockfile than the tree holds', () => {
  const { first } = fixture();
  write(first, 'package-lock.json', '{ "lockfileVersion": 3, "packages": { "x": {} } }\n');
  expect(provision(first).status).toBe(0);
  expect(provision(first, '--stale').status).toBe(0);
  write(first, 'package-lock.json', '{ "lockfileVersion": 3, "packages": { "y": {} } }\n');

  const stale = provision(first, '--stale');

  expect(stale.status).toBe(1);
  expect(stale.output).toContain('lockfile');
  expect(count(npmLog())).toBe(1);
});

it('reports a tree with an install by hand and no stamp, and one on another lockfile than its links', () => {
  const { first, second } = fixture();
  write(first, 'node_modules/.package-lock.json', '{}\n');
  write(first, 'node_modules/left-pad/index.js', 'module.exports = 1;\n');

  expect(provision(first, '--stale').status).toBe(1);

  mkdirSync(join(second, 'node_modules'));
  write(second, 'package-lock.json', '{ "lockfileVersion": 3, "packages": { "z": {} } }\n');
  expect(provision(second, '--stale').status).toBe(1);
});

describe('an install against the lockfile’s top-level packages', () => {
  const lockfile = (packages: Record<string, object>) =>
    `${JSON.stringify({ lockfileVersion: 3, packages })}\n`;

  it('reports a tree with an install of its own that omits a locked package, naming it', () => {
    const { first } = fixture();
    write(
      first,
      'package-lock.json',
      lockfile({
        '': {},
        'node_modules/left-pad': { version: '1.0.0' },
        'node_modules/@scope/locked-pkg': { version: '2.0.0' },
        'node_modules/needs-os': { version: '1.0.0', optional: true },
        'node_modules/host/node_modules/nested': { version: '1.0.0' },
      })
    );
    expect(provision(first).status).toBe(0);
    write(first, 'node_modules/left-pad/index.js', 'module.exports = 1;\n');

    const stale = provision(first, '--stale');

    expect(stale.status).toBe(1);
    expect(stale.output).toContain('@scope/locked-pkg');
    expect(stale.output).not.toContain('left-pad');
    expect(stale.output).not.toContain('needs-os');
    expect(stale.output).not.toContain('nested');
  });

  it('reports a linked tree whose main install omits a locked package', () => {
    const { main, first } = fixture();
    const locked = lockfile({ 'node_modules/locked-pkg': { version: '3.0.0' } });
    write(main, 'package-lock.json', locked);
    write(first, 'package-lock.json', locked);
    expect(provision(first).status).toBe(0);

    const stale = provision(first, '--stale');

    expect(stale.status).toBe(1);
    expect(stale.output).toContain('locked-pkg');
  });

  it('passes a tree whose install holds every locked package', () => {
    const { main, first } = fixture();
    const locked = lockfile({ 'node_modules/left-pad': { version: '1.0.0' } });
    write(main, 'package-lock.json', locked);
    write(first, 'package-lock.json', locked);
    expect(provision(first).status).toBe(0);

    expect(provision(first, '--stale').status).toBe(0);
  });
});

describe('the main checkout’s install against its lockfile', () => {
  const lockfile = (ajv: string) =>
    `${JSON.stringify({
      lockfileVersion: 3,
      packages: { 'node_modules/ajv': { version: ajv } },
    })}\n`;

  it('refuses to link an install that holds another version than the lockfile pins', () => {
    const { main, first } = fixture();
    write(main, 'package-lock.json', lockfile('8.20.0'));
    write(first, 'package-lock.json', lockfile('8.20.0'));
    write(main, 'node_modules/.package-lock.json', lockfile('6.15.0'));

    const { status, output } = provision(first);

    expect(status).not.toBe(0);
    expect(output).toContain('ajv');
    expect(output).toContain('6.15.0');
    expect(output).toContain('8.20.0');
    expect(existsSync(join(first, 'node_modules'))).toBe(false);
    expect(count(npmLog())).toBe(0);
  });

  it('links an install whose nested copy differs from its hoisted one, when each matches the lockfile', () => {
    const { main, first } = fixture();
    const nested = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        'node_modules/ajv': { version: '8.20.0' },
        'node_modules/eslint/node_modules/ajv': { version: '6.15.0' },
      },
    });
    write(main, 'package-lock.json', `${nested}\n`);
    write(first, 'package-lock.json', `${nested}\n`);
    write(main, 'node_modules/.package-lock.json', `${nested}\n`);

    const { status, output } = provision(first);

    expect(output).not.toMatch(/fatal/);
    expect(status).toBe(0);
    expect(readlinkSync(join(first, 'node_modules/left-pad'))).toBe(
      join(main, 'node_modules/left-pad')
    );
  });
});

describe('a tree an earlier job used', () => {
  const engineHead = (tree: string) => git(join(tree, ENGINE), 'rev-parse', 'HEAD').trim();
  const pin = (tree: string) => git(tree, 'ls-tree', 'HEAD', '--', ENGINE).split(/\s+/)[2];

  it('gets the engine at its pin, its own veloqrs, and declarations of its own bindings', () => {
    const { main, first } = fixture({ engine: true, generated: true });
    symlinkSync(join(main, 'node_modules'), join(first, 'node_modules'));
    write(first, DECLARATIONS, 'export declare function retired(): number;\n');
    expect(readdirSync(join(first, ENGINE))).toEqual([]);

    const { status, output } = provision(first);

    expect(output).not.toMatch(/fatal/);
    expect(status).toBe(0);
    expect(engineHead(first)).toBe(pin(first));
    expect(git(first, 'status', '--porcelain').trim()).toBe('');
    expect(lstatSync(join(first, 'node_modules')).isSymbolicLink()).toBe(false);
    expect(readlinkSync(join(first, 'node_modules/veloqrs'))).toBe(join(first, 'modules/veloqrs'));
    expect(readlinkSync(join(main, 'node_modules/veloqrs'))).toBe(join(main, 'modules/veloqrs'));
    const declarations = readFileSync(join(first, DECLARATIONS), 'utf8');
    expect(declarations).toContain('current');
    expect(declarations).not.toContain('retired');
  });

  it('builds the declarations a new tree lacks', () => {
    const { first } = fixture({ generated: true });

    expect(provision(first).status).toBe(0);

    expect(readFileSync(join(first, DECLARATIONS), 'utf8')).toContain('current');
  });

  it('drops an install made for another lockfile once it is back on the main checkout’s', () => {
    const { main, first } = fixture();
    const lockfile = readFileSync(join(first, 'package-lock.json'), 'utf8');
    write(first, 'package-lock.json', '{ "lockfileVersion": 3, "packages": { "x": {} } }\n');
    expect(provision(first).status).toBe(0);
    write(first, 'package-lock.json', lockfile);

    expect(provision(first).status).toBe(0);

    expect(count(npmLog())).toBe(1);
    expect(existsSync(join(first, 'node_modules/own-install'))).toBe(false);
    expect(readlinkSync(join(first, 'node_modules/left-pad'))).toBe(
      join(main, 'node_modules/left-pad')
    );
  });

  it('repoints a link set made into another tree’s install at the main checkout’s', () => {
    const { main, first, second } = fixture();
    write(main, 'node_modules/@scope/late/index.js', 'module.exports = 2;\n');
    write(second, 'node_modules/left-pad/index.js', 'module.exports = 0;\n');
    write(second, 'node_modules/retired/index.js', 'module.exports = 0;\n');
    write(second, 'node_modules/.package-lock.json', '{ "lockfileVersion": 3 }\n');
    mkdirSync(join(first, 'node_modules'));
    for (const entry of ['left-pad', 'retired', '.package-lock.json']) {
      symlinkSync(join(second, 'node_modules', entry), join(first, 'node_modules', entry));
    }
    write(first, 'node_modules/@scope/late/index.js', 'module.exports = 1;\n');

    const { status, output } = provision(first);

    expect(output).not.toMatch(/fatal/);
    expect(status).toBe(0);
    const entries = readdirSync(join(first, 'node_modules')).sort();
    expect(entries).toEqual(
      readdirSync(join(main, 'node_modules'))
        .filter((name) => name !== '.package-lock.json')
        .sort()
    );
    for (const entry of entries.filter((name) => !['veloqrs', '@scope'].includes(name))) {
      expect(readlinkSync(join(first, 'node_modules', entry))).toBe(
        join(main, 'node_modules', entry)
      );
    }
    expect(lstatSync(join(first, 'node_modules/@scope')).isDirectory()).toBe(true);
    expect(readlinkSync(join(first, 'node_modules/@scope/late'))).toBe(
      join(main, 'node_modules/@scope/late')
    );
    expect(readlinkSync(join(first, 'node_modules/veloqrs'))).toBe(join(first, 'modules/veloqrs'));
    expect(readFileSync(join(second, 'node_modules/left-pad/index.js'), 'utf8')).toContain('0');
    expect(count(npmLog())).toBe(0);
  });

  it('reinstalls an install of its own made for an earlier lockfile', () => {
    const { first } = fixture();
    write(first, 'package-lock.json', '{ "lockfileVersion": 3, "packages": { "x": {} } }\n');
    expect(provision(first).status).toBe(0);
    write(first, 'package-lock.json', '{ "lockfileVersion": 3, "packages": { "y": {} } }\n');

    expect(provision(first).status).toBe(0);

    expect(count(npmLog())).toBe(2);
  });
});

describe('the typed routes of a tree an earlier job used', () => {
  const ROUTES = '.expo/types/router.d.ts';

  it('are removed, so tsc reads no route list another branch wrote', () => {
    const { first } = fixture();
    write(first, ROUTES, 'declare module "expo-router" { type Stale = `/old-route`; }\n');

    const { status } = provision(first);

    expect(status).toBe(0);
    expect(existsSync(join(first, ROUTES))).toBe(false);
  });

  it('leave a tree with none as it was', () => {
    const { first } = fixture();

    expect(provision(first).status).toBe(0);
    expect(existsSync(join(first, ROUTES))).toBe(false);
  });
});
