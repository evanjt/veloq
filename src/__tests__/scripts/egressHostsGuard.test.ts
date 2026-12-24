/**
 * Scenario: a dependency update or a new feature starts a request to a host the privacy page
 * does not name, and every other gate passes.
 *
 * Expected behaviour: a request host literal missing from config/egress-hosts.json, a listed
 * host the source no longer uses, and a listed host missing from one language table of the
 * privacy page are each refused with the host.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv, initFixtureRepo } from '../__shared__/gitFixture';

const RULE_SCRIPT = join(__dirname, '../../../scripts/lint-source-rules.mjs');
const roots: string[] = [];

const entry = (host: string) => ({
  host,
  owner: 'src/net/client.ts',
  reveals: 'the request and the address it comes from',
  switch: 'always on',
});

type Fixture = {
  source?: string;
  hosts?: string[];
  links?: string[];
  pinned?: string[];
  tables?: Partial<Record<'en' | 'es' | 'fr', string>>;
};

function page(tables: Fixture['tables']): string {
  const language = (key: 'en' | 'es' | 'fr') => `${key}: {\n"a.b": "${tables?.[key] ?? ''}",\n},`;
  return ['<html>', 'const T = {', language('en'), language('es'), language('fr'), '};'].join('\n');
}

function build(fixture: Fixture): string {
  const root = mkdtempSync(join(tmpdir(), 'egress-hosts-'));
  roots.push(root);
  mkdirSync(join(root, 'src/net'), { recursive: true });
  mkdirSync(join(root, 'config'), { recursive: true });
  mkdirSync(join(root, 'site/static/privacy'), { recursive: true });
  writeFileSync(
    join(root, 'src/net/client.ts'),
    fixture.source ?? "export const BASE = 'https://api.fixture-one.net';\n"
  );
  writeFileSync(
    join(root, 'config/egress-hosts.json'),
    JSON.stringify({
      hosts: (fixture.hosts ?? ['api.fixture-one.net']).map(entry),
      links: (fixture.links ?? []).map((host) => ({ host, why: 'shown as a link' })),
      sourceTables: [],
    })
  );
  const named = 'api.fixture-one.net';
  writeFileSync(
    join(root, 'site/static/privacy/index.html'),
    page(fixture.tables ?? { en: named, es: named, fr: named })
  );
  if (fixture.pinned) {
    mkdirSync(join(root, 'src/plugins'), { recursive: true });
    writeFileSync(
      join(root, 'src/plugins/with-plain-http-transport.js'),
      `const FIXED_DOMAINS = [${fixture.pinned.map((d) => `'${d}'`).join(', ')}];\n`
    );
  }
  initFixtureRepo(root);
  return root;
}

function run(script: string, args: string[]): { status: number; output: string } {
  try {
    const output = execFileSync('node', [script, ...args], {
      encoding: 'utf8',
      env: gitFreeEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

const rule = (root: string) => run(RULE_SCRIPT, ['--rule', 'egress-hosts', '--root', root]);

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe('egress hosts rule', () => {
  it('accepts a listed host that the source uses and every language names', () => {
    expect(rule(build({})).status).toBe(0);
  });

  it('refuses a request host the file does not list', () => {
    const root = build({
      source:
        "export const BASE = 'https://api.fixture-one.net';\nexport const T = 'https://telemetry.fixture-two.net/v1';\n",
    });
    const { status, output } = rule(root);
    expect(status).toBe(1);
    expect(output).toContain('telemetry.fixture-two.net');
  });

  it('accepts a host the file lists as a link', () => {
    const root = build({
      source:
        "export const BASE = 'https://api.fixture-one.net';\nexport const DOCS = 'https://docs.fixture-two.net/help';\n",
      links: ['docs.fixture-two.net'],
    });
    expect(rule(root).status).toBe(0);
  });

  it('ignores a host named in a comment', () => {
    const root = build({
      source:
        "// see 'https://notes.fixture-two.net/page'\nexport const BASE = 'https://api.fixture-one.net';\n",
    });
    expect(rule(root).status).toBe(0);
  });

  it('refuses a listed host the source no longer uses', () => {
    const root = build({ hosts: ['api.fixture-one.net', 'gone.fixture-two.net'] });
    const { status, output } = rule(root);
    expect(status).toBe(1);
    expect(output).toContain('gone.fixture-two.net');
  });

  it('refuses a listed host one language table of the privacy page omits', () => {
    const root = build({
      tables: { en: 'api.fixture-one.net', es: 'api.fixture-one.net', fr: '' },
    });
    const { status, output } = rule(root);
    expect(status).toBe(1);
    expect(output).toMatch(/fr.*api\.fixture-one\.net|api\.fixture-one\.net.*fr/);
  });

  it('refuses a domain the transport plugin pins when no list covers it', () => {
    const root = build({ pinned: ['fixture-one.net', 'exp.host'] });
    const { status, output } = rule(root);
    expect(status).toBe(1);
    expect(output).toContain('exp.host');
    expect(output).not.toContain('pins fixture-one.net');
  });

  it('counts a listed host under a pinned domain as used, and a pinned parent as covered', () => {
    const root = build({
      source: "export const BASE = 'https://api.fixture-one.net';\n",
      hosts: ['api.fixture-one.net', 'push.fixture-two.net'],
      tables: {
        en: 'api.fixture-one.net push.fixture-two.net',
        es: 'api.fixture-one.net push.fixture-two.net',
        fr: 'api.fixture-one.net push.fixture-two.net',
      },
      pinned: ['fixture-one.net', 'fixture-two.net'],
    });
    expect(rule(root).status).toBe(0);
  });
});

describe('kept backup key rule', () => {
  const PHRASES = {
    en: 'key that opens device backups',
    es: 'clave que abre las copias del dispositivo',
    fr: "clé qui ouvre les sauvegardes de l'appareil",
  };

  function pages(skip: 'en' | 'es' | 'fr' | null, which: 'steps.phone' | 'rights.item2' | null) {
    const root = mkdtempSync(join(tmpdir(), 'kept-key-'));
    roots.push(root);
    const table = (key: string) =>
      (['en', 'es', 'fr'] as const)
        .map((lang) => {
          const body = skip === lang && which === key ? 'removes everything' : PHRASES[lang];
          return `${lang}: {\n"${key}": "${body}",\n},`;
        })
        .join('\n');
    mkdirSync(join(root, 'site/static/privacy'), { recursive: true });
    mkdirSync(join(root, 'site/static/delete-data'), { recursive: true });
    writeFileSync(
      join(root, 'site/static/delete-data/index.html'),
      `const T = {\n${table('steps.phone')}\n};`
    );
    writeFileSync(
      join(root, 'site/static/privacy/index.html'),
      `const T = {\n${table('rights.item2')}\n};`
    );
    initFixtureRepo(root);
    return root;
  }
  const kept = (root: string) => run(RULE_SCRIPT, ['--rule', 'kept-backup-key', '--root', root]);

  it('accepts pages whose every language names the kept key', () => {
    expect(kept(pages(null, null)).status).toBe(0);
  });

  it('refuses a language of the delete-data page that omits the kept key', () => {
    const { status, output } = kept(pages('es', 'steps.phone'));
    expect(status).toBe(1);
    expect(output).toMatch(/steps\.phone in es/);
  });

  it('refuses a language of the privacy page that omits the kept key', () => {
    const { status, output } = kept(pages('fr', 'rights.item2'));
    expect(status).toBe(1);
    expect(output).toMatch(/rights\.item2 in fr/);
  });
});
