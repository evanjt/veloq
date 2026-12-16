/**
 * Scenario: a non-screen module sits under src/app, so expo-router registers
 * it as a route with no component.
 *
 * Expected behaviour: the guard fails a route file with no default export, and
 * accepts default exports, `+`-prefixed convention files and non-code files.
 */

import { fixture, removeFixtures, runRule } from '../__shared__/sourceRulesFixture';

afterAll(removeFixtures);

function runGuard(root: string): { status: number; output: string } {
  return runRule('route-default-exports', root);
}

const SCREEN = 'export default function Screen() { return null; }\n';

it('fails a module with only named exports', () => {
  const root = fixture({
    'src/app/about.tsx': SCREEN,
    'src/app/bootstrap.ts': 'export function start() {}\n',
  });

  const { status, output } = runGuard(root);

  expect(status).toBe(1);
  expect(output).toContain('src/app/bootstrap.ts');
  expect(output).not.toContain('about.tsx');
});

it('fails a nested route file with no default export', () => {
  const root = fixture({
    'src/app/section/[id].tsx': 'export const x = 1;\n',
    'src/app/about.tsx': SCREEN,
  });

  const { status, output } = runGuard(root);

  expect(status).toBe(1);
  expect(output).toContain('src/app/section/[id].tsx');
});

it('accepts default exports, re-exported defaults, convention files and non-code files', () => {
  const root = fixture({
    'src/app/about.tsx': SCREEN,
    'src/app/reexport.tsx': "export { Screen as default } from '@/x';\n",
    'src/app/+native-intent.ts': 'export function redirectSystemPath() {}\n',
    'src/app/notes.json': '{}\n',
  });

  expect(runGuard(root).status).toBe(0);
});
