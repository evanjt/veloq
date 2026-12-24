/**
 * Scenario: two branches each add a link method, so each changes the same
 * lines of the method table, the page schema and the bindings, and a text merge
 * of them is a conflict whose right answer is the generator's output.
 *
 * Expected behaviour: with the drivers installed, the merge completes with no
 * conflict in any of the three files.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { gitFreeEnv, runGit } from '../__shared__/gitFixture';
import { fileText } from '../__shared__/scriptFixture';

const REPO = resolve(__dirname, '../../..');
const GENERATED = [
  'web/connect/methods.json',
  'modules/veloqrs/rust/veloqrs/examples/link/vectors.json',
  'web/connect/schema.d.ts',
  'web/connect/schema.json',
  'modules/veloqrs/src/generated/veloqrs.ts',
  'modules/veloqrs/src/generated/veloqrs-ffi.ts',
  'modules/veloqrs/cpp/generated/veloqrs.cpp',
];

const boxes: string[] = [];
afterAll(() => {
  for (const box of boxes) rmSync(box, { recursive: true, force: true });
});

function table(...methods: string[]): string {
  return `${['// head', ...methods, '// tail'].join('\n')}\n`;
}

function writeAll(root: string, text: string, files: string[] = GENERATED) {
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
}

describe('regenerating the link files at a landing', () => {
  const LIB = join(REPO, 'scripts/lib/regenerate-link-files.sh');
  // The list the landing stages is the library's own, so a file added there is tested here too.
  const LISTED = spawnSync(
    'bash',
    ['-c', `. "${LIB}"; printf '%s\\n' "\${GENERATED_LINK_FILES[@]}"`],
    { env: gitFreeEnv(), encoding: 'utf8' }
  )
    .stdout.trim()
    .split('\n');

  /** A repository whose generator writes `outputs`, with `listed` committed as the base. */
  function landingRoot(outputs: string[], listed: string[]) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'regenerated-landing-')));
    boxes.push(root);
    const git = (...args: string[]) => runGit(args, root);
    runGit(['init', '-q', '-b', 'main'], root);
    mkdirSync(join(root, 'scripts'), { recursive: true });
    writeFileSync(
      join(root, 'scripts/regenerate-link-files.mjs'),
      [
        "import { mkdirSync, writeFileSync } from 'node:fs';",
        `for (const f of ${JSON.stringify(outputs)}) {`,
        "  mkdirSync(f.slice(0, f.lastIndexOf('/')), { recursive: true });",
        "  writeFileSync(f, 'alpha\\nbeta\\n');",
        '}',
        '',
      ].join('\n')
    );
    writeAll(root, table('alpha'), listed);
    git('add', '-A');
    git('commit', '-qm', 'base');
    return { root, git, base: git('rev-parse', 'HEAD').trim() };
  }

  const regenerate = (root: string, base: string) =>
    spawnSync(
      'bash',
      ['-c', `. "${LIB}"; LANDING="${root}"; TARGET=main; regenerate_link_files "${base}"`],
      { cwd: root, env: gitFreeEnv(), encoding: 'utf8' }
    );

  it('commits the generator output when the merged files equal the base', () => {
    const { root, git, base } = landingRoot(LISTED, LISTED);

    const landed = regenerate(root, base);

    expect(landed.status).toBe(0);
    expect(git('rev-parse', 'HEAD').trim()).not.toBe(base);
    expect(fileText(join(root, 'web/connect/methods.json'))).toContain('beta');
    expect(git('status', '--porcelain').trim()).toBe('');
  });
});
