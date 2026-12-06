/**
 * Scenario: a shared component is added to the UI barrel and nobody draws its states in the
 * gallery, so the design discussion has no picture of it.
 *
 * Expected behaviour: the coverage check names every PascalCase value export with neither an entry
 * whose id is its kebab-case name nor an exemption, and the guard run by `npm run audit` holds the repository's own tree to it.
 */
import { execFileSync } from 'child_process';
import * as path from 'path';

const REPO = path.resolve(__dirname, '../../..');

/** The module is ESM, which Jest does not load, so each call runs in its own process. */
function call<T>(fn: string, ...args: unknown[]): T {
  const program = `import * as lib from ${JSON.stringify(
    path.join(REPO, 'scripts/lib/galleryCoverage.mjs')
  )};
    process.stdout.write(JSON.stringify(lib[${JSON.stringify(fn)}](...${JSON.stringify(args)})));`;
  return JSON.parse(
    execFileSync('node', ['--input-type=module', '-e', program], { encoding: 'utf8' })
  );
}

const INDEX = `
export { Card } from './Card';
export type { CardProps } from './Card';
export { Button, ToggleButton, chipFrame, type ButtonGlyph } from './Button';
export { useLargeText } from './useLargeText';
export { BADGE_TONES, Badge } from './Badge';
// export { Hidden } from './Hidden';
`;
const REGISTRY = `
  { id: 'card', title: 'Card' },
  { id: 'button', title: 'Button' },
`;

describe('gallery coverage', () => {
  it('turns a component name into its entry id', () => {
    expect(call('kebab', 'Card')).toBe('card');
    expect(call('kebab', 'CardHeader')).toBe('card-header');
    expect(call('kebab', 'NavRow')).toBe('nav-row');
  });

  it('reads only PascalCase value exports, never types, hooks, constants or comments', () => {
    expect(call('barrelComponents', INDEX)).toEqual(['Badge', 'Button', 'Card', 'ToggleButton']);
  });

  it('names an export with neither an entry nor an exemption', () => {
    const problems = call<string[]>('coverageProblems', INDEX, REGISTRY, {});
    expect(problems).toEqual([
      expect.stringContaining('Badge'),
      expect.stringContaining('ToggleButton'),
    ]);
  });

  it('accepts an exemption, and refuses a stale or redundant one', () => {
    expect(call('coverageProblems', INDEX, REGISTRY, { Badge: 'x', ToggleButton: 'y' })).toEqual(
      []
    );
    const stale = call<string[]>('coverageProblems', INDEX, REGISTRY, {
      Badge: 'x',
      ToggleButton: 'y',
      Card: 'z',
      Gone: 'w',
    });
    expect(stale).toEqual([
      expect.stringContaining('Card has a gallery entry'),
      expect.stringContaining('Gone is on the exemption list'),
    ]);
  });
});
