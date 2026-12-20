import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { STORE_AVD, deviceFrame } from '../../../scripts/store/store-device';
import { storePalette, storePaletteFor } from '../../../scripts/store/store-theme';
import { CAPTURED_STEMS, SHOT_LAYOUTS } from '../../../scripts/store/store-shots';
import {
  SHIPPED_VARIANT,
  VARIANTS,
  variantLayout,
  variantNamed,
  variantPalette,
  variantStems,
} from '../../../scripts/store/store-variants';

const projectRoot = path.join(__dirname, '../../..');

const capture = path.join(projectRoot, 'scripts/store/store-capture.sh');

const captureIos = path.join(projectRoot, 'scripts/store/store-capture-ios.sh');

const APP = (
  require('../../../scripts/lib/app-identity.js') as { IDENTITIES: { dev: { appId: string } } }
).IDENTITIES.dev.appId;

const UDID = '00000000-AAAA-BBBB-CCCC-444444444444';

function stub(file: string, body: string): void {
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

function tools(options: {
  avd?: string;
  night?: string;
  appearance?: string;
  device?: string;
  fail?: string;
  maestroSeconds?: number;
}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-capture-run-'));
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  const log = path.join(root, 'calls.log');
  const app = path.join(root, 'VeloqDev.app');
  fs.mkdirSync(app);
  fs.writeFileSync(path.join(app, 'main.jsbundle'), '// bundle');
  // The app's data container, holding a marker the app left from an earlier pass.
  const data = path.join(root, 'data');
  fs.mkdirSync(path.join(data, 'Documents'), { recursive: true });
  fs.writeFileSync(path.join(data, 'Documents', 'marker'), '');
  stub(
    path.join(bin, 'adb'),
    [
      `echo "adb $*" >> '${log}'`,
      `case "$*" in`,
      `  "shell dumpsys package ${APP}") printf 'Package [${APP}] (1):\\n    flags=[ HAS_CODE ]\\n' ;;`,
      `  "emu avd name") printf '${options.avd ?? STORE_AVD.name}\\nOK\\n' ;;`,
      `  "shell cmd uimode night") echo "Night mode: ${options.night ?? 'yes'}" ;;`,
      `esac`,
    ].join('\n')
  );
  stub(
    path.join(bin, 'xcrun'),
    [
      `echo "xcrun $*" >> '${log}'`,
      `case "$*" in`,
      `  "simctl list devices") echo "    ${options.device ?? 'iPhone 17 Pro Max'} (${UDID}) (Booted)" ;;`,
      `  "simctl get_app_container ${UDID} ${APP} app") echo '${app}' ;;`,
      `  "simctl get_app_container ${UDID} ${APP} data") echo '${data}' ;;`,
      `  "simctl ui ${UDID} appearance") echo "${options.appearance ?? 'dark'}" ;;`,
      `esac`,
    ].join('\n')
  );
  // The flow writes its shots under the working directory, as Maestro does.
  stub(
    path.join(bin, 'maestro-run'),
    [
      `echo "maestro $*" >> '${log}'`,
      `if [ -e '${data}/Documents/marker' ]; then echo "app data present" >> '${log}'; fi`,
      `touch '${data}/Documents/marker'`,
      `sleep ${options.maestroSeconds ?? 0}`,
      `case "$*" in *"STORE_LANGUAGE=${options.fail ?? '-'}"*) exit 1 ;; esac`,
      `mkdir -p screenshots/store-capture`,
      `for s in 01-feed 02-activity; do echo "$*" > "screenshots/store-capture/$s.png"; done`,
    ].join('\n')
  );
  const raw = path.join(root, 'raw');
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    VELOQ_DEVICE_LOCK_HELD: '1',
    VELOQ_SIM_LOCK_HELD: UDID,
    VELOQ_STORE_MAESTRO: path.join(bin, 'maestro-run'),
    VELOQ_STORE_RAW: raw,
    VELOQ_STORE_TRACK_REPLAY: '0.2',
  };
  const calls = () => fs.readFileSync(log, 'utf8').trim().split('\n');
  return { env, raw, calls };
}

function lastMatching(lines: string[], pattern: RegExp): string | undefined {
  return lines.filter((l) => pattern.test(l)).pop();
}

const SLOT = { width: 1080, height: 1920, pad: 84, headH: 200 };

const LEAD = ['03-map', '01-feed', '02-section'];

function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, b2] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b2!);
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('storeCaptureRun', () => {
  /**
   * Scenario: the store capture runs the flow once per store language on a test
   * device, in the light theme. A run that leaves the device in the mode it set
   * changes the next session's screens, and captures filed under the wrong
   * language frame one language's screens under another's captions.
   *
   * Expected behaviour: each language's captures land in its own directory,
   * taken with the app set to that language's code; the device's dark mode, and
   * the simulator's appearance, are set to light for the run and put back as
   * they were afterwards, a failed run included.
   */

  /** Stub adb, xcrun and the Maestro runner, each logging its arguments. */

  describe('the Android store capture', () => {
    it('files each language under its own locale, taken in that language', () => {
      const { env, raw, calls } = tools({});
      const run = spawnSync(capture, ['android', 'ja-JP=ja', 'pt-PT=pt'], {
        env,
        encoding: 'utf8',
      });
      expect(run.stderr).toBe('');
      expect(run.status).toBe(0);
      for (const [play, app] of [
        ['ja-JP', 'ja'],
        ['pt-PT', 'pt'],
      ]) {
        const shot = path.join(raw, 'android', play, '01-feed.png');
        expect(fs.readFileSync(shot, 'utf8')).toContain(`STORE_LANGUAGE=${app} `);
      }
      expect(calls().filter((c) => c.startsWith('maestro'))).toHaveLength(2);
    });

    it('clears the app before each pass, the dark theme pass included', () => {
      const { env, calls } = tools({});
      expect(spawnSync(capture, ['android', 'ja-JP=ja', 'pt-PT=pt'], { env }).status).toBe(0);
      const passes = calls()
        .filter((l) => l === `adb shell pm clear ${APP}` || l.startsWith('maestro'))
        .map((l) => (l.startsWith('maestro') ? 'maestro' : 'clear'));
      expect(passes.filter((p) => p === 'maestro').length).toBeGreaterThan(0);
      passes.forEach((p, i) => {
        if (p === 'maestro') expect(passes[i - 1]).toBe('clear');
      });
    });

    it('refuses a physical handset and an emulator that is not the store one', () => {
      for (const avd of ['', 'Pixel_6_API_34']) {
        const { env, raw, calls } = tools({ avd });
        const run = spawnSync(capture, ['android', 'en-US=en-US'], { env, encoding: 'utf8' });
        expect(run.status).toBe(1);
        expect(run.stderr).toContain('store capture: the device is');
        expect(calls().filter((c) => c.startsWith('maestro'))).toHaveLength(0);
        expect(fs.existsSync(raw)).toBe(false);
      }
    });

    it('turns dark mode off for the run and puts it back afterwards', () => {
      const { env, calls } = tools({ night: 'yes' });
      expect(spawnSync(capture, ['android', 'en-US=en-US'], { env }).status).toBe(0);
      const lines = calls();
      const off = lines.indexOf('adb shell cmd uimode night no');
      expect(off).toBeGreaterThan(-1);
      expect(off).toBeLessThan(lines.findIndex((l) => l.startsWith('maestro')));
      expect(lastMatching(lines, /uimode night /)).toBe('adb shell cmd uimode night yes');
    });

    it('puts dark mode back when a language fails, and files nothing for it', () => {
      const { env, raw, calls } = tools({ night: 'auto', fail: 'de-DE' });
      const run = spawnSync(capture, ['android', 'en-US=en-US', 'de-DE=de-DE'], { env });
      expect(run.status).not.toBe(0);
      expect(lastMatching(calls(), /uimode night /)).toBe('adb shell cmd uimode night auto');
      expect(fs.existsSync(path.join(raw, 'android', 'en-US', '01-feed.png'))).toBe(true);
      expect(fs.existsSync(path.join(raw, 'android', 'de-DE'))).toBe(false);
    });

    it('refuses a locale given without its app language', () => {
      const { env, calls } = tools({ night: 'no' });
      expect(spawnSync(capture, ['android', 'ja-JP'], { env }).status).toBe(2);
      expect(lastMatching(calls(), /uimode night /)).toBe('adb shell cmd uimode night no');
    });
  });

  describe('the iOS store capture', () => {
    it('captures in the light appearance and puts the simulator appearance back', () => {
      const { env, raw, calls } = tools({ appearance: 'dark' });
      const run = spawnSync(captureIos, [UDID, 'fr-FR=fr'], { env, encoding: 'utf8' });
      expect(run.status).toBe(0);
      const lines = calls();
      const light = lines.indexOf(`xcrun simctl ui ${UDID} appearance light`);
      expect(light).toBeGreaterThan(-1);
      expect(light).toBeLessThan(lines.findIndex((l) => l.startsWith('maestro')));
      expect(lastMatching(lines, /appearance /)).toBe(`xcrun simctl ui ${UDID} appearance dark`);
      expect(fs.existsSync(path.join(raw, 'ios', 'fr-FR', '01-feed.png'))).toBe(true);
    });

    it('empties the app data before each pass, so no pass starts on the last one', () => {
      const { env, calls } = tools({});
      expect(spawnSync(captureIos, [UDID, 'fr-FR=fr', 'de-DE=de'], { env }).status).toBe(0);
      expect(calls()).not.toContain('app data present');
      expect(calls().filter((l) => l.startsWith('maestro'))).toHaveLength(2);
    });

    it('replays the track while the flow runs, so the recording step is reached with the ride moving', () => {
      const { env, calls } = tools({ maestroSeconds: 1.5 });
      expect(spawnSync(captureIos, [UDID, 'en-US=en-US'], { env }).status).toBe(0);
      const starts = calls().filter((l) => l.startsWith(`xcrun simctl location ${UDID} start`));
      expect(starts.length).toBeGreaterThan(2);
    });

    it('stops replaying the track once the pass ends', () => {
      const { env, calls } = tools({});
      expect(spawnSync(captureIos, [UDID, 'en-US=en-US'], { env }).status).toBe(0);
      const before = calls().length;
      spawnSync('sleep', ['0.6']);
      expect(calls()).toHaveLength(before);
    });

    it('files an iPad simulator captures apart from the iPhone ones', () => {
      const { env, raw } = tools({ device: 'iPad Pro 13-inch (M4)' });
      expect(spawnSync(captureIos, [UDID, 'en-US=en-US'], { env }).status).toBe(0);
      expect(fs.existsSync(path.join(raw, 'ipad', 'en-US', '01-feed.png'))).toBe(true);
      expect(fs.existsSync(path.join(raw, 'ios'))).toBe(false);
    });
  });
});

/**
 * Scenario: the store listing experiments render one variable at a time from
 * the shipped captures, each against the shipped set, so a variant must change
 * its own variable and nothing else.
 *
 * Expected behaviour: the shipped variant reproduces the shipped order, layouts
 * and palette; a framing variant sets every captured shot to one layout and
 * leaves the tablet whole; the lead variant opens with its three shots and keeps
 * the rest in shipped order, each shot keeping its layout; the dark stage keeps
 * the headline readable on both of its stops.
 */

/** WCAG contrast ratio of two #RRGGBB colours. */

describe('store variants', () => {
  it('reproduces the shipped order, layouts and palette under the shipped variant', () => {
    expect(variantStems(SHIPPED_VARIANT, CAPTURED_STEMS)).toEqual(CAPTURED_STEMS);
    for (const stem of CAPTURED_STEMS) {
      expect(variantLayout(SHIPPED_VARIANT, stem)).toBe(SHOT_LAYOUTS[stem] ?? 'whole');
    }
    expect(variantPalette(SHIPPED_VARIANT)).toBe(storePalette);
  });

  it.each(['detail', 'whole'] as const)(
    'sets every captured shot to %s under the framing-%s variant',
    (framing) => {
      const variant = variantNamed(`framing-${framing}`);
      for (const stem of CAPTURED_STEMS) expect(variantLayout(variant, stem)).toBe(framing);
    }
  );

  it('leaves the tablet whole under a detail variant, as the frame draws it', () => {
    const detail = variantLayout(variantNamed('framing-detail'), '03-map');
    expect(deviceFrame('ipad', SLOT, detail)).toEqual(deviceFrame('ipad', SLOT, 'whole'));
  });

  it('opens the lead variant with its three shots and keeps the rest in shipped order', () => {
    const order = variantStems(variantNamed('lead-map'), CAPTURED_STEMS);
    expect(order.slice(0, 3)).toEqual(LEAD);
    expect(order.slice(3)).toEqual(CAPTURED_STEMS.filter((stem) => !LEAD.includes(stem)));
  });

  it('keeps each layout with its shot when the order changes', () => {
    const variant = variantNamed('lead-map');
    for (const stem of variantStems(variant, CAPTURED_STEMS)) {
      expect(variantLayout(variant, stem)).toBe(SHOT_LAYOUTS[stem] ?? 'whole');
    }
  });

  it('names only captured shots, each once, in every variant', () => {
    for (const variant of VARIANTS) {
      const order = variantStems(variant, CAPTURED_STEMS);
      expect([...order].sort()).toEqual([...CAPTURED_STEMS].sort());
    }
  });

  it('refuses a variant name it does not hold', () => {
    expect(() => variantNamed('no-such-variant')).toThrow(/no-such-variant/);
  });

  it('gives the dark stage a headline that reads on both of its stops', () => {
    const dark = storePaletteFor('dark');
    for (const stop of [dark.stageTop, dark.stageBottom]) {
      expect(contrast(dark.cap, stop)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps the shipped headline readable on the light stage', () => {
    for (const stop of [storePalette.stageTop, storePalette.stageBottom]) {
      expect(contrast(storePalette.cap, stop)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

const realRoot = fs.realpathSync(projectRoot);

const cleanupDirs: string[] = [];
afterAll(() => {
  for (const dir of cleanupDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function cleanupDerivedData(home: string, hash: string, iosDir: string): string {
  const dir = path.join(home, 'Library/Developer/Xcode/DerivedData', `VeloqDev-${hash}`);
  fs.mkdirSync(path.join(dir, 'Build/Products/Release-iphonesimulator'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'info.plist'),
    `<plist version="1.0"><dict>
<key>WorkspacePath</key>
<string>${path.join(iosDir, 'VeloqDev.xcworkspace')}</string>
</dict></plist>
`
  );
  return dir;
}

function runCaptureCleanup(options: { maestroStatus: number; keep?: boolean }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-capture-cleanup-'));
  cleanupDirs.push(root);
  const home = path.join(root, 'home');
  const bin = path.join(root, 'bin');
  const app = path.join(root, 'app');
  const data = path.join(root, 'data');
  for (const dir of [home, bin, app, data]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(app, 'main.jsbundle'), '');

  const own = cleanupDerivedData(home, 'own', path.join(realRoot, 'ios'));
  const other = cleanupDerivedData(home, 'other', path.join(root, 'elsewhere', 'ios'));

  const tool = (name: string, body: string) =>
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  tool('uname', 'echo Darwin');
  tool('npx', 'exit 0');
  tool(
    'xcrun',
    `case "$*" in
"simctl get_app_container ${UDID} "*" app") echo '${app}' ;;
"simctl get_app_container ${UDID} "*" data") echo '${data}' ;;
esac
exit 0`
  );
  const maestro = path.join(bin, 'maestro');
  tool(
    'maestro',
    `while [ "$#" -gt 0 ]; do [ "$1" = --test-output-dir ] && out=$2; shift; done
mkdir -p "$out/takeScreenshot" && : > "$out/takeScreenshot/shot.png"
exit ${options.maestroStatus}`
  );

  const result = spawnSync('sh', [captureIos, UDID, 'en-AU=en-AU'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: home,
      PATH: `${bin}:${process.env.PATH}`,
      VELOQ_SIM_LOCK_HELD: UDID,
      VELOQ_STORE_MAESTRO: maestro,
      VELOQ_STORE_RAW: path.join(root, 'raw'),
      ...(options.keep ? { VELOQ_STORE_KEEP_BUILD: '1' } : {}),
    },
  });
  return { result, own, other };
}

/** The checkout's build output is removed when a run ends, pass or fail. */
describe('the iOS store capture exit path', () => {
  it('removes the checkout build output when the run passes', () => {
    const { result, own, other } = runCaptureCleanup({ maestroStatus: 0 });
    expect(result.status).toBe(0);
    expect(fs.existsSync(own)).toBe(false);
    expect(fs.existsSync(other)).toBe(true);
  });

  it('removes the checkout build output when the run fails', () => {
    const { result, own, other } = runCaptureCleanup({ maestroStatus: 1 });
    expect(result.status).not.toBe(0);
    expect(fs.existsSync(own)).toBe(false);
    expect(fs.existsSync(other)).toBe(true);
  });

  it('keeps the build output when asked to', () => {
    const { result, own } = runCaptureCleanup({ maestroStatus: 0, keep: true });
    expect(result.status).toBe(0);
    expect(fs.existsSync(own)).toBe(true);
  });
});
