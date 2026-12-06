/**
 * Scenario: the newest iOS runtime offers only the Duo, or several iPhone generations, and the
 * pick must not depend on a model name.
 * Expected behaviour: a standard iPhone on the newest runtime, the Duo only when asked for.
 */
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const SCRIPT = resolve(__dirname, '../../../scripts/pick-ios-simulator.mjs');
const PHONE = 'com.apple.CoreSimulator.SimDeviceType.iPhone-';

function device(udid: string, name: string, type: string, isAvailable = true) {
  return { udid, name, deviceTypeIdentifier: `${PHONE}${type}`, isAvailable };
}

function pick(devices: Record<string, unknown[]>, ...args: string[]) {
  return spawnSync('node', [SCRIPT, ...args], {
    input: JSON.stringify({ devices }),
    encoding: 'utf8',
  });
}

const RUNTIME_26 = 'com.apple.CoreSimulator.SimRuntime.iOS-26-2';
const RUNTIME_27 = 'com.apple.CoreSimulator.SimRuntime.iOS-27-1';

describe('pick-ios-simulator', () => {
  it('takes a standard iPhone on the newest runtime', () => {
    const result = pick({
      [RUNTIME_26]: [device('OLD', 'iPhone 17', '17')],
      [RUNTIME_27]: [device('DUO', 'iPhone Duo', 'Duo'), device('NEW', 'iPhone 18', '18')],
    });
    expect(result.stdout.trim()).toBe('NEW');
  });

  it('takes the Duo only when asked', () => {
    const devices = {
      [RUNTIME_27]: [device('NEW', 'iPhone 18', '18'), device('DUO', 'iPhone Duo', 'Duo')],
    };
    expect(pick(devices, '--duo').stdout.trim()).toBe('DUO');
  });

  it('falls back to the Duo when the runtime has no standard iPhone', () => {
    const result = pick({ [RUNTIME_27]: [device('DUO', 'iPhone Duo', 'Duo')] });
    expect(result.stdout.trim()).toBe('DUO');
  });

  it('compares runtime versions numerically and skips unavailable devices', () => {
    const result = pick({
      'com.apple.CoreSimulator.SimRuntime.iOS-9-3': [device('A', 'iPhone 6s', '6s')],
      [RUNTIME_26]: [device('B', 'iPhone 17', '17')],
      [RUNTIME_27]: [device('C', 'iPhone 18', '18', false)],
    });
    expect(result.stdout.trim()).toBe('B');
  });

  it('refuses a Duo pick when there is none, and fails with no iPhone', () => {
    expect(pick({ [RUNTIME_26]: [device('B', 'iPhone 17', '17')] }, '--duo').status).toBe(1);
    expect(pick({}).status).toBe(1);
  });
});
