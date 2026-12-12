import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initFixtureRepo, gitFreeEnv, runGit } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-prose.mjs');

function runGuard(root?: string): { status: number; output: string } {
  try {
    const output = execFileSync(
      'node',
      root ? [SCRIPT, '--rule', 'audit-ids', '--root', root] : [SCRIPT, '--rule', 'audit-ids'],
      {
        env: gitFreeEnv(),
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

const roots: string[] = [];

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'audit-ids-'));
  roots.push(root);
  for (const [path, body] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, body);
  }
  initFixtureRepo(root);
  return root;
}

const GUARD = join(__dirname, '../../../scripts/lint-prose.mjs');

function fixtureProseGuard(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'prose-guard-'));
  roots.push(root);
  for (const [path, body] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, body);
  }
  initFixtureRepo(root);
  return root;
}

function run(root: string, extra: string[] = []): { status: number; output: string } {
  try {
    const output = execFileSync('node', [GUARD, '--root', root, ...extra], {
      env: gitFreeEnv(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

const CLEAN = {
  'src/features/probe/clean.ts': '// The constraint, stated.\nexport const a = 1;\n',
  'src/i18n/locales/xx.json': '{ "subtitle": "Join intervals.icu" }\n',
};

const VIOLATIONS: Record<string, string> = {
  'src/features/probe/dash.ts': `// a dash ${String.fromCharCode(0x2014)} here\nexport const a = 1;\n`,
  'src/features/probe/tags.ts': '/**\n * @returns the value\n */\nexport const a = 1;\n',
  'src/features/probe/lines.ts': '// See lines 12-18 of the reader.\nexport const a = 1;\n',
  'src/features/probe/ids.ts': '// Kept for the reason in `B123`.\nexport const a = 1;\n',
  'src/i18n/locales/yy.json': `{ "subtitle": "Join I${'ntervals'}.icu" }\n`,
  'modules/veloqrs/rust/veloqrs/src/probe.rs': 'fn optimize_route() {}\n',
};

const RULES = [
  'lint:em-dashes',
  'lint:jsdoc-tags',
  'lint:comment-line-refs',
  'lint:audit-ids',
  'lint:service-name',
  'lint:au-spelling',
];

const CAPITALISED = ['Intervals', 'icu'].join('.');

function runGuardServiceNameGuard(root: string): { status: number; output: string } {
  try {
    const output = execFileSync('node', [SCRIPT, '--rule', 'service-name', '--root', root], {
      env: gitFreeEnv(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

function fixtureServiceNameGuard(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'service-name-'));
  roots.push(root);
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, contents);
  }
  initFixtureRepo(root);
  return root;
}

const ROOT = join(__dirname, '../../..');

const SCRIPTS = join(ROOT, 'scripts');

function emptyCheckout(): string {
  const root = mkdtempSync(join(tmpdir(), 'empty-corpus-'));
  roots.push(root);
  writeFileSync(join(root, 'README.md'), 'x\n');
  runGit(['init', '-q'], root);
  return root;
}

function runGuardGuardsRefuseAnEmptyCorpus(
  script: string,
  root: string
): { code: number; out: string } {
  try {
    // `gitFreeEnv` for the child too: the guard reads git itself, and a hook's
    // `GIT_DIR` beats the `--root` it was handed, so without this the guard
    // would answer about the repository running the suite.
    const out = execFileSync(
      'node',
      [...script.split(' ').map((p, i) => (i === 0 ? join(SCRIPTS, p) : p)), '--root', root],
      {
        encoding: 'utf8',
        env: gitFreeEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    return { code: 0, out };
  } catch (error) {
    const e = error as { status?: number; stdout?: string; stderr?: string };
    return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

const LISTING_GUARDS = [
  'lint-bottom-inset.mjs',
  'lint-prose.mjs',
  'lint-prose.mjs --rule audit-ids',
  'lint-prose.mjs --rule au-spelling',
  'lint-prose.mjs --rule comment-line-refs',
  'lint-prose.mjs --rule em-dashes',
  'lint-prose.mjs --rule jsdoc-tags',
  'lint-prose.mjs --rule service-name',
];

describe('lintProse', () => {
  describe('auditIdLintExitCode', () => {
    /**
     * Scenario: about ninety comments across the crate and the app named an
     * internal audit id, which `style.md` bans. The document those ids live in is
     * local and has no remote, so a reader anywhere else cannot resolve one, and
     * the entry moves to the closed file the moment the work lands.
     *
     * Expected behaviour: the guard fails on a comment naming one, in Rust or in
     * TypeScript, and says nothing about a live identifier that merely looks like
     * one. The generated bindings carry the crate's own docstrings, so a hit there
     * would be the same comment reported twice and is skipped.
     *
     * It reads three forms. A backticked id anywhere, which is the audit's prose
     * style, an id that opens a comment and is followed by a colon, which is how
     * three slipped in without backticks, and ids that fill a parenthesis on their
     * own. It deliberately reads no more than that: a bare id mid-sentence cannot be told from a phone model such as an S7 or from the
     * insights engine's own rule labels, which share two of the audit's keys by
     * coincidence, and a guard that renames either of those is worse than the gap.
     */

    afterAll(() => {
      for (const root of roots) rmSync(root, { recursive: true, force: true });
    });

    it('fails on a Rust doc comment naming an item', () => {
      const { status, output } = runGuard(
        fixture({
          'modules/veloqrs/rust/veloqrs/src/lib.rs':
            '/// The window `B132` put in Rust.\nfn a() {}\n',
        })
      );

      expect(status).toBe(1);
      expect(output).toContain('modules/veloqrs/rust/veloqrs/src/lib.rs:1');
    });

    it('fails on a TypeScript block comment and on a line comment', () => {
      expect(
        runGuard(fixture({ 'src/a.ts': '/**\n * Decided in `Q65`.\n */\nexport const a = 1;\n' }))
          .status
      ).toBe(1);
      expect(
        runGuard(fixture({ 'src/b.ts': '// Left over from `SB13`.\nexport const b = 2;\n' })).status
      ).toBe(1);
    });

    it('names every key the audit uses, not just the common ones', () => {
      for (const id of [
        'SB1',
        'B12',
        'F4',
        'X6',
        'U30',
        'D45',
        'C27',
        'R6',
        'S20',
        'Q154',
        'I64',
      ]) {
        expect(
          runGuard(fixture({ 'src/c.ts': `// From \`${id}\`.\nexport const c = 3;\n` })).status
        ).toBe(1);
      }
    });

    it('says nothing about code that merely looks like an id', () => {
      const { status } = runGuard(
        fixture({
          'src/d.ts':
            '// The B12 vitamin row and a b12 key.\nconst Q65 = 1;\nexport const d = Q65;\n',
        })
      );

      expect(status).toBe(0);
    });

    it('skips the generated bindings, which carry the crate comments already', () => {
      const { status } = runGuard(
        fixture({
          'modules/veloqrs/src/generated/veloqrs.ts':
            '/** Decided in `Q65`. */\nexport const g = 1;\n',
        })
      );

      expect(status).toBe(0);
    });

    it('reads a script whose name only contains the word generated', () => {
      const { status, output } = runGuard(
        fixture({ 'scripts/fix-generated.sh': '#!/bin/sh\n# Decided in `Q65`.\necho ok\n' })
      );

      expect(status).toBe(1);
      expect(output).toContain('scripts/fix-generated.sh:2');
    });

    it('fails on an id that opens a comment and is followed by a colon', () => {
      const { status, output } = runGuard(
        fixture({
          'modules/veloqrs/rust/veloqrs/src/lib.rs':
            '/// B238: the dominant season was picked with the wrong tie-break.\nfn a() {}\n',
        })
      );

      expect(status).toBe(1);
      expect(output).toContain('modules/veloqrs/rust/veloqrs/src/lib.rs:1');
    });

    it.each([
      ['//', '// SB12: every apply stamps this build.'],
      ['///', '/// D11: the cooldown.'],
      ['*', ' * B258: the switch is the honest opt-out.'],
    ])('catches the colon form after %s', (_marker, line) => {
      expect(runGuard(fixture({ 'src/a.ts': `${line}\nexport const a = 1;\n` })).status).toBe(1);
    });

    it('says nothing about the phone the measurements came from', () => {
      const { status } = runGuard(
        fixture({
          'src/b.ts':
            '// Measured on the S7, which held every screen read for three seconds.\nexport const b = 2;\n',
        })
      );

      expect(status).toBe(0);
    });

    it("says nothing about the insights engine's own rule labels", () => {
      const { status } = runGuard(
        fixture({
          'src/c.ts': [
            '/** R6 - lower and upper bounds of the flow corridor. */',
            '/** D11 - push notification scheduler. */',
            '// Pipeline: hard gates (G1-G4), score (R5-R8), diversity cap (D9-D10).',
            'export const c = 3;',
          ].join('\n'),
        })
      );

      expect(status).toBe(0);
    });

    it('says nothing about a standard identifier that collides with a key', () => {
      // `S256` is RFC 7636's name for the code challenge method, and there is no
      // item S256. Backticking is what a standard's own identifier gets in a
      // comment, so the backtick rule cannot stand in for "this came from the
      // register". Rewording the term to satisfy the lint loses the word a reader
      // would search for, which the guard's own comment calls worse than the gap.
      const { status, output } = runGuard(
        fixture({
          'src/e.ts': [
            '/** Base64url of the SHA-256 of the verifier: the `S256` challenge method. */',
            'export const e = 1;',
          ].join('\n'),
        })
      );

      expect(status).toBe(0);
      expect(output).not.toContain('src/e.ts');
    });

    it('still catches a real id that shares the shape of a standard one', () => {
      // The allowlist is exact, so narrowing it must not open the key it sits on.
      expect(
        runGuard(fixture({ 'src/f.ts': '// From `S25`.\nexport const f = 2;\n' })).status
      ).toBe(1);
      expect(
        runGuard(fixture({ 'src/g.ts': '// From `S2560`.\nexport const g = 3;\n' })).status
      ).toBe(1);
    });

    it('leaves a bare id mid-sentence alone, which is the half it cannot judge', () => {
      const { status } = runGuard(
        fixture({ 'src/d.ts': '// That is the shape SB10 left behind.\nexport const d = 4;\n' })
      );

      expect(status).toBe(0);
    });

    it.each([
      ['a shell script', 'scripts/a.sh', '#!/bin/sh\n# Fixed for `B1234`.\necho a\n', 2],
      [
        'a hook with no extension',
        '.husky/post-merge',
        '#!/bin/sh\n# Landing ran no gate (`B1076`).\n',
        2,
      ],
      ['a workflow', '.github/workflows/ci.yml', 'jobs:\n  # Split out for `Q20`.\n  a: {}\n', 2],
      [
        'a node script',
        'scripts/lint-x.mjs',
        '// The window `B132` put in.\nexport const a = 1;\n',
        1,
      ],
      [
        'a crate test',
        'modules/veloqrs/rust/veloqrs/tests/foo.rs',
        '// What `B999` was.\nfn a() {}\n',
        1,
      ],
      [
        'a crate bench',
        'modules/veloqrs/rust/veloqrs/benches/cost.rs',
        '//! Measured for `I91`.\n',
        1,
      ],
      [
        'a crate example',
        'modules/veloqrs/rust/veloqrs/examples/x.rs',
        '// From `I124`.\nfn main() {}\n',
        1,
      ],
      ['a colon-led shell comment', 'scripts/b.sh', '# B238: the wrong tie-break.\necho b\n', 1],
    ])('fails on %s naming an item', (_what, path, body, line) => {
      const { status, output } = runGuard(fixture({ [path]: body }));

      expect(status).toBe(1);
      expect(output).toContain(`${path}:${line}`);
    });

    it('reads a shell comment only in a file that comments with a hash', () => {
      const { status } = runGuard(
        fixture({ 'scripts/c.sh': '#!/bin/sh\n# The S7 on the desk.\necho "`B12`"\n' })
      );

      expect(status).toBe(0);
    });

    it('does not refuse its own file, which documents what it allows', () => {
      const { readFileSync } = jest.requireActual<typeof import('node:fs')>('node:fs');
      const { status, output } = runGuard(
        fixture({
          'scripts/lib/prose/auditIds.mjs': readFileSync(
            join(SCRIPT, '../lib/prose/auditIds.mjs'),
            'utf8'
          ),
        })
      );

      expect(output).not.toContain('auditIds.mjs:');
      expect(status).toBe(0);
    });

    it.each([
      ['a single id', '// ...erased it (B406).'],
      ['a comma list', '// Every family carries a named pair (B927, B928).'],
      ['an id followed by prose', '// The lock nests here (B1057, and B624 one level down).'],
      ['an id followed by a space', '// The lock nests here (B1057 and another caller).'],
      ['a Rust comment', '/// The preview keeps its own bounds (B423).'],
      ['a block comment line', ' * Both taps land on the sheet (U44).'],
      ['a two-letter key', '// Stamped on every apply (SB12).'],
    ])('fails on a parenthesised id: %s', (_what, line) => {
      expect(runGuard(fixture({ 'src/p.ts': `${line}\nexport const p = 1;\n` })).status).toBe(1);
    });

    it.each([
      ['the phone', '// Measured on the handset (S7).'],
      ['an insights rule pair', '// Diversity cap (D9, D10).'],
      ['an insights score label', '// The flow corridor score (R5).'],
      ['a word in brackets', '// The count (B for bytes) and the id (Bid).'],
    ])('leaves a parenthesis that is not an id alone: %s', (_what, line) => {
      expect(runGuard(fixture({ 'src/q.ts': `${line}\nexport const q = 1;\n` })).status).toBe(0);
    });

    /**
     * Scenario: the guard read a list of trees, and an id sat in a Kotlin module,
     * a TOML manifest, the nextest config and the root `.gitignore`, each a tree
     * nobody had added to the list.
     * Expected behaviour: every tracked file whose comments it can read in their
     * own syntax is read, wherever it sits.
     */

    it.each([
      [
        'a Kotlin module',
        'modules/veloq-x/android/src/main/java/com/veloq/x/XModule.kt',
        '/**\n * Which is what `B205` depends on.\n */\nclass XModule\n',
        2,
      ],
      [
        'a Swift extension',
        'push/ios/Ext/Payload.swift',
        '/// Read the same way (`I73`).\nstruct P {}\n',
        1,
      ],
      ['a widget source', 'widget/android/java/Widget.kt', '// Split out for (B12).\nclass W\n', 1],
      [
        'a crate manifest',
        'modules/veloqrs/rust/veloqrs/Cargo.toml',
        '[deps]\n# Their own handshake (`I73`).\n',
        2,
      ],
      [
        'the nextest config',
        'modules/veloqrs/rust/.config/nextest.toml',
        '# Until the cap kills it (B344).\n',
        1,
      ],
      ['a Maestro flow', '.maestro/a.yaml', '# Covers the expiry (B51).\nappId: x\n', 1],
      [
        'the root gitignore',
        '.gitignore',
        '# Resident memory otherwise (B329).\n.jest-cache/\n',
        1,
      ],
      ['the proxy', 'oauth-proxy/src/index.ts', '// Refused since `B77`.\nexport {};\n', 1],
      ['the Jest config', 'config/jest.setup.js', '// Faked for `B340`.\n', 1],
      ['a Gradle build', 'android/app/build.gradle', '// Pinned for `B12`.\n', 1],
      ['a Ruby build file', 'config/fastlane/Fastfile', '# Signed this way since `B9`.\n', 1],
    ])('fails on %s naming an item', (_what, path, body, line) => {
      const { status, output } = runGuard(fixture({ [path]: body }));

      expect(status).toBe(1);
      expect(output).toContain(`${path}:${line}`);
    });

    it('reads no comment in a file whose syntax it does not know', () => {
      const { status } = runGuard(
        fixture({
          'src/a.ts': 'export const a = 1;\n',
          'data/a.json': '{"note": "// Named for `B12`."}\n',
          'docs/notes.txt': '# Named for `B12`.\n',
        })
      );

      expect(status).toBe(0);
    });
  });

  describe('proseGuard', () => {
    /**
     * Scenario: six rules judge the prose and comments of the tracked tree and
     * used to be six guards, each listing and reading the whole index again.
     *
     * Expected behaviour: the one guard runs all six over one read of the tree,
     * names every rule that failed with what it catches, and `--rule` still runs
     * a single rule alone.
     */

    afterAll(() => {
      for (const root of roots) rmSync(root, { recursive: true, force: true });
    });

    describe('lint-prose', () => {
      it('fails a tree with one violation of each rule and names all six', () => {
        const { status, output } = run(fixtureProseGuard({ ...CLEAN, ...VIOLATIONS }));

        expect(status).toBe(1);
        for (const rule of RULES) expect(output).toContain(rule);
      });

      it.each(Object.entries(VIOLATIONS))('names only the rule %s breaks', (path, body) => {
        const { status, output } = run(fixtureProseGuard({ ...CLEAN, [path]: body }));

        expect(status).toBe(1);
        expect(RULES.filter((rule) => output.includes(`${rule} `))).toHaveLength(1);
      });

      it('passes a clean tree, reading the index once', () => {
        const { status, output } = run(fixtureProseGuard(CLEAN), ['--reads']);

        expect(status).toBe(0);
        expect(output).toContain('index reads: tree=1 submodule=0');
      });

      it('reads the index once for a failing tree as well', () => {
        const { output } = run(fixtureProseGuard({ ...CLEAN, ...VIOLATIONS }), ['--reads']);

        expect(output).toContain('index reads: tree=1');
      });

      it('runs one rule alone with --rule and leaves the others unjudged', () => {
        const root = fixtureProseGuard({ ...CLEAN, ...VIOLATIONS });
        const { status, output } = run(root, ['--rule', 'jsdoc-tags']);

        expect(status).toBe(1);
        expect(output).toContain('JSDoc');
        expect(output).not.toContain('lint:em-dashes');
      });

      it('refuses a rule it does not know', () => {
        const { status, output } = run(fixtureProseGuard(CLEAN), ['--rule', 'no-such-rule']);

        expect(status).toBe(2);
        expect(output).toContain('Unknown rule');
      });

      it('lists the six rules with what each catches', () => {
        const { status, output } = run(fixtureProseGuard(CLEAN), ['--list']);

        expect(status).toBe(0);
        for (const rule of RULES) expect(output).toContain(rule);
      });
    });

    describe('au spelling lint exit code', () => {
      // Scenario: the veloqrs crate carried both spellings at once, so
      // `normalize_features` sat beside `ensure_visit_count_denormalisation` and a
      // grep for either form missed the other.
      //
      // Expected behaviour: the guard fails on the American form, and passes the
      // words that are not ours to spell: serde, HTTP, the UniFFI surface and the
      // one phase token TypeScript keys on.
      //
      // The guard also reads the two English locale files, which is how `Reanalyze
      // sections` shipped to en-AU. Their allowlist is not the crate's: a phase
      // token has no business in a string an athlete reads.
      //
      // TypeScript under `src`, `modules/veloqrs/src` and `scripts` is read as well,
      // with the vendor and UniFFI names that are not ours to spell left alone.

      const SCRIPT = join(__dirname, '../../../scripts/lint-prose.mjs');
      const CRATE = 'modules/veloqrs/rust/veloqrs/src';
      const LOCALES = 'src/i18n/locales';
      const TRACEMATCH = 'modules/veloqrs/rust/tracematch';

      function runGuard(root?: string): { status: number; output: string } {
        try {
          const output = execFileSync(
            'node',
            root
              ? [SCRIPT, '--rule', 'au-spelling', '--root', root]
              : [SCRIPT, '--rule', 'au-spelling'],
            {
              env: gitFreeEnv(),
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'pipe'],
            }
          );
          return { status: 0, output };
        } catch (error) {
          const e = error as { status: number; stdout?: string; stderr?: string };
          return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
        }
      }

      const roots: string[] = [];

      function crate(contents: string): string {
        const root = mkdtempSync(join(tmpdir(), 'au-spelling-'));
        roots.push(root);
        const full = join(root, CRATE, 'lib.rs');
        mkdirSync(join(full, '..'), { recursive: true });
        writeFileSync(full, contents);
        initFixtureRepo(root);
        return root;
      }

      /** A checkout holding one tracked TypeScript file at `path`. */
      function tsFile(path: string, contents: string): string {
        const root = mkdtempSync(join(tmpdir(), 'au-spelling-ts-'));
        roots.push(root);
        mkdirSync(join(root, path, '..'), { recursive: true });
        writeFileSync(join(root, path), contents);
        initFixtureRepo(root);
        return root;
      }

      function locales(files: Record<string, unknown>): string {
        const root = mkdtempSync(join(tmpdir(), 'au-spelling-locale-'));
        roots.push(root);
        mkdirSync(join(root, LOCALES), { recursive: true });
        for (const [name, body] of Object.entries(files)) {
          writeFileSync(join(root, LOCALES, name), JSON.stringify(body, null, 2));
        }
        initFixtureRepo(root);
        return root;
      }

      /** A checkout whose tracematch submodule holds `files`, each path under its `src`. */
      function withSubmodule(files: Record<string, string>): string {
        const root = mkdtempSync(join(tmpdir(), 'au-spelling-sub-'));
        roots.push(root);
        const sub = join(root, TRACEMATCH);
        for (const [name, body] of Object.entries(files)) {
          mkdirSync(join(sub, 'src', name, '..'), { recursive: true });
          writeFileSync(join(sub, 'src', name), body);
        }
        initFixtureRepo(sub);
        runGit(['commit', '-q', '--no-gpg-sign', '-m', 'fixture'], sub);
        writeFileSync(join(root, 'README.txt'), 'fixture\n');
        initFixtureRepo(root);
        return root;
      }

      afterAll(() => {
        for (const root of roots) rmSync(root, { recursive: true, force: true });
      });

      it('fails on an American identifier', () => {
        const { status, output } = runGuard(crate('fn normalize_features() {}\n'));

        expect(status).toBe(1);
        expect(output).toContain(`${CRATE}/lib.rs:1`);
        expect(output).toContain('normalis');
      });

      it('fails on an American word in a comment', () => {
        expect(runGuard(crate('// materialized PR and trend badges\n')).status).toBe(1);
      });

      it('passes serde, which names its own traits', () => {
        expect(runGuard(crate('#[derive(Serialize, Deserialize)]\nstruct A;\n')).status).toBe(0);
      });

      it('passes the HTTP spellings, which the RFC fixes', () => {
        expect(
          runGuard(crate('const H: &str = "Authorization";\nconst S: u16 = 401; // Unauthorized\n'))
            .status
        ).toBe(0);
      });

      it('passes the UniFFI surface, a rename there is not a spelling change', () => {
        expect(runGuard(crate('fn is_initialized(&self) -> bool { true }\n')).status).toBe(0);
      });

      it('still fails on our own initialisation prose beside the exempt name', () => {
        const { status, output } = runGuard(
          crate('/// Initialize the schema.\nfn is_initialized() -> bool { true }\n')
        );

        expect(status).toBe(1);
        expect(output).toContain(`${CRATE}/lib.rs:1`);
        expect(output).not.toContain(`${CRATE}/lib.rs:2`);
      });

      it("passes a vendor's own error variant quoted in a comment", () => {
        expect(
          runGuard(crate('// ok() ignores AlreadyInitialized on repeated calls\n')).status
        ).toBe(0);
      });

      it('passes the phase token TypeScript keys on', () => {
        expect(runGuard(crate('set_phase("analyzing", n);\n')).status).toBe(0);
      });

      it('ignores files outside the crate', () => {
        const root = crate('// clean\n');
        writeFileSync(join(root, 'notes.md'), 'normalized\n');
        runGit(['add', '-A'], root);

        expect(runGuard(root).status).toBe(0);
      });

      describe('the English locale files are read too', () => {
        it('fails on an American spelling in a string the athlete reads', () => {
          const { status, output } = runGuard(
            locales({ 'en-AU.json': { settings: { reanalyzeSections: 'Reanalyze sections' } } })
          );

          expect(status).toBe(1);
          expect(output).toContain('en-AU.json');
          expect(output).toContain('settings.reanalyzeSections');
          expect(output).toContain('analys');
        });

        it('passes the Australian spelling of the same string', () => {
          expect(
            runGuard(
              locales({
                'en-AU.json': {
                  settings: {
                    reanalyzeSections: 'Reanalyse sections',
                    note: 'Re-analysed just now',
                  },
                },
              })
            ).status
          ).toBe(0);
        });

        it('reads en-GB as well', () => {
          const { status, output } = runGuard(
            locales({ 'en-GB.json': { settings: { colorScheme: 'Color scheme' } } })
          );

          expect(status).toBe(1);
          expect(output).toContain('en-GB.json');
        });

        it("does not carry the crate's allowlist into a locale file", () => {
          expect(
            runGuard(locales({ 'en-AU.json': { routes: { phase: 'analyzing' } } })).status
          ).toBe(1);
        });

        it('leaves the sixteen other locales alone, they are not ours to spell', () => {
          expect(
            runGuard(locales({ 'fr.json': { settings: { color: 'Couleur behavior' } } })).status
          ).toBe(0);
        });

        it('reads a value nested several levels down', () => {
          const { status, output } = runGuard(
            locales({ 'en-AU.json': { a: { b: { c: { d: 'Optimize the route' } } } } })
          );

          expect(status).toBe(1);
          expect(output).toContain('a.b.c.d');
        });
      });

      describe('the tracematch submodule is read from its own index', () => {
        it('fails on an American word in submodule prose', () => {
          const { status, output } = runGuard(
            withSubmodule({ 'grouping.rs': '// fine\n// Initialize the groups\n' })
          );

          expect(status).toBe(1);
          expect(output).toContain(`${TRACEMATCH}/src/grouping.rs:2`);
          expect(output).toContain('initialis');
          expect(output).not.toContain('grouping.rs:1');
        });

        it('fails on an American identifier in a nested directory', () => {
          const { status, output } = runGuard(
            withSubmodule({ 'sections/consensus.rs': 'fn normalize_track() {}\n' })
          );

          expect(status).toBe(1);
          expect(output).toContain(`${TRACEMATCH}/src/sections/consensus.rs:1`);
        });

        it('passes Australian prose', () => {
          expect(
            runGuard(withSubmodule({ 'lib.rs': '// Normalise, then initialise the behaviour\n' }))
              .status
          ).toBe(0);
        });

        it('reads only Rust under src, not the submodule docs or tests', () => {
          expect(
            runGuard(withSubmodule({ 'lib.rs': '// ok\n', '../README.md': 'behavior\n' })).status
          ).toBe(0);
        });

        it('passes the parsed scale name and its module path', () => {
          expect(
            runGuard(
              withSubmodule({
                'sections/mod.rs': [
                  'pub mod optimized;',
                  'pub use optimized::recalculate_section_polyline;',
                  'pub enum ScaleName {',
                  '    Optimized,',
                  '}',
                  'fn as_str() { ScaleName::Optimized => "optimized" }',
                  'fn from_str() { "optimized" => Ok(ScaleName::Optimized) }',
                  'fn go() { optimized::recalculate_section_polyline() }',
                  '',
                ].join('\n'),
              })
            ).status
          ).toBe(0);
        });

        it('still fails on optimized in prose beside the exempt scale name', () => {
          const { status, output } = runGuard(
            withSubmodule({
              'lib.rs': '/// optimized for comparison\nconst S: &str = "optimized";\n',
            })
          );

          expect(status).toBe(1);
          expect(output).toContain('lib.rs:1');
          expect(output).not.toContain('lib.rs:2');
        });

        it('refuses a submodule the index names but the disk does not hold', () => {
          const root = withSubmodule({ 'lib.rs': '// clean\n' });
          rmSync(join(root, TRACEMATCH, '.git'), { recursive: true, force: true });

          const { status, output } = runGuard(root);

          expect(status).toBe(1);
          expect(output).toContain('tracematch');
        });
      });

      describe('TypeScript is read too', () => {
        it.each([
          ['src/shared/app/Store.ts', 'export function initializeFooStore() {}\n', 'initialis'],
          ['src/features/x/Panel.tsx', 'const normalizeBounds = () => 0;\n', 'normalis'],
          ['modules/veloqrs/src/delegates/x.ts', '// optimized for reads\n', 'optimis'],
          ['scripts/lib/x.ts', 'export const analyzer = 1;\n', 'analys'],
        ])('fails on an American spelling in %s', (path, contents, good) => {
          const { status, output } = runGuard(tsFile(path, contents));

          expect(status).toBe(1);
          expect(output).toContain(`${path}:1`);
          expect(output).toContain(good);
        });

        it('names the line of the offence and not the clean ones around it', () => {
          const { output } = runGuard(
            tsFile('src/a.ts', '// clean\nexport const normalizeTrackPoints = 1;\n// clean\n')
          );

          expect(output).toContain('src/a.ts:2');
          expect(output).not.toContain('src/a.ts:1');
          expect(output).not.toContain('src/a.ts:3');
        });

        it('fails on behavior in prose', () => {
          expect(runGuard(tsFile('src/a.ts', '// the existing behavior\n')).status).toBe(1);
        });

        it('passes the Australian spelling of the same names', () => {
          expect(
            runGuard(
              tsFile(
                'src/a.ts',
                'export function initialiseFooStore() {}\nconst normaliseBounds = 1; // behaviour\n'
              )
            ).status
          ).toBe(0);
        });

        it('does not read generated files', () => {
          const root = tsFile(
            'src/shared/native/unifiedConfig.generated.ts',
            'const normalize = 1;\n'
          );
          mkdirSync(join(root, 'modules/veloqrs/src/generated'), { recursive: true });
          writeFileSync(join(root, 'modules/veloqrs/src/generated/veloqrs.ts'), 'initialize();\n');
          runGit(['add', '-A'], root);

          expect(runGuard(root).status).toBe(0);
        });

        it('does not read TypeScript outside the three roots', () => {
          expect(runGuard(tsFile('widget/x.ts', 'const normalize = 1;\n')).status).toBe(0);
        });

        it('does not ban color, which style keys and component props spell', () => {
          expect(
            runGuard(tsFile('src/a.tsx', 'const s = { color: theme.color, backgroundColor: c };\n'))
              .status
          ).toBe(0);
        });

        it.each([
          ['the UniFFI engine method', 'if (!engine.isInitialized()) return;'],
          ['the i18next flag', 'if (!i18n.isInitialized) return;'],
          ['the generated free function', 'generated.default.initialize();'],
          [
            'the generated free function in a mock',
            'const m = { default: { initialize: jest.fn() } };',
          ],
          ['the compiler API property', 'const init = node.initializer;'],
          ['the keyboard avoiding prop', "<KeyboardAvoidingView behavior={'padding'} />"],
          ['the notification handler type', 'type H = Notifications.NotificationBehavior;'],
          ['the engine error tag', "const tag = 'NotInitialized';"],
          ['the phase token', "const phase = 'analyzing';"],
          ['the phase token as a table key', "  analyzing: 'Analysing activities',"],
          ['the Android intent action', "'android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS'"],
          ['the scale name the engine parses', "const scale = 'optimized';"],
          ['the locale key', "t('cache.analyzingRoutes');"],
        ])('passes %s', (_name, line) => {
          expect(runGuard(tsFile('src/a.tsx', `${line}\n`)).status).toBe(0);
        });

        it('still fails on our own initialisation beside the exempt name', () => {
          const { status, output } = runGuard(
            tsFile('src/a.ts', 'const initializeStore = 1;\nif (!i18n.isInitialized) return;\n')
          );

          expect(status).toBe(1);
          expect(output).toContain('src/a.ts:1');
          expect(output).not.toContain('src/a.ts:2');
        });

        it('fails on a name that begins like the compiler API property', () => {
          expect(
            runGuard(tsFile('src/a.ts', 'const r = useStore((s) => s.initializeRange);\n')).status
          ).toBe(1);
        });

        it('fails on a store flag spelled the American way', () => {
          expect(runGuard(tsFile('src/a.ts', 'set({ isInitialized: true });\n')).status).toBe(1);
        });
      });
    });

    describe('comment guards read every comment form', () => {
      // Scenario: both comment guards skipped any line that did not start with a
      // comment marker, and had no syntax for XML.
      //
      // Expected behaviour: a comment trailing code, and a comment in an XML, plist
      // or entitlements file, is read like a whole-line one. A marker inside a string
      // literal is not a comment.

      const SCRIPTS = join(__dirname, '../../../scripts');
      const PROSE = join(SCRIPTS, 'lint-prose.mjs');
      const AUDIT_IDS = 'audit-ids';
      const LINE_REFS = 'comment-line-refs';

      function status(rule: string, root: string): number {
        try {
          execFileSync('node', [PROSE, '--rule', rule, '--root', root], {
            env: gitFreeEnv(),
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          return 0;
        } catch (error) {
          return (error as { status: number }).status;
        }
      }

      const roots: string[] = [];

      function fixture(files: Record<string, string>): string {
        const root = mkdtempSync(join(tmpdir(), 'comment-forms-'));
        roots.push(root);
        for (const [path, body] of Object.entries(files)) {
          const full = join(root, path);
          mkdirSync(join(full, '..'), { recursive: true });
          writeFileSync(full, body);
        }
        initFixtureRepo(root);
        return root;
      }

      afterAll(() => {
        for (const root of roots) rmSync(root, { recursive: true, force: true });
      });

      describe('audit-id guard', () => {
        it.each([
          ['a trailing slash comment', 'src/a.ts', 'export const a = 1; // Fixed for `B1234`.\n'],
          ['a trailing parenthesised id', 'src/a.ts', 'export const a = 1; // (B999) kept\n'],
          ['a trailing block comment', 'src/a.ts', 'export const a = 1; /* `Q65` */\n'],
          ['a trailing hash comment', 'run.sh', 'echo hi # Fixed for `B1234`.\n'],
          [
            'an XML comment',
            'android/AndroidManifest.xml',
            '<manifest>\n  <!-- Kept for `B1234`. -->\n</manifest>\n',
          ],
          ['a multi-line XML comment', 'a.plist', '<!--\n  Kept for `B1234`.\n-->\n<plist/>\n'],
          ['an entitlements comment', 'x.entitlements', '<plist/> <!-- `B1234` -->\n'],
        ])('fails on %s', (_name, path, body) => {
          expect(status(AUDIT_IDS, fixture({ [path]: body }))).toBe(1);
        });

        it('passes on a marker inside a string and on XML without comments', () => {
          expect(
            status(
              AUDIT_IDS,
              fixture({
                'src/a.ts':
                  'export const a = \'http://x/`B1234`\';\nexport const b = "// `B1234`";\n',
                'run.sh': 'echo "${#arr} `B1234`"\n',
                'a.xml': '<a name="`B1234`"/>\n',
              })
            )
          ).toBe(0);
        });
      });

      describe('line-reference guard', () => {
        it.each([
          ['a trailing slash comment', 'src/a.ts', 'export const a = 1; // see login.tsx:54\n'],
          ['a trailing hash comment', 'run.sh', 'echo hi # see line 54\n'],
          [
            'an XML comment',
            'android/AndroidManifest.xml',
            '<manifest>\n  <!-- see Main.kt:12 -->\n</manifest>\n',
          ],
        ])('fails on %s', (_name, path, body) => {
          expect(status(LINE_REFS, fixture({ [path]: body }))).toBe(1);
        });

        it('passes on a citation inside a string', () => {
          expect(
            status(LINE_REFS, fixture({ 'src/a.ts': "export const a = 'see login.tsx:54';\n" }))
          ).toBe(0);
        });
      });
    });

    describe('comment line ref lint exit code', () => {
      // Scenario: two file headers grew into design diaries, and every line number
      // and line count they cited had drifted by 30 to 200 per cent.
      //
      // Expected behaviour: the guard fails on a comment that cites one, so the
      // diaries cannot grow back.

      const SCRIPT = join(__dirname, '../../../scripts/lint-prose.mjs');

      function runGuard(root?: string): { status: number; output: string } {
        try {
          const output = execFileSync(
            'node',
            root
              ? [SCRIPT, '--rule', 'comment-line-refs', '--root', root]
              : [SCRIPT, '--rule', 'comment-line-refs'],
            {
              env: gitFreeEnv(),
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'pipe'],
            }
          );
          return { status: 0, output };
        } catch (error) {
          const e = error as { status: number; stdout?: string; stderr?: string };
          return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
        }
      }

      const roots: string[] = [];

      function fixture(files: Record<string, string>): string {
        const root = mkdtempSync(join(tmpdir(), 'line-refs-'));
        roots.push(root);
        for (const [path, contents] of Object.entries(files)) {
          const full = join(root, path);
          mkdirSync(join(full, '..'), { recursive: true });
          writeFileSync(full, contents);
        }
        initFixtureRepo(root);
        return root;
      }

      afterAll(() => {
        for (const root of roots) rmSync(root, { recursive: true, force: true });
      });

      it('fails on a cited line range', () => {
        const root = fixture({
          'src/a.ts': ' * 1. Training load (lines 62-130):\nexport const a = 1;\n',
        });

        const { status, output } = runGuard(root);

        expect(status).toBe(1);
        expect(output).toContain('src/a.ts:1');
      });

      it('fails on a cited line count', () => {
        const root = fixture({
          'src/b.ts': '// useGpsDataFetcher.ts (270 lines)\nexport const b = 1;\n',
        });

        expect(runGuard(root).status).toBe(1);
      });

      it('fails on a single cited line', () => {
        const root = fixture({ 'src/c.ts': '// wind threshold (line 246)\nexport const c = 1;\n' });

        expect(runGuard(root).status).toBe(1);
      });

      it('leaves code alone, only comments are read', () => {
        const root = fixture({ 'src/d.ts': "export const label = 'lines 62-130';\n" });

        expect(runGuard(root).status).toBe(0);
      });

      it('leaves a citation quoted in a test fixture string alone', () => {
        const root = fixture({
          'src/__tests__/e.test.ts': "const quoted = '// the header used to say (lines 1-133)';\n",
        });

        expect(runGuard(root).status).toBe(0);
      });

      it('passes prose that mentions lines without a number', () => {
        const root = fixture({
          'src/f.ts': '// Drawn as lines on the map.\nexport const f = 1;\n',
        });

        expect(runGuard(root).status).toBe(0);
      });

      it('fails on a file:line citation in a Rust comment', () => {
        const root = fixture({
          'modules/veloqrs/rust/veloqrs/src/lib.rs':
            '/// The notify is at objects/strength.rs:494.\nfn a() {}\n',
        });

        const { status, output } = runGuard(root);

        expect(status).toBe(1);
        expect(output).toContain('modules/veloqrs/rust/veloqrs/src/lib.rs:1');
      });

      it('fails on a file:line citation of a JavaScript file', () => {
        const root = fixture({
          'src/plugins/a.ts':
            '// The slice is built at with-veloqrs.js:473.\nexport const a = 1;\n',
        });

        const { status, output } = runGuard(root);

        expect(status).toBe(1);
        expect(output).toContain('src/plugins/a.ts:1');
      });

      it('fails on a file:line citation in a script', () => {
        const root = fixture({
          'scripts/lint-x.mjs':
            '// The vtable install is at EngineClient.ts:293-303.\nexport const x = 1;\n',
        });

        const { status, output } = runGuard(root);

        expect(status).toBe(1);
        expect(output).toContain('scripts/lint-x.mjs:1');
      });

      it.each([
        ['a crate test', 'modules/veloqrs/rust/veloqrs/tests/a.rs', '//! Mirrors ffi.rs:1443.\n'],
        [
          'a crate bench',
          'modules/veloqrs/rust/veloqrs/benches/b.rs',
          '// Cost of sync.rs:1078.\n',
        ],
        [
          'an app test',
          'src/__tests__/c.test.ts',
          '// the header used to say (lines 1-133)\nit.todo("x");\n',
        ],
        [
          'a sql citation',
          'src/d.ts',
          '// The index from 030_metrics.sql:4.\nexport const d = 1;\n',
        ],
        [
          'a kotlin citation',
          'src/e.ts',
          '// Set in MainApplication.kt:52.\nexport const e = 1;\n',
        ],
        ['a swift citation', 'src/f.tsx', '// Read by Widget.swift:10.\nexport const f = 1;\n'],
        ['a tsx citation', 'src/g.ts', ' * Mounted at MapScreen.tsx:88.\nexport const g = 1;\n'],
      ])('fails on a citation in %s', (_what, path, body) => {
        const { status, output } = runGuard(fixture({ [path]: body }));

        expect(status).toBe(1);
        expect(output).toContain(`${path}:1`);
      });

      it('passes a file named without a line', () => {
        const root = fixture({
          'src/h.ts':
            '// The notify lives in objects/strength.rs, at 10:30 every day.\nexport const h = 1;\n',
        });

        expect(runGuard(root).status).toBe(0);
      });

      /**
       * Scenario: the guard read TypeScript, JavaScript and Rust under three trees,
       * and a Maestro flow and the push extension each cited a line in a file the
       * next edit moves.
       * Expected behaviour: every tracked file whose comments it can read in their
       * own syntax is read, hash comments included.
       */
      it.each([
        ['a Maestro flow', '.maestro/a.yaml', '# The banner (login.tsx:54-60).\nappId: x\n', 1],
        [
          'a Swift extension',
          'push/ios/Ext/Payload.swift',
          '/// Read there (`Records.swift:331`).\nstruct P {}\n',
          1,
        ],
        [
          'a Kotlin module',
          'modules/veloq-x/android/X.kt',
          '// Posted from Module.kt:41.\nclass X\n',
          1,
        ],
        ['a shell script', 'scripts/a.sh', '#!/bin/sh\n# Mirrors run-gates.sh:57.\necho a\n', 2],
        ['a hook', '.husky/pre-commit', '#!/bin/sh\n# See lines 12-20 above.\n', 2],
        ['a workflow', '.github/workflows/ci.yml', 'jobs:\n  # Set at test.yml:109.\n  a: {}\n', 2],
        [
          'a TOML manifest',
          'modules/veloqrs/rust/veloqrs/Cargo.toml',
          '# Read at lib.rs:40.\n[deps]\n',
          1,
        ],
        [
          'the binding module',
          'modules/veloqrs/src/EngineClient.ts',
          '// Installed at line 293.\nexport {};\n',
          1,
        ],
      ])('fails on a citation in %s', (_what, path, body, line) => {
        const { status, output } = runGuard(fixture({ [path]: body }));

        expect(status).toBe(1);
        expect(output).toContain(`${path}:${line}`);
      });

      it('passes a coverage figure, which is a percentage and not a line', () => {
        const root = fixture({
          'config/jest.config.js':
            '// Measured: statements 72.43, branches 63.19, functions 70.22, lines 73.71.\nmodule.exports = {};\n',
        });

        expect(runGuard(root).status).toBe(0);
      });

      it('passes a citation outside a comment in a hash-commented file', () => {
        const root = fixture({
          '.maestro/b.yaml': 'appId: x\n---\n- assertVisible: "login.tsx:54"\n',
        });

        expect(runGuard(root).status).toBe(0);
      });
    });

    describe('em dash lint exit code', () => {
      // Scenario: style.md bans the em dash, and three hand-run sweeps each left a
      // corner behind: store metadata fifteen locales deep, maestro flows, Rust test
      // headers.
      //
      // Expected behaviour: the guard reads the whole git index rather than a listed
      // set of directories, so a new corner cannot open.

      const SCRIPT = join(__dirname, '../../../scripts/lint-prose.mjs');

      function runGuard(root?: string): { status: number; output: string } {
        try {
          const output = execFileSync(
            'node',
            root
              ? [SCRIPT, '--rule', 'em-dashes', '--root', root]
              : [SCRIPT, '--rule', 'em-dashes'],
            {
              env: gitFreeEnv(),
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'pipe'],
            }
          );
          return { status: 0, output };
        } catch (error) {
          const e = error as { status: number; stdout?: string; stderr?: string };
          return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
        }
      }

      const roots: string[] = [];

      function fixture(files: Record<string, string | Buffer>): string {
        const root = mkdtempSync(join(tmpdir(), 'em-dash-'));
        roots.push(root);
        for (const [path, contents] of Object.entries(files)) {
          const full = join(root, path);
          mkdirSync(join(full, '..'), { recursive: true });
          writeFileSync(full, contents);
        }
        initFixtureRepo(root);
        return root;
      }

      afterAll(() => {
        for (const root of roots) rmSync(root, { recursive: true, force: true });
      });

      it('fails on store copy, the corner the last three sweeps missed', () => {
        const root = fixture({
          'config/fastlane/metadata/android/de-DE/full_description.txt':
            'Alles bleibt auf dem Gerät \u2014 keine Analyse.\n',
        });

        const { status, output } = runGuard(root);

        expect(status).toBe(1);
        expect(output).toContain('config/fastlane/metadata/android/de-DE/full_description.txt:1');
      });

      it('names every line, not only the first', () => {
        const root = fixture({
          'docs/notes.md': 'one \u2014 two\nplain\nthree \u2014 four\n',
        });

        const { status, output } = runGuard(root);

        expect(status).toBe(1);
        expect(output).toContain('docs/notes.md:1');
        expect(output).toContain('docs/notes.md:3');
      });

      it('skips an allowlisted path, which is how this test file survives the guard', () => {
        const root = fixture({
          'src/__tests__/scripts/emDashFixtures/emDashLintExitCode.vault.test.ts':
            "const dash = '\u2014';\n",
          'src/other.ts': "const dash = 'plain';\n",
        });

        expect(runGuard(root).status).toBe(0);
      });

      it('skips migration SQL, whose bytes are hashed and cannot be swept', () => {
        const root = fixture({
          'modules/veloqrs/rust/veloqrs/src/migrations/017_b4_core.sql':
            '-- B4 core \u2014 durable identity.\nCREATE TABLE t (a INTEGER);\n',
          'modules/veloqrs/rust/veloqrs/src/lib.rs': '// plain\n',
        });

        expect(runGuard(root).status).toBe(0);
      });

      it('still fails on Rust outside the migrations directory', () => {
        const root = fixture({
          'modules/veloqrs/rust/veloqrs/src/objects/sections.rs': '// one \u2014 two\n',
        });

        const { status, output } = runGuard(root);

        expect(status).toBe(1);
        expect(output).toContain('modules/veloqrs/rust/veloqrs/src/objects/sections.rs:1');
      });

      it('ignores an untracked file', () => {
        const root = fixture({ 'kept.md': 'clean\n' });
        writeFileSync(join(root, 'scratch.md'), 'loose \u2014 dash\n');

        expect(runGuard(root).status).toBe(0);
      });

      it('ignores a binary file that happens to hold the bytes', () => {
        const root = fixture({
          'assets/blob.bin': Buffer.from([0x00, 0xe2, 0x80, 0x94, 0x00]),
        });

        expect(runGuard(root).status).toBe(0);
      });

      it.each(['mdash;', '#8212;', '#x2014;', '#X2014;', '#08212;'].map((name) => `&${name}`))(
        'fails on the dash written as the HTML reference %s, which renders the same on a web page',
        (reference) => {
          const root = fixture({
            'docs/site.html': `<p>plain</p>\n<p>Open source ${reference} sideload</p>\n`,
          });

          const { status, output } = runGuard(root);

          expect(status).toBe(1);
          expect(output).toContain('docs/site.html:2');
        }
      );

      it('passes the en dash and arrow references through', () => {
        const root = fixture({ 'docs/site.html': '<p>a &ndash; b &rarr; c &#8211; d</p>\n' });

        expect(runGuard(root).status).toBe(0);
      });

      it('passes an en dash and a hyphen through', () => {
        const root = fixture({ 'docs/dashes.md': 'a – b, and c-d\n' });

        expect(runGuard(root).status).toBe(0);
      });

      describe('the tracematch submodule, which has an index of its own', () => {
        const SUBMODULE = 'modules/veloqrs/rust/tracematch';

        function fixtureWithSubmodule(files: Record<string, string>): string {
          const root = mkdtempSync(join(tmpdir(), 'em-dash-sub-'));
          roots.push(root);
          const inner = join(root, SUBMODULE);
          for (const [path, contents] of Object.entries(files)) {
            const full = join(inner, path);
            mkdirSync(join(full, '..'), { recursive: true });
            writeFileSync(full, contents);
          }
          // The outer index holds only a gitlink for this path, so the inner repo
          // needs a commit before the outer one can add it.
          runGit(['init', '-q'], inner);
          runGit(['add', '-A'], inner);
          runGit(['commit', '-q', '-m', 'inner'], inner);
          writeFileSync(join(root, 'README.md'), 'clean\n');
          initFixtureRepo(root);
          return root;
        }

        it('fails on a dash in a file only the submodule tracks', () => {
          const root = fixtureWithSubmodule({ 'tests/fold.rs': '// one \u2014 two\n' });

          const { status, output } = runGuard(root);

          expect(status).toBe(1);
          expect(output).toContain(`${SUBMODULE}/tests/fold.rs:1`);
        });

        it('passes when the submodule is clean', () => {
          const root = fixtureWithSubmodule({ 'tests/fold.rs': '// one, two\n' });

          expect(runGuard(root).status).toBe(0);
        });

        it('ignores an untracked file in the submodule', () => {
          const root = fixtureWithSubmodule({ 'tests/fold.rs': '// plain\n' });
          writeFileSync(join(root, SUBMODULE, 'scratch.md'), 'loose \u2014 dash\n');

          expect(runGuard(root).status).toBe(0);
        });

        it('passes when the submodule directory is not checked out', () => {
          const root = fixture({ 'README.md': 'clean\n' });
          mkdirSync(join(root, SUBMODULE), { recursive: true });

          expect(runGuard(root).status).toBe(0);
        });
      });
    });

    describe('jsdoc tag lint', () => {
      // Scenario: style.md allows no JSDoc in TypeScript, and 145 tags had collected
      // in 28 files with nothing in the gates to refuse the next one.
      //
      // Expected behaviour: the guard reads every tracked TypeScript source out of
      // the index, names each tag line, and leaves a plain description comment, a
      // generated file and a string that merely contains the text alone.

      const SCRIPT = join(__dirname, '../../../scripts/lint-prose.mjs');

      function runGuard(root: string): { status: number; output: string } {
        try {
          const output = execFileSync('node', [SCRIPT, '--rule', 'jsdoc-tags', '--root', root], {
            env: gitFreeEnv(),
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          return { status: 0, output };
        } catch (error) {
          const e = error as { status: number; stdout?: string; stderr?: string };
          return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
        }
      }

      const roots: string[] = [];

      function fixture(files: Record<string, string>): string {
        const root = mkdtempSync(join(tmpdir(), 'jsdoc-tags-'));
        roots.push(root);
        for (const [path, contents] of Object.entries(files)) {
          const full = join(root, path);
          mkdirSync(join(full, '..'), { recursive: true });
          writeFileSync(full, contents);
        }
        initFixtureRepo(root);
        return root;
      }

      afterAll(() => {
        for (const root of roots) rmSync(root, { recursive: true, force: true });
      });

      const block = (...lines: string[]) =>
        ['/**', ...lines.map((l) => ` * ${l}`), ' */', ''].join('\n');

      it.each([
        '@param meters - Distance',
        '@returns The label',
        '@example',
        '@throws Error',
        '@fileoverview Helpers',
      ])('fails on %s in a block comment', (tag) => {
        const root = fixture({
          'src/shared/probe.ts': `${block('Describes the probe.', tag)}export const a = 1;\n`,
        });

        const { status, output } = runGuard(root);

        expect(status).toBe(1);
        expect(output).toContain('src/shared/probe.ts:3');
      });

      it('fails on an indented tag inside a class or hook body', () => {
        const root = fixture({
          'src/features/probe/useProbe.tsx':
            'export function useProbe() {\n  /**\n   * @returns the value\n   */\n  return 1;\n}\n',
        });

        const { status, output } = runGuard(root);

        expect(status).toBe(1);
        expect(output).toContain('src/features/probe/useProbe.tsx:3');
      });

      it('names every tag line, not only the first', () => {
        const root = fixture({
          'modules/veloqrs/src/probe.ts': `${block('@param a - one', '@param b - two')}export const a = 1;\n`,
        });

        const { output } = runGuard(root);

        expect(output).toContain('modules/veloqrs/src/probe.ts:2');
        expect(output).toContain('modules/veloqrs/src/probe.ts:3');
      });

      it('passes a description comment with no tag', () => {
        const root = fixture({
          'src/shared/probe.ts': `${block('Distance in metres, rounded to the nearest whole.')}export const a = 1;\n`,
        });

        expect(runGuard(root).status).toBe(0);
      });

      it('passes an at sign in prose and in a string', () => {
        const root = fixture({
          'src/shared/probe.ts':
            "// Mail support@example.com about the @param naming.\nexport const a = '/** @param x */';\n",
        });

        expect(runGuard(root).status).toBe(0);
      });

      it('skips generated bindings, which carry the crate docstrings', () => {
        const root = fixture({
          'modules/veloqrs/src/generated/veloqrs.ts': `${block('@deprecated Use the other.', '@param x - y')}export const a = 1;\n`,
        });

        expect(runGuard(root).status).toBe(0);
      });

      it('ignores an untracked file', () => {
        const root = fixture({ 'src/kept.ts': 'export const a = 1;\n' });
        writeFileSync(join(root, 'src/scratch.ts'), block('@param x - y'));

        expect(runGuard(root).status).toBe(0);
      });
    });

    describe('lint guard git env', () => {
      // Scenario: the pre-commit hook runs `npm test`, and git hands every hook
      // `GIT_DIR` and `GIT_INDEX_FILE`. Those beat `cwd`, so a test that builds a
      // temporary git fixture writes the real repository's index instead, and the
      // commit that follows holds one file and deletes the rest.
      //
      // Expected behaviour: nothing a test runs against a fixture may touch the
      // surrounding repository, and a guard script pointed at a fixture must read
      // the fixture's files rather than the repository's.

      const PROSE = join(__dirname, '../../../scripts/lint-prose.mjs');

      /** Each guard, with a file only it objects to. */
      const GUARDS = [
        {
          name: 'comment line references',
          script: 'comment-line-refs',
          path: 'src/a.ts',
          violating: ' * 1. Training load (lines 62-130):\nexport const a = 1;\n',
        },
        {
          name: 'em dashes',
          script: 'em-dashes',
          path: 'src/b.ts',
          violating: '// a dash \u2014 here\nexport const b = 1;\n',
        },
        {
          name: 'Australian spelling',
          script: 'au-spelling',
          path: 'modules/veloqrs/rust/veloqrs/src/c.rs',
          violating: 'pub fn normalize_features() {}\n',
        },
      ] as const;

      const roots: string[] = [];

      function tempDir(prefix: string): string {
        const root = mkdtempSync(join(tmpdir(), prefix));
        roots.push(root);
        return root;
      }

      function write(root: string, path: string, contents: string): void {
        const full = join(root, path);
        mkdirSync(join(full, '..'), { recursive: true });
        writeFileSync(full, contents);
      }

      /**
       * A repository standing in for the one a hook would hand us. `files` seeds it,
       * so a guard that resolves this repository rather than the fixture it was
       * pointed at gives itself away.
       */
      function surroundingRepo(files: Record<string, string> = {}): {
        root: string;
        tracked: () => string;
      } {
        const root = tempDir('surrounding-');
        write(root, 'src/kept.ts', 'export const kept = 1;\n');
        write(root, 'src/also-kept.ts', 'export const also = 2;\n');
        for (const [path, contents] of Object.entries(files)) write(root, path, contents);
        initFixtureRepo(root);
        return { root, tracked: () => runGit(['ls-files'], root) };
      }

      /** The environment a gate sees when git runs the hook. */
      function hookEnv(repoRoot: string): NodeJS.ProcessEnv {
        return {
          ...gitFreeEnv(),
          GIT_DIR: join(repoRoot, '.git'),
          GIT_INDEX_FILE: join(repoRoot, '.git', 'index'),
          GIT_WORK_TREE: repoRoot,
        };
      }

      function runGuard(script: string, root: string, env: NodeJS.ProcessEnv) {
        // inherits-git-env: deliberate. The environment is this suite's subject: it
        // hands each guard a `GIT_DIR` and `GIT_INDEX_FILE` pointing somewhere else
        // and asks what the guard then reports.
        const result = execFileSync('node', [PROSE, '--rule', script, '--root', root], {
          cwd: process.cwd(),
          env,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          // A guard that fails exits 1, which execFileSync would throw on.
        });
        return result;
      }

      function guardStatus(script: string, root: string, env: NodeJS.ProcessEnv): number {
        try {
          runGuard(script, root, env);
          return 0;
        } catch (e) {
          return (e as { status?: number }).status ?? -1;
        }
      }

      afterAll(() => {
        for (const root of roots) rmSync(root, { recursive: true, force: true });
      });

      describe('a lint guard run from inside the hook', () => {
        it('builds its fixture without touching the surrounding index', () => {
          const surrounding = surroundingRepo();
          const before = surrounding.tracked();

          const fixture = tempDir('fixture-');
          write(fixture, 'src/f.ts', 'export const f = 1;\n');
          const saved = process.env;
          process.env = hookEnv(surrounding.root);
          try {
            initFixtureRepo(fixture);
          } finally {
            process.env = saved;
          }

          expect(surrounding.tracked()).toBe(before);
        });

        it.each(GUARDS)('$name passes a clean fixture beside a dirty repository', (guard) => {
          const surrounding = surroundingRepo({ [guard.path]: guard.violating });
          const clean = tempDir('clean-');
          write(clean, 'src/ok.ts', 'export const ok = 1;\n');
          initFixtureRepo(clean);

          expect(guardStatus(guard.script, clean, hookEnv(surrounding.root))).toBe(0);
        });

        it.each(GUARDS)('$name fails a dirty fixture beside a clean repository', (guard) => {
          const surrounding = surroundingRepo();
          const dirty = tempDir('dirty-');
          write(dirty, guard.path, guard.violating);
          initFixtureRepo(dirty);

          expect(guardStatus(guard.script, dirty, hookEnv(surrounding.root))).toBe(1);
        });
      });
    });
  });

  describe('serviceNameGuard', () => {
    /**
     * Scenario: the data service writes its own name in lower case, and copy in the
     * locales, the website and the store listings drifted to a capital first letter,
     * including at the start of a sentence.
     *
     * Expected behaviour: the guard fails on any mixed-case spelling of the name in
     * a tracked file and names the line. The lower-case name, the all-capitals
     * section label and URLs pass.
     */

    // Assembled so this file does not hold the spelling it tests for.

    afterAll(() => {
      for (const root of roots) rmSync(root, { recursive: true, force: true });
    });

    it('fails on a capitalised name in a locale and names the line', () => {
      const root = fixtureServiceNameGuard({
        'src/i18n/locales/xx.json': `{\n  "login": {\n    "subtitle": "Join ${CAPITALISED}"\n  }\n}\n`,
      });

      const { status, output } = runGuardServiceNameGuard(root);

      expect(status).toBe(1);
      expect(output).toContain('src/i18n/locales/xx.json:3');
    });

    it('fails at the start of a sentence too, in store copy and the website', () => {
      const root = fixtureServiceNameGuard({
        'config/fastlane/metadata/ios/xx/subtitle.txt': `${CAPITALISED} pocket viewer\n`,
        'docs/index.html': `<p>Fine.</p>\n<p>${CAPITALISED} holds the data.</p>\n`,
      });

      const { status, output } = runGuardServiceNameGuard(root);

      expect(status).toBe(1);
      expect(output).toContain('config/fastlane/metadata/ios/xx/subtitle.txt:1');
      expect(output).toContain('docs/index.html:2');
    });

    it('fails on any other mixed-case spelling', () => {
      const root = fixtureServiceNameGuard({
        'docs/notes.txt': `${['Intervals', 'ICU'].join('.')}\n`,
      });

      expect(runGuardServiceNameGuard(root).status).toBe(1);
    });

    it('passes the lower-case name, the all-capitals label and a URL', () => {
      const root = fixtureServiceNameGuard({
        'src/i18n/locales/xx.json': '{ "subtitle": "Join intervals.icu" }\n',
        'src/app/about.tsx': '<Text>INTERVALS.ICU</Text>\n',
        'docs/index.html': '<a href="https://intervals.icu/settings">intervals.icu settings</a>\n',
      });

      const { status, output } = runGuardServiceNameGuard(root);

      expect(output).toBe(
        'Service name guard: written in lower case throughout the tracked tree.\n'
      );
      expect(status).toBe(0);
    });
  });
});

describe('guardsRefuseAnEmptyCorpus', () => {
  /**
   * Scenario: a guard that cannot see its subject answers as though the subject
   * were present and empty. Four went that way in one day: two listing guards
   * under a foreign index each reported nothing over its ceiling and exited 0,
   * and two spawns that never started exited 1 having printed nothing, because a
   * `spawnSync` that fails to start answers a null status with the reason in
   * `error` and inheriting stdio prints nothing when there is no child.
   *
   * Expected behaviour: a zero and a silence are different answers. A guard whose
   * listing is empty refuses and says it read nothing, and a spawn reports why it
   * did not start before it exits on a status it never got.
   */

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  /**
   * A checkout that tracks nothing the guard reads. `git init` with the files
   * left unstaged, so the listing comes back empty rather than the filter
   * emptying it: a fixture tracking only its own test data is a legitimate zero.
   */

  /** Every guard that judges a corpus it lists out of the index. */

  describe.each(LISTING_GUARDS)('%s', (script) => {
    it('refuses a listing it read nothing from, rather than reporting a clean tree', () => {
      const { code, out } = runGuardGuardsRefuseAnEmptyCorpus(script, emptyCheckout());

      expect(code).toBe(1);
      expect(out).toMatch(/read nothing/i);
    });
  });

  /**
   * The idiom, reproduced rather than asserted from memory: a command that is not
   * there answers a null status, and `status ?? 1` turns that into a bare 1.
   */

  describe('a spawn that never starts', () => {
    it('answers a null status with the reason in error', () => {
      const run = spawnSync(join(tmpdir(), 'definitely-not-here-veloq.sh'), [], {
        env: gitFreeEnv(),
        stdio: 'pipe',
      });

      expect(run.status).toBeNull();
      expect(run.error).toBeDefined();
    });

    it('is reported by every script that exits on a spawn status', () => {
      const offenders: string[] = [];
      for (const name of readdirSync(SCRIPTS)) {
        if (!/\.(mjs|ts)$/.test(name)) continue;
        const source = readFileSync(join(SCRIPTS, name), 'utf8');
        const spawns = [...source.matchAll(/(?:const|let)\s+(\w+)\s*=\s*spawnSync\(/g)];
        for (const [, binding] of spawns) {
          const usesStatus = new RegExp(`\\b${binding}\\.status\\b`).test(source);
          const checksError = new RegExp(`\\b${binding}\\.error\\b`).test(source);
          if (usesStatus && !checksError) offenders.push(`${name}: ${binding}`);
        }
      }

      expect(offenders).toEqual([]);
    });

    it('is something this guard can still find, or it is testing nothing', () => {
      const spawning = readdirSync(SCRIPTS).filter(
        (name) =>
          /\.(mjs|ts)$/.test(name) &&
          /=\s*spawnSync\(/.test(readFileSync(join(SCRIPTS, name), 'utf8'))
      );

      expect(spawning.length).toBeGreaterThan(2);
    });
  });

  /** The directory has to exist for the sweep above to mean anything. */

  it('sweeps a scripts directory that is there', () => {
    mkdirSync(SCRIPTS, { recursive: true });
    expect(readdirSync(SCRIPTS).length).toBeGreaterThan(20);
  });
});
