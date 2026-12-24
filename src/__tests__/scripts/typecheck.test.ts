import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { fileText } from '../__shared__/scriptFixture';

const ROOT = resolve(__dirname, '../../..');

let root = '';

function write(path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = '';
});

// Scenario: the declaration output of the generated project is older in content than its
// source but newer by timestamp, and lacks a member the app reads.
// Expected behaviour: the script rebuilds that output from source, so the output gains the
// member and the root project is checked against it.
it('regenerates a generated declaration output that is newer by timestamp but stale', () => {
  root = mkdtempSync(join(tmpdir(), 'typecheck-'));
  cpSync(join(ROOT, 'scripts/typecheck.sh'), join(root, 'scripts/typecheck.sh'), {
    recursive: true,
  });
  write('scripts/generate-typed-routes.cjs', '');
  symlinkSync(join(ROOT, 'node_modules'), join(root, 'node_modules'));
  write(
    'tsconfig.json',
    JSON.stringify({
      compilerOptions: {
        strict: true,
        incremental: true,
        tsBuildInfoFile: '.tsbuildinfo',
        types: [],
      },
      include: ['src/**/*.ts'],
      references: [{ path: './tsconfig.generated.json' }],
    })
  );
  write(
    'tsconfig.generated.json',
    JSON.stringify({
      extends: './tsconfig.json',
      compilerOptions: {
        composite: true,
        emitDeclarationOnly: true,
        declaration: true,
        outDir: '.tsbuild/generated',
        tsBuildInfoFile: '.tsbuild/generated.tsbuildinfo',
      },
      include: ['gen/**/*.ts'],
    })
  );
  write('gen/api.ts', 'export interface Row { a: number; b: number }\n');
  write(
    'src/app.ts',
    "import type { Row } from '../gen/api';\nexport const f = (r: Row) => r.b;\n"
  );

  const run = () => spawnSync('sh', [join(root, 'scripts/typecheck.sh')], { encoding: 'utf8' });
  expect(run().status).toBe(0);

  const declaration = join(root, '.tsbuild/generated/gen/api.d.ts');
  writeFileSync(declaration, 'export interface Row { a: number }\n');
  const future = new Date(Date.now() + 60_000);
  utimesSync(declaration, future, future);

  expect(run().status).toBe(0);
  expect(fileText(declaration)).toContain('b: number');
});

// Scenario: a job's checkout sits under the veloqrs Rust crates with a web directory of its own,
// and the repository's tree holds a stray copy of the same. The type check reads the disk, so
// every TypeScript file under modules/ is in its set unless the project excludes it.
// Expected behaviour: the project's include and exclude sets, read with the compiler's own glob
// rules, keep the app's sources in and leave every checkout's web directory out.
it('leaves every checkout under the Rust crates out of the type check', () => {
  const app = 'modules/veloqrs/src/app.ts';
  const stray = 'modules/veloqrs/rust/scratch-checkout/web/detector.ts';
  const vendored = 'modules/veloqrs/rust/vendored-crate/web/viewer.ts';
  root = mkdtempSync(join(tmpdir(), 'typecheck-project-'));
  for (const file of [app, stray, vendored]) write(file, 'export const v = 1;\n');

  const project = JSON.parse(fileText(join(ROOT, 'tsconfig.json')));
  delete project.extends;
  delete project.references;
  const { fileNames } = ts.parseJsonConfigFileContent(project, ts.sys, root);
  const included = fileNames.map((file) => relative(root, file).split(sep).join('/'));

  expect(included).toContain(app);
  expect(included).not.toContain(stray);
  expect(included).not.toContain(vendored);
});
