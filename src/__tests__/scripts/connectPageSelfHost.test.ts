/**
 * Scenario: the connect page is built to run with its site down, and to be
 * served from a host the athlete runs.
 *
 * Expected behaviour: the build writes a service worker that precaches every
 * file the first open needs, the page registers it, a relay override changes
 * both the page's relay and its content security policy, and the self-host
 * package is a zip of a page that names no file outside itself. The release
 * workflow attaches that zip.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(__dirname, '../../..');
type Step = { run?: string; uses?: string; with?: { files?: string } };
const yaml = require('js-yaml') as {
  load: (source: string) => { jobs: { release: { steps: Step[] } } };
};
const dirs: string[] = [];

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'connect-self-host-'));
  dirs.push(dir);
  return dir;
}

function build(out: string, ...args: string[]): void {
  execFileSync(process.execPath, ['scripts/build-connect-page.mjs', '--out', out, ...args], {
    cwd: ROOT,
    stdio: 'pipe',
  });
}

afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe('the built page', () => {
  jest.setTimeout(120_000);
  const out = scratch();
  beforeAll(() => build(out, '--plain'));

  it('writes a service worker naming every file the page loads', () => {
    const worker = readFileSync(join(out, 'sw.js'), 'utf8');
    const page = readFileSync(join(out, 'index.html'), 'utf8');
    const script = /src="(boot-[A-Z0-9]+\.js)"/.exec(page)?.[1];
    const sheet = /href="(connect-[A-Z0-9]+\.css)"/.exec(page)?.[1];
    expect(script && sheet).toBeTruthy();
    for (const name of [script, sheet, 'index.html']) expect(worker).toContain(`"${name}"`);
    const locale = readdirSync(join(out, 'locales'))[0];
    expect(worker).toContain(`"locales/${locale}"`);
    expect(worker).not.toMatch(/\.map"/);
  });

  it('lets the page start its worker from its own origin', () => {
    const page = readFileSync(join(out, 'index.html'), 'utf8');
    expect(page).toMatch(/worker-src 'self' blob:/);
    expect(
      readFileSync(
        join(
          out,
          readdirSync(out).find((f) => /^boot-.*\.js$/.test(f))!
        ),
        'utf8'
      )
    ).toContain('sw.js');
  });

  it('keeps the deployed relay when none is given', () => {
    const page = readFileSync(join(out, 'index.html'), 'utf8');
    expect(page).toContain('wss://auth.veloq.fit https://auth.veloq.fit');
    expect(page).toContain('<meta name="veloq-relay" content="https://auth.veloq.fit"');
  });
});

describe('the relay override', () => {
  jest.setTimeout(120_000);

  it('moves the page and its policy to the relay the host names', () => {
    const out = scratch();
    build(out, '--plain', '--relay', 'https://relay.example.net');
    const page = readFileSync(join(out, 'index.html'), 'utf8');
    expect(page).toContain('wss://relay.example.net https://relay.example.net');
    expect(page).toContain('<meta name="veloq-relay" content="https://relay.example.net"');
    expect(page).not.toContain('auth.veloq.fit');
  });

  it('refuses a relay that is not an origin', () => {
    expect(() => build(scratch(), '--plain', '--relay', 'relay.example.net/path')).toThrow();
  });
});

describe('the self-host package', () => {
  jest.setTimeout(180_000);

  it('is a zip whose page reads only files inside it', () => {
    const dir = scratch();
    const zip = join(dir, 'connect.zip');
    execFileSync(process.execPath, ['scripts/package-connect-page.mjs', '--out', zip], {
      cwd: ROOT,
      stdio: 'pipe',
    });
    expect(existsSync(zip)).toBe(true);
    const listed = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).split('\n');
    expect(listed).toEqual(expect.arrayContaining(['index.html', 'sw.js', 'icon.png']));
    execFileSync('unzip', ['-q', zip, '-d', join(dir, 'unpacked')]);
    const page = readFileSync(join(dir, 'unpacked/index.html'), 'utf8');
    expect(page).not.toContain('../icon.png');
    expect(page).toContain('href="icon.png"');
  });
});

describe('the release workflow', () => {
  it('builds the self-host zip and attaches it to the release', () => {
    const workflow = yaml.load(readFileSync(join(ROOT, '.github/workflows/release.yml'), 'utf8'));
    const steps = workflow.jobs.release.steps;
    const packaged = steps.some((step) =>
      /scripts\/package-connect-page\.mjs/.test(step.run ?? '')
    );
    expect(packaged).toBe(true);
    const publish = steps.find((s) => s.uses?.includes('action-gh-release'));
    expect(publish?.with?.files).toContain('release/*');
    const packageStep = steps.find((s) => /package-connect-page/.test(s.run ?? ''))!;
    expect(packageStep.run).toMatch(/release\/veloq-connect-/);
  });
});
