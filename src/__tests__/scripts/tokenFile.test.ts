/**
 * Scenario: the design token file is the one hand-edited source of the app's colours, type,
 * spacing and motion, kept in the open design token format so a design tool can read the same
 * file. Every generated table is rendered from it.
 *
 * Expected behaviour: the committed file is well-formed in that format, and rendering it gives
 * byte for byte the committed generated files, so a format change can never move a colour.
 */

import * as fs from 'fs';
import * as path from 'path';

import type { RoleMap } from '@/../scripts/lib/colourTokens';
import { renderOutputs } from '@/../scripts/lib/tokenOutputs';
import { legacyTokenFile, type DesignTokens } from '@/theme/tokenFile';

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
    expect(Object.keys(outputs)).toHaveLength(5);
  });
});
