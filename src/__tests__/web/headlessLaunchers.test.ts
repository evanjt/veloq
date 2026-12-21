/**
 * Scenario: the page harnesses start Chromium on a machine whose desktop keyring does not answer.
 * Chromium then holds every http and https request until the cookie store gets its key from the
 * keyring, so no page loads and every test that drives one times out.
 *
 * Expected behaviour: each launcher passes `--password-store=basic`, which keeps the cookie store
 * off the keyring. The stand-in executable writes the arguments it was started with and exits, so
 * the launch rejects, and the arguments are read back from the file it left.
 */

import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { launchConnectBrowser } from '@/__tests__/__shared__/headlessConnectPage';
import { launchChromium } from '@/__tests__/__shared__/headlessMapPage';

const STAND_IN = '#!/bin/sh\nprintf "%s\\n" "$@" > "$(dirname "$0")/argv"\n';

async function argumentsPassedTo(
  launch: (executable: string) => Promise<unknown>
): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), 'headless-launcher-'));
  const executable = join(dir, 'browser');
  writeFileSync(executable, STAND_IN);
  chmodSync(executable, 0o755);
  try {
    await launch(executable).catch(() => undefined);
    const argv = readFileSync(join(dir, 'argv'), 'utf8').split('\n').filter(Boolean);
    const profile = argv.find((arg) => arg.startsWith('--user-data-dir='));
    if (profile) rmSync(profile.slice('--user-data-dir='.length), { recursive: true, force: true });
    return argv;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('headless Chromium launchers', () => {
  it('the connect page launcher keeps the cookie store off the keyring', async () => {
    const argv = await argumentsPassedTo((executable) =>
      launchConnectBrowser(executable, '/unused')
    );

    expect(argv).toContain('--password-store=basic');
  });

  it('the map page launcher keeps the cookie store off the keyring', async () => {
    const argv = await argumentsPassedTo(launchChromium);

    expect(argv).toContain('--password-store=basic');
  });
});
