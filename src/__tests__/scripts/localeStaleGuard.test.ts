import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runGit } from '../__shared__/gitFixture';
import { removeTrees, runScript, writeTree } from '../__shared__/scriptFixture';

const ROOT = resolve(__dirname, '../../..');
const GUARD = resolve(ROOT, 'scripts/lint-locale-stale.mjs');
const LOCALES = 'src/i18n/locales';

const bundle = (value: Record<string, string>) => `${JSON.stringify(value, null, 2)}\n`;

/** A repository with one base commit of the bundles, each overridden as given. */
function baseTree(overrides: Record<string, Record<string, string>> = {}) {
  const bundles: Record<string, Record<string, string>> = {
    'en-GB': { greet: 'Hello', farewell: 'Goodbye' },
    'de-DE': { greet: 'Hallo', farewell: 'Auf Wiedersehen' },
    fr: { greet: 'Bonjour' },
    es: { greet: 'Hola', farewell: 'Adiós' },
    'es-419': { farewell: 'Chao' },
    ...overrides,
  };
  const files = Object.fromEntries(
    Object.entries(bundles).map(([name, value]) => [`${LOCALES}/${name}.json`, bundle(value)])
  );
  const root = writeTree(files);
  runGit(['commit', '-q', '-m', 'base'], root);
  return root;
}

/** Writes `files` over the tree and stages them, for the change the guard judges. */
function stage(root: string, files: Record<string, Record<string, string>>): void {
  for (const [name, value] of Object.entries(files)) {
    writeFileSync(`${root}/${LOCALES}/${name}.json`, bundle(value));
  }
  runGit(['add', '-A'], root);
}

function guard(root: string, ...args: string[]) {
  return runScript(GUARD, ['--root', root, ...args]);
}

afterAll(() => removeTrees());

describe('locale strings left behind by their English', () => {
  /**
   * Scenario: a commit rewords the English greeting and leaves the German and French greetings
   * alone, so both still say what the English used to say.
   * Expected behaviour: the guard refuses the change and names each locale that did not follow.
   */
  it('refuses an English change the locale did not follow in the same change', () => {
    const root = baseTree();
    stage(root, { 'en-GB': { greet: 'Hi there', farewell: 'Goodbye' } });

    const run = guard(root);

    expect(run.status).toBe(1);
    expect(run.output).toContain('de-DE: greet was translated from an earlier en-GB text');
    expect(run.output).toContain('fr: greet was translated from an earlier en-GB text');
    expect(run.output).not.toContain('farewell');
  });

  it('passes an English change that the locale follows in the same change', () => {
    const root = baseTree();
    stage(root, {
      'en-GB': { greet: 'Hi there', farewell: 'Goodbye' },
      'de-DE': { greet: 'Hallo zusammen', farewell: 'Auf Wiedersehen' },
      fr: { greet: 'Salut' },
      es: { greet: 'Hola a todos', farewell: 'Adiós' },
    });

    expect(guard(root).status).toBe(0);
  });

  it('does not list an English key the locale does not hold', () => {
    const root = baseTree();
    stage(root, { 'en-GB': { greet: 'Hello', farewell: 'See you' } });

    // fr holds no farewell, so it has nothing to go stale; de-DE holds one that did.
    const run = guard(root);

    expect(run.output).toContain('de-DE: farewell');
    expect(run.output).not.toContain('fr: farewell');
  });

  /**
   * Scenario: a regional variant overrides its base, and the base changes.
   * Expected behaviour: the variant is judged against its base, not against en-GB.
   */
  it('judges a regional variant against the base it overrides', () => {
    const root = baseTree();
    stage(root, { es: { greet: 'Hola', farewell: 'Hasta luego' } });

    const run = guard(root);

    expect(run.status).toBe(1);
    expect(run.output).toContain('es-419: farewell was translated from an earlier es text');
    expect(run.output).not.toContain('es-419: greet');
  });

  it('passes a change that touches no English', () => {
    const root = baseTree();
    stage(root, { 'de-DE': { greet: 'Servus', farewell: 'Auf Wiedersehen' } });

    expect(guard(root).status).toBe(0);
  });

  /**
   * Scenario: a change already landed, judged by its revisions.
   * Expected behaviour: with --from and --to the guard judges the commits between them.
   */
  it('judges a landed range with --from and --to', () => {
    const root = baseTree();
    const base = runGit(['rev-parse', 'HEAD'], root).trim();
    stage(root, { 'en-GB': { greet: 'Hi there', farewell: 'Goodbye' } });
    runGit(['commit', '-q', '-m', 'reword greeting'], root);
    const landed = runGit(['rev-parse', 'HEAD'], root).trim();

    const run = guard(root, '--from', base, '--to', landed);

    expect(run.status).toBe(1);
    expect(run.output).toContain('de-DE: greet');
  });
});
