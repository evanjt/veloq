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

// findChromium asks `which` through the real child_process module, which reads the real
// environment rather than the sandbox's process.env, so a missing Chromium is set by
// making that lookup fail.
const childProcess = require('node:child_process') as typeof import('node:child_process');

function withEnv<T>(env: Record<string, string | undefined>, run: () => T): T {
  const before = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return run();
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function withoutChromium<T>(run: () => T): T {
  const lookup = jest.spyOn(childProcess, 'execFileSync').mockImplementation(() => {
    throw new Error('which: no chromium in PATH');
  });
  try {
    return run();
  } finally {
    lookup.mockRestore();
  }
}

type HeadlessMapPage = typeof import('../__shared__/headlessMapPage');

function loadHeadlessMapPage(): HeadlessMapPage {
  let loaded: HeadlessMapPage | undefined;
  jest.isolateModules(() => {
    loaded = require('../__shared__/headlessMapPage') as HeadlessMapPage;
  });
  return loaded as HeadlessMapPage;
}

describe('the browser suite gate', () => {
  vaultIt('a browser run without Chromium fails when its suite loads', () => {
    withoutChromium(() =>
      withEnv({ VELOQ_BROWSER: '1', CHROME_PATH: undefined }, () => {
        expect(loadHeadlessMapPage).toThrow(/Chromium/);
      })
    );
  });

  vaultIt('a run that is not a browser run loads without Chromium and skips the suites', () => {
    withoutChromium(() =>
      withEnv({ VELOQ_BROWSER: undefined, CHROME_PATH: undefined }, () => {
        expect(loadHeadlessMapPage().describeWithChromium).toBe(describe.skip);
      })
    );
  });

  vaultIt('a browser run with Chromium found runs its suites', () => {
    withEnv({ VELOQ_BROWSER: '1', CHROME_PATH: '/unused/chromium' }, () => {
      expect(loadHeadlessMapPage().describeWithChromium).toBe(describe);
    });
  });
});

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
