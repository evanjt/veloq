import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Platform } from 'react-native';
import * as ExpoHaptics from 'expo-haptics';

import * as haptics from '@/shared/ui/haptics';

jest.mock('expo-haptics', () => ({
  ...jest.requireActual('expo-haptics'),
  selectionAsync: jest.fn(() => Promise.resolve()),
  impactAsync: jest.fn(() => Promise.resolve()),
  notificationAsync: jest.fn(() => Promise.resolve()),
  performAndroidHapticsAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success' },
  AndroidHaptics: {
    Segment_Tick: 'segment-tick',
    Context_Click: 'context-click',
    Long_Press: 'long-press',
    Confirm: 'confirm',
  },
}));

function runGuard(script: string, prefix: string, files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  for (const [rel, source] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), source);
  }
  try {
    execFileSync('node', [script, '--root', root], { stdio: ['ignore', 'pipe', 'pipe'] });
    return { failed: false, output: '' };
  } catch (error) {
    const failure = error as { stderr?: Buffer };
    return { failed: true, output: failure.stderr?.toString() ?? '' };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('the haptics owner guard', () => {
  const script = join(__dirname, '../../../scripts/lint-haptics-owner.mjs');
  const check = (files: Record<string, string>) => runGuard(script, 'haptics-owner-', files);

  const helper = {
    'src/shared/ui/haptics.ts':
      "import * as ExpoHaptics from 'expo-haptics';\nexport const x = ExpoHaptics;\n",
  };

  it('passes a tree whose only import is the helper', () => {
    expect(
      check({ ...helper, 'src/Card.tsx': "import { haptics } from '@/shared/ui/haptics';\n" })
        .failed
    ).toBe(false);
  });

  it.each([
    "import * as Haptics from 'expo-haptics';",
    "import { impactAsync } from 'expo-haptics';",
    "const Haptics = require('expo-haptics');",
    "export { selectionAsync } from 'expo-haptics';",
    "const Haptics = await import('expo-haptics');",
  ])('refuses %s in a component and names the file and line', (line) => {
    const result = check({ ...helper, 'src/features/Card.tsx': `export {};\n${line}\n` });
    expect(result.failed).toBe(true);
    expect(result.output).toContain('src/features/Card.tsx:2');
  });

  it('passes a test file and a string mention', () => {
    const result = check({
      ...helper,
      'src/__tests__/Card.test.tsx': "import * as Haptics from 'expo-haptics';\n",
      'src/app/licenses.tsx': "export const names = ['expo-haptics'];\n",
    });
    expect(result.failed).toBe(false);
  });

  it('fails when the helper itself is missing', () => {
    const result = check({ 'src/Card.tsx': 'export {};\n' });
    expect(result.failed).toBe(true);
  });
});

describe('the navigation haptics guard', () => {
  /**
 * Scenario: a press that only navigates fires no haptic, and the navigation helpers are where a
 * haptic would come back for every such press at once.
 *
 * Expected behaviour: the guard refuses a haptic const script = join(__dirname, '../../../scripts/lint-navigation-haptics.mjs');
const MODULE = 'src/shared/app/navigation.ts';
const check = (files: Record<string, string>) => runGuard(script, 'navigation-haptics-', files);

const silent = [
  "import { router, type Href } from 'expo-router';",
  'export function navigateTo(path: string): void {',
  '  router.push(path as Href);',
  '}',
  '',
].join('\n');

it('passes a navigation module that only navigates', () => {
  expect(check({ [MODULE]: silent }).failed).toBe(false);
});

it('passes a module whose comment names a haptic', () => {
  const source = `// A press that navigates fires no haptic, so nothing here calls haptics.light().\n${silent}`;
  expect(check({ [MODULE]: source }).failed).toBe(false);
});

it('refuses a light impact fired before the push and names the line', () => {
  const source = [
    "import { router, type Href } from 'expo-router';",
    "import * as haptics from '@/shared/ui/haptics';",
    'export function tapTo(path: string): void {',
    '  haptics.light();',
    '  router.push(path as Href);',
    '}',
    '',
  ].join('\n');
  const result = check({ [MODULE]: source });
  expect(result.failed).toBe(true);
  expect(result.output).toContain(`${MODULE}:2`);
  expect(result.output).toContain(`${MODULE}:4`);
});

it.each([
  "import { light } from '../ui/haptics';",
  "import * as Haptics from 'expo-haptics';",
  "const haptics = require('@/shared/ui/haptics');",
  "export { light } from '@/shared/ui/haptics';",
])('refuses %s', (line) => {
  const result = check({ [MODULE]: `${silent}${line}\n` });
  expect(result.failed).toBe(true);
  expect(result.output).toContain(`${MODULE}:5`);
});

it('refuses a call through a renamed haptics namespace on a second call too', () => {
  const source = [
    "import * as feel from '@/shared/ui/haptics';",
    'export function goBack(): void {',
    '  feel.selection();',
    '  feel.medium();',
    '}',
    '',
  ].join('\n');
  const result = check({ [MODULE]: source });
  expect(result.failed).toBe(true);
  expect(result.output).toContain(`${MODULE}:3`);
  expect(result.output).toContain(`${MODULE}:4`);
});

it('fails when the navigation module is missing', () => {
  expect(check({ 'src/Other.ts': 'export {};\n' }).failed).toBe(true);
});
});

describe('the haptics helper', () => {
/**
 * Scenario: every haptic in the app goes through one helper, one function per
 * interaction class, on both platforms.
 *
 * Expected behaviour: on iOS each function calls its feedback-generator call
 * once with its style; on Android each goes through the view's haptic feedback
 * with its constant and never through a raw vibrator waveform, so it follows
 * the system touch feedback setting. A rejected haptic never surfaces as an
 * unhandled rejection.
 */

  const mocked = ExpoHaptics as jest.Mocked<typeof ExpoHaptics>;
  const originalOS = Platform.OS;

  afterEach(() => {
    Platform.OS = originalOS;
    jest.clearAllMocks();
  });

  describe('on ios', () => {
    beforeEach(() => {
      Platform.OS = 'ios';
    });

    it('selection fires one selection haptic', () => {
      haptics.selection();
      expect(mocked.selectionAsync).toHaveBeenCalledTimes(1);
      expect(mocked.impactAsync).not.toHaveBeenCalled();
      expect(mocked.performAndroidHapticsAsync).not.toHaveBeenCalled();
    });

    it('light fires one light impact', () => {
      haptics.light();
      expect(mocked.impactAsync).toHaveBeenCalledTimes(1);
      expect(mocked.impactAsync).toHaveBeenCalledWith('light');
      expect(mocked.selectionAsync).not.toHaveBeenCalled();
      expect(mocked.performAndroidHapticsAsync).not.toHaveBeenCalled();
    });

    it('medium fires one medium impact', () => {
      haptics.medium();
      expect(mocked.impactAsync).toHaveBeenCalledTimes(1);
      expect(mocked.impactAsync).toHaveBeenCalledWith('medium');
      expect(mocked.performAndroidHapticsAsync).not.toHaveBeenCalled();
    });

    it('success fires one success notification', () => {
      haptics.success();
      expect(mocked.notificationAsync).toHaveBeenCalledTimes(1);
      expect(mocked.notificationAsync).toHaveBeenCalledWith('success');
      expect(mocked.impactAsync).not.toHaveBeenCalled();
      expect(mocked.performAndroidHapticsAsync).not.toHaveBeenCalled();
    });
  });

  describe('on android', () => {
    beforeEach(() => {
      Platform.OS = 'android';
    });

    afterEach(() => {
      expect(mocked.selectionAsync).not.toHaveBeenCalled();
      expect(mocked.impactAsync).not.toHaveBeenCalled();
      expect(mocked.notificationAsync).not.toHaveBeenCalled();
    });

    it.each([
      ['selection', haptics.selection, 'segment-tick'],
      ['light', haptics.light, 'context-click'],
      ['medium', haptics.medium, 'long-press'],
      ['success', haptics.success, 'confirm'],
    ] as const)('%s fires one view haptic and no vibrator waveform', (_name, fire, constant) => {
      fire();
      expect(mocked.performAndroidHapticsAsync).toHaveBeenCalledTimes(1);
      expect(mocked.performAndroidHapticsAsync).toHaveBeenCalledWith(constant);
    });

    it('a pull to refresh fires the long-press view haptic', () => {
      haptics.onPullRefresh(() => undefined)();
      expect(mocked.performAndroidHapticsAsync).toHaveBeenCalledTimes(1);
      expect(mocked.performAndroidHapticsAsync).toHaveBeenCalledWith('long-press');
    });
  });

  describe.each(['ios', 'android'] as const)('when the platform rejects the haptic on %s', (os) => {
    beforeEach(() => {
      Platform.OS = os;
    });

    afterEach(() => {
      mocked.selectionAsync.mockImplementation(() => Promise.resolve());
      mocked.impactAsync.mockImplementation(() => Promise.resolve());
      mocked.notificationAsync.mockImplementation(() => Promise.resolve());
      mocked.performAndroidHapticsAsync.mockImplementation(() => Promise.resolve());
    });

    it('raises no unhandled rejection from any class', async () => {
      const reject = () => Promise.reject(new Error('no haptic engine'));
      mocked.selectionAsync.mockImplementation(reject);
      mocked.impactAsync.mockImplementation(reject);
      mocked.notificationAsync.mockImplementation(reject);
      mocked.performAndroidHapticsAsync.mockImplementation(reject);
      const unhandled = jest.fn();
      process.on('unhandledRejection', unhandled);
      try {
        haptics.selection();
        haptics.light();
        haptics.medium();
        haptics.success();
        await new Promise((resolve) => setImmediate(resolve));
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });

    it('survives a synchronous throw from the native module', () => {
      const missing = () => {
        throw new Error('module missing');
      };
      const native = os === 'android' ? mocked.performAndroidHapticsAsync : mocked.impactAsync;
      native.mockImplementationOnce(missing);
      expect(() => haptics.light()).not.toThrow();
      expect(native).toHaveBeenCalledTimes(1);
    });
  });

  describe('onPullRefresh', () => {
    beforeEach(() => {
      Platform.OS = 'ios';
      mocked.impactAsync.mockImplementation(() => Promise.resolve());
    });

    it('fires one medium impact before the handler runs, on every call', async () => {
      const order: string[] = [];
      mocked.impactAsync.mockImplementation(() => {
        order.push('haptic');
        return Promise.resolve();
      });
      const handler = jest.fn(() => {
        order.push('handler');
      });
      const wrapped = haptics.onPullRefresh(handler);

      wrapped();
      expect(order).toEqual(['haptic', 'handler']);
      expect(mocked.impactAsync).toHaveBeenCalledWith('medium');

      wrapped();
      expect(mocked.impactAsync).toHaveBeenCalledTimes(2);
      expect(handler).toHaveBeenCalledTimes(2);
    });

    it('returns what the handler returns', async () => {
      const wrapped = haptics.onPullRefresh(() => Promise.resolve(7));
      await expect(wrapped()).resolves.toBe(7);
    });

    it('fires once and passes a rejection through', async () => {
      const wrapped = haptics.onPullRefresh(() => Promise.reject(new Error('offline')));
      await expect(wrapped()).rejects.toThrow('offline');
      expect(mocked.impactAsync).toHaveBeenCalledTimes(1);
    });
  });
});
