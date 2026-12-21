import { type RoleMap, type TokenFile, renderCss } from '@/../scripts/lib/colourTokens';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { OUT_CSS, renderOutputs } from '../../../scripts/lib/tokenOutputs';
import { legacyTokenFile, type DesignTokens } from '../../theme/tokenFile';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = resolve(__dirname, '../../..');

const file = {
  color: { themes: [{ id: 'light' }], tokens: [{ name: 'ink', value: { light: '#111111' } }] },
  web: {
    type: [{ name: 'body', fontSize: '14px', lineHeight: '20px', fontWeight: 400 }],
    size: [{ name: 'row', value: '32px' }],
    radius: [{ name: 'md', value: '6px' }],
    space: [{ name: 'md', value: '16px' }],
    layout: [{ name: 'sidebar', value: '232px' }],
    breakpoint: [{ name: 'md', value: '900px' }],
    numerals: 'tabular-nums',
  },
} as unknown as TokenFile;

const REPO = path.resolve(__dirname, '../../..');

const readJson = <T>(rel: string): T =>
  JSON.parse(fs.readFileSync(path.join(REPO, rel), 'utf-8')) as T;

const tokens = readJson<DesignTokens>('src/theme/tokens.json');

interface Leaf {
  path: string[];
  type: string | undefined;
  description: string | undefined;
  value: unknown;
}

function leaves(node: Record<string, unknown>, at: string[], type?: string): Leaf[] {
  if (typeof node !== 'object' || node === null) return [];
  const own = typeof node.$type === 'string' ? node.$type : type;
  if ('$value' in node) {
    return [
      {
        path: at,
        type: own,
        description: typeof node.$description === 'string' ? node.$description : undefined,
        value: node.$value,
      },
    ];
  }
  return Object.entries(node)
    .filter(([key]) => !key.startsWith('$'))
    .flatMap(([key, child]) => leaves(child as Record<string, unknown>, [...at, key], own));
}

const sets = Object.keys(tokens).filter((key) => !key.startsWith('$'));

const all = sets.flatMap((set) =>
  leaves((tokens as unknown as Record<string, Record<string, unknown>>)[set] ?? {}, [set])
);

describe('connectWebTokens', () => {
  /**
   * Scenario: the connect page reads a desktop scale from the token file, not the phone's type roles.
   *
   * Expected behaviour: `renderCss` emits each `web` entry as a `--web-*` custom property.
   */

  it('emits the desktop scale as --web-* custom properties, each pixel length in rem', () => {
    const css = renderCss(
      file,
      { light: { ink: '#111111' }, dark: {} },
      { light: {}, dark: {} },
      []
    );

    expect(css).toContain('--web-type-body-size: 0.875rem;');
    expect(css).toContain('--web-type-body-line: 1.25rem;');
    expect(css).toContain('--web-type-body-weight: 400;');
    expect(css).toContain('--web-size-row: 2rem;');
    expect(css).toContain('--web-radius-md: 0.375rem;');
    expect(css).toContain('--web-space-md: 1rem;');
    expect(css).toContain('--web-layout-sidebar: 14.5rem;');
    expect(css).toContain('--web-breakpoint-md: 56.25rem;');
    expect(css).toContain('--web-numerals: tabular-nums;');
  });

  it('passes a length that is not in pixels through unchanged', () => {
    const pill = {
      ...file,
      web: { ...file.web, radius: [{ name: 'full', value: '9999rem' }] },
    } as unknown as TokenFile;
    const css = renderCss(
      pill,
      { light: { ink: '#111111' }, dark: {} },
      { light: {}, dark: {} },
      []
    );

    expect(css).toContain('--web-radius-full: 9999rem;');
  });

  describe('the web type scale and the faces the page loads', () => {
    const readJson = (rel: string) => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
    const css = renderOutputs(
      legacyTokenFile(readJson('src/theme/tokens.json')),
      readJson('src/theme/colourRoles.json')
    )[OUT_CSS];

    it('gives the data table a dense row token the stylesheet reads', () => {
      expect(css).toContain('--web-size-row-dense: 1.75rem;');
    });

    it('loads a face at every weight the web type scale names', () => {
      const loaded = [...css.matchAll(/@font-face \{[^}]*font-weight: (\d+);/g)].map((m) =>
        Number(m[1])
      );
      const named = [...css.matchAll(/--web-type-[A-Za-z]+-weight: (\d+);/g)].map((m) =>
        Number(m[1])
      );

      expect(named.length).toBeGreaterThan(0);
      expect(named.filter((weight) => !loaded.includes(weight))).toEqual([]);
    });

    it('names each face as the WOFF2 file the build writes from the TrueType source', () => {
      const faces = [...css.matchAll(/src: url\('([^']+)'\) format\('([^']+)'\);/g)];

      expect(faces).toHaveLength(3);
      for (const [, url, format] of faces) {
        expect(url.endsWith('.woff2')).toBe(true);
        expect(format).toBe('woff2');
      }
    });
  });
});

describe('tokenFile', () => {
  /**
   * Scenario: the design token file is the one hand-edited source of the app's colours, type,
   * spacing and motion, kept in the open design token format so a design tool can read the same
   * file. Every generated table is rendered from it.
   *
   * Expected behaviour: the committed file is well-formed in that format, and rendering it gives
   * byte for byte the committed generated files, so a format change can never move a colour.
   */

  describe('the design token file', () => {
    it('holds the core, light and dark sets and nothing else', () => {
      expect(sets.sort()).toEqual(['core', 'dark', 'light']);
    });

    it('gives every token a value and a type', () => {
      const untyped = all.filter((leaf) => leaf.type === undefined).map((l) => l.path.join('.'));
      expect(untyped).toEqual([]);
      expect(all.length).toBeGreaterThan(0);
    });

    it('keeps a usage note on every core and light token', () => {
      const bare = all
        .filter((leaf) => leaf.path[0] !== 'dark' && !leaf.description)
        .map((leaf) => leaf.path.join('.'));
      expect(bare).toEqual([]);
    });

    it('resolves every reference to a token in the same theme', () => {
      const names = (set: string) =>
        new Set(all.filter((l) => l.path[0] === set).map((l) => l.path.slice(1).join('.')));
      const broken: string[] = [];
      for (const leaf of all) {
        const strings =
          typeof leaf.value === 'object' && leaf.value !== null
            ? Object.values(leaf.value).filter((v): v is string => typeof v === 'string')
            : typeof leaf.value === 'string'
              ? [leaf.value]
              : [];
        for (const match of strings.flatMap((v) => [...v.matchAll(/^\{([^}]+)\}$/g)])) {
          const target = match[1];
          const reachable = names(leaf.path[0]).has(target) || names('core').has(target);
          if (!reachable) broken.push(`${leaf.path.join('.')} -> {${target}}`);
        }
      }
      expect(broken).toEqual([]);
    });

    it('gives light and dark the same colour tokens', () => {
      const colours = (set: string) =>
        all.filter((l) => l.path[0] === set).map((l) => l.path.slice(1).join('.'));
      expect(colours('dark')).toEqual(colours('light'));
    });
  });

  describe('the generated tables', () => {
    it('are exactly what the token file renders', () => {
      const roles = readJson<RoleMap>('src/theme/colourRoles.json');
      const outputs = renderOutputs(legacyTokenFile(tokens), roles);
      const stale = Object.entries(outputs)
        .filter(([rel, text]) => fs.readFileSync(path.join(REPO, rel), 'utf-8') !== text)
        .map(([rel]) => rel);
      expect(stale).toEqual([]);
      expect(Object.keys(outputs)).toHaveLength(6);
    });
  });
});
