/**
 * Scenario: a researcher who finds a hole looks for a way to report it privately. The site
 * publishes `/.well-known/security.txt` (RFC 9116), which names the contact and a date after
 * which the file is stale. A stale file is worse than none, so the build writes the date from its
 * own run, and the daily live check refuses a published file whose date is near or past.
 *
 * Expected behaviour: the build writes a file with a Contact and an Expires about eleven months
 * after the build, so it is in the future and less than a year ahead. The check passes that file
 * on its build day, fails it once the date is within a month, and fails a file with no Expires,
 * an unreadable one, or no Contact.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileText } from '../__shared__/scriptFixture';

const MODULE = resolve(__dirname, '../../../scripts/lib/securityTxt.mjs');
const BUILT = '2026-12-22T09:00:00.000Z';
const DAY = 24 * 60 * 60 * 1000;

/** The module is an ES module, which Jest does not load, so each call runs in a node process. */
function inNode<T>(body: string): T {
  const program = `import * as m from ${JSON.stringify(MODULE)};
process.stdout.write(JSON.stringify(${body}));`;
  return JSON.parse(
    execFileSync(process.execPath, ['--input-type=module', '-e', program]).toString()
  ) as T;
}

const securityTxt = (builtAt: string): string =>
  inNode<string>(`m.securityTxt(new Date(${JSON.stringify(builtAt)}))`);

const checkSecurityTxt = (text: string, now: string): { ok: boolean; reason?: string } =>
  inNode(`m.checkSecurityTxt(${JSON.stringify(text)}, new Date(${JSON.stringify(now)}))`);

function expiresOf(text: string): Date {
  const line = text.split('\n').find((candidate) => candidate.startsWith('Expires:'));
  return new Date(String(line).slice('Expires:'.length).trim());
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'security-txt-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the security contact file the site publishes', () => {
  it('is written under .well-known with a contact and a date in the future', () => {
    inNode<null>(
      `(m.writeWellKnown(${JSON.stringify(dir)}, new Date(${JSON.stringify(BUILT)})), null)`
    );
    const text = fileText(join(dir, '.well-known/security.txt'));
    expect(text).toMatch(/^Contact: mailto:developer@veloq\.fit$/m);
    expect(expiresOf(text).getTime()).toBeGreaterThan(new Date(BUILT).getTime());
  });

  it('expires about eleven months after the build, under a year', () => {
    const expires = expiresOf(securityTxt(BUILT));
    const days = (expires.getTime() - new Date(BUILT).getTime()) / DAY;
    expect(days).toBeGreaterThan(300);
    expect(days).toBeLessThan(365);
  });

  it('names the security page and writes the date without fractions of a second', () => {
    const text = securityTxt(BUILT);
    expect(text).toMatch(/^Policy: https:\/\/veloq\.fit\/security\/$/m);
    expect(text).toMatch(/^Expires: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/m);
  });
});

describe('the daily check of the published file', () => {
  it('passes a file on its build day', () => {
    expect(checkSecurityTxt(securityTxt(BUILT), BUILT)).toEqual({ ok: true });
  });

  it('fails a file within a month of its date', () => {
    const text = securityTxt(BUILT);
    const near = new Date(expiresOf(text).getTime() - 20 * DAY).toISOString();
    expect(checkSecurityTxt(text, near).ok).toBe(false);
  });

  it('fails a file past its date', () => {
    const text = securityTxt(BUILT);
    const past = new Date(expiresOf(text).getTime() + DAY).toISOString();
    expect(checkSecurityTxt(text, past).reason).toMatch(/expired/);
  });

  it('fails a file with no Expires line', () => {
    const text = 'Contact: mailto:developer@veloq.fit\n';
    expect(checkSecurityTxt(text, BUILT).reason).toMatch(/Expires/);
  });

  it('fails an Expires that is not a date', () => {
    const text = 'Contact: mailto:developer@veloq.fit\nExpires: soon\n';
    expect(checkSecurityTxt(text, BUILT).reason).toMatch(/Expires/);
  });

  it('fails a file with no Contact line', () => {
    const text = securityTxt(BUILT).replace(/^Contact:.*\n/m, '');
    expect(checkSecurityTxt(text, BUILT).reason).toMatch(/Contact/);
  });
});
