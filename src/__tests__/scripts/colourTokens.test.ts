import {
  checkColourRoles,
  renderAppColours,
  renderRustHeatPalettes,
  renderTypeScript,
  resolveColourTokens,
  roleColours,
  staleOutputs,
  type RoleMap,
  type TokenFile,
  renderCss,
} from '@/../scripts/lib/colourTokens';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { OUT_CSS, renderOutputs } from '../../../scripts/lib/tokenOutputs';
import { legacyTokenFile, type DesignTokens } from '../../theme/tokenFile';
import * as fs from 'fs';
import * as path from 'path';

const fixture = (tokens: TokenFile['color']['tokens']): TokenFile => ({
  color: { themes: [{ id: 'light' }, { id: 'dark' }], tokens },
});

const FILE = fixture([
  { name: 'ink-100', value: { light: '#eff1f4', dark: '#eff1f4' } },
  { name: 'ink-900', value: { light: '#171b22', dark: '#171b22' } },
  { name: 'text-body', value: { light: '{ink-900}', dark: '{ink-100}' } },
  { name: 'heat-1', value: { light: '#2d7bde', dark: '#2d7bde' } },
  { name: 'heat-2', value: { light: '#ddebff', dark: '#ddebff' } },
  { name: 'hover', value: { light: 'rgba(23,27,34,0.04)', dark: 'rgba(239, 241, 244, .06)' } },
  { name: 'later-1', value: { light: '#000', dark: '#fff' } },
]);

const STEPS = ['heat-1', 'heat-1', 'heat-2', 'heat-2', 'heat-2'];

const MAP: RoleMap = {
  keys: {
    textPrimary: { role: 'text-body', from: ['light', 'dark'] },
    tint: { role: 'hover' },
    oldCyan: { drop: 'no reader' },
  },
  reserved: { 'later-*': 'kept for a reader to come' },
};

const PALETTES = {
  light: { textPrimary: '#171B22', tint: 'rgba(0, 0, 0, 0.02)', oldCyan: '#06B6D4' },
  dark: { textPrimary: '#EFF1F4', tint: 'rgba(255, 255, 255, 0.05)' },
};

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

vaultDescribe('colourTokens', () => {
  /**
   * Scenario: the design system's token file is the one source of every colour,
   * and a generator writes it into the TypeScript palette, the native app colours
   * and the engine's heatmap palettes. A token with a gap, a palette key nobody
   * mapped, or a committed table edited by hand would each draw a colour nobody
   * chose.
   *
   * Expected behaviour: resolution refuses a gap, the outputs are exactly what
   * the token file says, and the check names every drift.
   */

  describe('resolving the token file', () => {
    it('follows aliases in each theme and writes one spelling', () => {
      const resolved = resolveColourTokens(FILE);

      expect(resolved.light['text-body']).toBe('#171B22');
      expect(resolved.dark['text-body']).toBe('#EFF1F4');
      expect(resolved.light['later-1']).toBe('#000000');
      expect(resolved.dark.hover).toBe('rgba(239, 241, 244, 0.06)');
    });

    it('refuses a token with no dark value, naming it', () => {
      const gap = fixture([{ name: 'record', value: { light: '#c1121f' } }]);
      expect(() => resolveColourTokens(gap)).toThrow('token record has no dark value');
    });

    it('refuses an alias whose target has no value in that theme', () => {
      const gap = fixture([
        { name: 'base', value: { light: '#ffffff' } },
        { name: 'surface', value: { light: '{base}', dark: '{base}' } },
      ]);
      expect(() => resolveColourTokens(gap)).toThrow('base has no dark value');
    });

    it('refuses an alias to nothing, a cycle and a value that is not a colour', () => {
      expect(() =>
        resolveColourTokens(fixture([{ name: 'a', value: { light: '{b}', dark: '#000' } }]))
      ).toThrow('aliases {b}, which is not a token');
      expect(() =>
        resolveColourTokens(
          fixture([
            { name: 'a', value: { light: '{b}', dark: '#000' } },
            { name: 'b', value: { light: '{a}', dark: '#000' } },
          ])
        )
      ).toThrow('cycle');
      expect(() =>
        resolveColourTokens(fixture([{ name: 'a', value: { light: 'teal', dark: '#000' } }]))
      ).toThrow('not a colour');
    });
  });

  describe('the generated outputs', () => {
    const resolved = resolveColourTokens(FILE);

    it('writes each base heatmap palette by class: none, five opaque steps, then the halo', () => {
      const rust = renderRustHeatPalettes(resolved, [
        { base: 'night', steps: STEPS },
        { base: 'aerial', steps: STEPS, halo: 'ink-900' },
      ]);
      expect(rust).toContain(
        [
          'pub(crate) const HEATMAP_NIGHT: [[u8; 4]; 7] = [',
          '    [0, 0, 0, 0],',
          '    [45, 123, 222, 255],',
          '    [45, 123, 222, 255],',
          '    [221, 235, 255, 255],',
          '    [221, 235, 255, 255],',
          '    [221, 235, 255, 255],',
          '    [0, 0, 0, 0],',
          '];',
        ].join('\n')
      );
      expect(rust).toContain('    [23, 27, 34, 255],\n];');
    });

    it('refuses a heatmap palette a tile cannot be drawn once for', () => {
      const render = (palette: { base: string; steps: string[]; halo?: string }) => () =>
        renderRustHeatPalettes(resolved, [palette]);
      expect(render({ base: 'night', steps: ['heat-1'] })).toThrow('1 steps, not 5');
      const veiled = resolveColourTokens(
        fixture([
          { name: 'veil', value: { light: 'rgba(0, 0, 0, 0.5)', dark: 'rgba(0, 0, 0, 0.5)' } },
        ])
      );
      expect(() =>
        renderRustHeatPalettes(veiled, [{ base: 'night', steps: Array(5).fill('veil') }])
      ).toThrow('opaque hex');
      expect(render({ base: 'night', steps: [...STEPS.slice(1), 'text-body'] })).toThrow(
        'text-body is #171B22 in light and #EFF1F4 in dark'
      );
      expect(render({ base: 'night', steps: STEPS, halo: 'gone' })).toThrow('gone is not a token');
    });

    it('writes the TypeScript tables the palette and the heatmap key read', () => {
      const ts = renderTypeScript(resolved, roleColours(resolved, MAP));

      expect(ts).toContain("    'text-body': '#171B22',");
      expect(ts).toContain("    'text-body': '#EFF1F4',");
      expect(ts).toContain("    textPrimary: '#171B22',");
      expect(ts).toContain("    textPrimary: '#EFF1F4',");
      expect(ts).not.toContain('tint:');
    });

    it('writes the native app colours from their tokens', () => {
      expect(JSON.parse(renderAppColours(resolved, { appColour: 'heat-1' }))).toEqual({
        appColour: '#2D7BDE',
      });
      expect(() => renderAppColours(resolved, { appColour: 'gone' })).toThrow('not a token');
    });
  });

  describe('checking the role map against the palette', () => {
    const resolved = resolveColourTokens(FILE);
    const readers = ['heat-1', 'heat-2'];

    it('passes a palette every key of which is mapped or dropped', () => {
      expect(checkColourRoles(FILE, resolved, MAP, PALETTES, readers)).toEqual([]);
    });

    it('names a palette key the map does not account for', () => {
      const palettes = { ...PALETTES, light: { ...PALETTES.light, chartTeal: '#0D9488' } };
      expect(checkColourRoles(FILE, resolved, MAP, palettes, readers)).toEqual([
        'colors key chartTeal is neither mapped to a role nor dropped',
      ]);
    });

    it('names a key that reads a role but carries another value', () => {
      const palettes = { ...PALETTES, dark: { ...PALETTES.dark, textPrimary: '#FAFAFA' } };
      expect(checkColourRoles(FILE, resolved, MAP, palettes, readers)).toEqual([
        'textPrimary in dark is #FAFAFA, not text-body #EFF1F4, so it was overridden',
      ]);
    });

    it('names a role nothing reads and nobody reserved', () => {
      const map = { ...MAP, reserved: {} };
      expect(checkColourRoles(FILE, resolved, map, PALETTES, readers)).toEqual([
        'role later-1 has no reader and is not reserved',
      ]);
    });

    it('names a role that is not a token, and a key listed that the palette lost', () => {
      const map: RoleMap = {
        ...MAP,
        keys: { ...MAP.keys, tint: { role: 'hover-old' }, gone: { drop: 'no reader' } },
      };
      expect(checkColourRoles(FILE, resolved, map, PALETTES, readers)).toEqual([
        'tint folds into hover-old, which is not a token',
        'the role map lists gone, which neither colors nor darkColors has',
        'role hover has no reader and is not reserved',
      ]);
    });

    it('names a key that reads an interface role under a name other than the role', () => {
      const map: RoleMap = {
        ...MAP,
        interface: ['text-body'],
        keys: {
          ...MAP.keys,
          textBody: { role: 'text-body', from: ['light', 'dark'] },
        },
      };
      const palettes = {
        light: { ...PALETTES.light, textBody: '#171B22' },
        dark: { ...PALETTES.dark, textBody: '#EFF1F4' },
      };
      expect(checkColourRoles(FILE, resolved, map, palettes, readers)).toEqual([
        'textPrimary reads the interface role text-body, which the palette names textBody',
      ]);
    });

    it('names an interface role key that keeps a hand value in a theme', () => {
      const map: RoleMap = {
        interface: ['text-body', 'hover'],
        keys: {
          textBody: { role: 'text-body', from: ['light'] },
          tint: { role: 'hover' },
          oldCyan: { drop: 'no reader' },
        },
        reserved: MAP.reserved,
      };
      const palettes = {
        light: { textBody: '#171B22', tint: 'rgba(0, 0, 0, 0.02)', oldCyan: '#06B6D4' },
        dark: { textBody: '#FAFAFA', tint: 'rgba(255, 255, 255, 0.05)' },
      };
      expect(checkColourRoles(FILE, resolved, map, palettes, readers)).toEqual([
        'textBody is the interface role text-body and reads it in light only, not in both themes',
      ]);
    });

    it('lets a key that has not folded yet keep its own name and value', () => {
      const map: RoleMap = { ...MAP, interface: ['hover'] };
      expect(checkColourRoles(FILE, resolved, map, PALETTES, readers)).toEqual([]);
    });

    it('names an interface role that is not a token', () => {
      const map: RoleMap = { ...MAP, interface: ['text-headline'] };
      expect(checkColourRoles(FILE, resolved, map, PALETTES, readers)).toEqual([
        'the interface role text-headline is not a token',
      ]);
    });

    it('names a reservation that matches nothing', () => {
      const map = { ...MAP, reserved: { ...MAP.reserved, 'sport-*': 'for later' } };
      expect(checkColourRoles(FILE, resolved, map, PALETTES, readers)).toEqual([
        'the reservation sport-* matches no token',
      ]);
    });
  });

  describe('the drift check', () => {
    const expected = {
      'src/theme/colourTokens.generated.ts': 'export const a = 1;\n',
      'src/theme/appColours.json': '{}\n',
    };

    it('passes outputs committed as generated', () => {
      expect(staleOutputs(expected, (path) => expected[path as keyof typeof expected])).toEqual([]);
    });

    it('names an output edited by hand and one never committed', () => {
      const committed: Record<string, string> = {
        'src/theme/colourTokens.generated.ts': 'export const a = 2;\n',
      };
      expect(staleOutputs(expected, (path) => committed[path] ?? null)).toEqual([
        'src/theme/colourTokens.generated.ts',
        'src/theme/appColours.json',
      ]);
    });
  });
});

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
