/**
 * Scenario: a dependency update or a new feature starts a request to a host the privacy page
 * does not name, and every other gate passes.
 *
 * Expected behaviour: a request host literal missing from config/egress-hosts.json, a listed
 * host the source no longer uses, and a listed host missing from one language table of the
 * privacy page are each refused with the host. A merged release manifest naming a component
 * outside the accepted list is refused by name.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv, initFixtureRepo } from '../__shared__/gitFixture';

const RULE_SCRIPT = join(__dirname, '../../../scripts/lint-source-rules.mjs');
const MANIFEST_SCRIPT = join(__dirname, '../../../scripts/check-release-manifest.mjs');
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
});

describe('release manifest check', () => {
  const manifest = (components: string[]) =>
    `<manifest><application>${components
      .map((name) => `<service android:name="${name}"/>`)
      .join('')}</application></manifest>`;

  function check(components: string[], accepted: string[]) {
    const dir = mkdtempSync(join(tmpdir(), 'egress-manifest-'));
    roots.push(dir);
    writeFileSync(join(dir, 'AndroidManifest.xml'), manifest(components));
    writeFileSync(join(dir, 'accepted.json'), JSON.stringify({ androidComponents: accepted }));
    return run(MANIFEST_SCRIPT, [
      join(dir, 'AndroidManifest.xml'),
      '--accepted',
      join(dir, 'accepted.json'),
    ]);
  }

  it('accepts components on the list', () => {
    expect(check(['com.fixture.Push'], ['com.fixture.Push']).status).toBe(0);
  });

  it('refuses a component the list does not name', () => {
    const { status, output } = check(
      [
        'com.fixture.Push',
        'com.google.android.datatransport.runtime.backends.TransportBackendDiscovery',
      ],
      ['com.fixture.Push']
    );
    expect(status).toBe(1);
    expect(output).toContain('TransportBackendDiscovery');
  });

  it('refuses an accepted entry the manifest no longer carries', () => {
    const { status, output } = check(['com.fixture.Push'], ['com.fixture.Push', 'com.fixture.Old']);
    expect(status).toBe(1);
    expect(output).toContain('com.fixture.Old');
  });
});
