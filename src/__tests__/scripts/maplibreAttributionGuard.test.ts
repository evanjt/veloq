/**
 * Scenario: the bundled map renderer is below the release that sanitises attribution text, and
 * a page constructs a map without turning the attribution control off.
 *
 * Expected behaviour: the guard refuses such a page, in the app's map folder and in Connect's
 * map folder alike, and lets everything through once the renderer is at a patched version in
 * either supported line.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv, initFixtureRepo } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/check-maplibre-attribution.mjs');
const roots: string[] = [];

type Fixture = { version: string; connectFiles?: Record<string, string> };

function build({ version, connectFiles = {} }: Fixture): string {
  const root = mkdtempSync(join(tmpdir(), 'maplibre-attribution-'));
  roots.push(root);
  mkdirSync(join(root, 'src/features/maps/assets'), { recursive: true });
  mkdirSync(join(root, 'web/connect/map'), { recursive: true });
  writeFileSync(
    join(root, 'src/features/maps/assets/maplibreRenderer.generated.ts'),
    `export const MAPLIBRE_GL_VERSION = '${version}';\n`
  );
  for (const [name, text] of Object.entries(connectFiles)) {
    writeFileSync(join(root, 'web/connect/map', name), text);
  }
  initFixtureRepo(root);
  return root;
}

function run(root: string): { status: number; output: string } {
  try {
    const output = execFileSync('node', [SCRIPT, '--root', root], {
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

const OMITS = {
  'Page.ts': 'export const map = new maplibregl.Map({ container: el, style: {} });\n',
};

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe('map attribution control guard', () => {
  it('refuses a Connect map page that leaves the control option out on a vulnerable renderer', () => {
    const { status, output } = run(build({ version: '5.19.0', connectFiles: OMITS }));
    expect(status).toBe(1);
    expect(output).toContain('web/connect/map/Page.ts');
  });

  it('accepts a Connect map page that turns the control off', () => {
    const files = {
      'Page.ts':
        'export const map = new maplibregl.Map({ container: el, attributionControl: false });\n',
    };
    expect(run(build({ version: '5.19.0', connectFiles: files })).status).toBe(0);
  });

  it('refuses a page that reaches the constructor through createMap without the option', () => {
    const files = { 'Page.ts': 'export const map = createMap({ container: el, style: {} });\n' };
    expect(run(build({ version: '5.19.0', connectFiles: files })).status).toBe(1);
  });

  it('leaves the constructor wrapper itself alone, since its callers carry the option', () => {
    const files = {
      'createMap.ts':
        'export function createMap(options) { return new maplibregl.Map(options); }\n',
    };
    expect(run(build({ version: '5.19.0', connectFiles: files })).status).toBe(0);
  });

  it.each(['5.24.1', '5.24.2', '5.30.0', '6.4.1', '6.5.0', '7.0.0'])(
    'accepts renderer %s without reading the pages',
    (version) => {
      expect(run(build({ version, connectFiles: OMITS })).status).toBe(0);
    }
  );

  it.each(['5.19.0', '5.24.0', '6.0.0', '6.4.0', '4.7.1'])(
    'refuses renderer %s with an unguarded page',
    (version) => {
      expect(run(build({ version, connectFiles: OMITS })).status).toBe(1);
    }
  );
});
