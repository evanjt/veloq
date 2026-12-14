import * as fs from 'fs';
import * as os from 'os';
import * as path from 'node:path';
import { captureLocales, WEB_LOCALE } from '../../../scripts/store/store-locales';
import {
  CAPTURED_STEMS,
  SHOT_LAYOUTS,
  STORE_SHOTS,
  shotsFor,
  type StoreTarget,
  capturePosition,
} from '../../../scripts/store/store-shots';
import {
  CAPTIONS,
  installSets,
  rawCaptures,
  webRaws,
} from '../../../scripts/store/store-screenshots';
import * as fsStoreShotList from 'node:fs';
import { APPSTORE_PHONE_SHOTS, PLAY_PHONE_SHOTS } from '../../../scripts/validate-store-metadata';
import { spawnSync } from 'node:child_process';
import { haversineDistance } from '@/shared/geo/distance';
import { getMaxPlausibleSpeed } from '@/features/recording/lib/sportCategoryDetector';
import { demoRoutes } from '@/shared/demo/routes/routes';

function tmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'store-install-'));
}

function write(file: string, body: string | Buffer = 'x'): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

function png(width: number, height: number): Buffer {
  const buf = Buffer.alloc(33);
  buf.writeUInt32BE(0x89504e47, 0);
  buf.writeUInt32BE(0x0d0a1a0a, 4);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12);
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 2;
  return buf;
}

function list(dir: string): string[] {
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
}

const ROOT = path.resolve(__dirname, '../../..');

const FLOW = fsStoreShotList.readFileSync(
  path.join(ROOT, '.maestro', 'store-capture.yaml'),
  'utf8'
);

const { loadAll } = require('js-yaml') as { loadAll: (source: string) => unknown[] };

const TARGETS: StoreTarget[] = ['play', 'appstore', 'ipad'];

const SHOT_HELPER = 'helpers/store-shot.yaml';

interface Step {
  takeScreenshot?: string;
  runFlow?: { file?: string; env?: { SHOT?: string } };
  [key: string]: unknown;
}

const STEPS = (loadAll(FLOW).find(Array.isArray) ?? []) as Step[];

function shotStem(step: Step): string | undefined {
  if (step.runFlow?.file === SHOT_HELPER) return step.runFlow.env?.SHOT;
  return /store-capture\/([^"]+)$/.exec(step.takeScreenshot ?? '')?.[1];
}

function flowStems(): string[] {
  return STEPS.map(shotStem).filter((stem): stem is string => stem !== undefined);
}

function demoBounds() {
  const all = demoRoutes.flatMap((r) => r.coordinates);
  const lats = all.map((c) => c[0]);
  const lngs = all.map((c) => c[1]);
  return {
    minLat: Math.min(...lats),
    maxLat: Math.max(...lats),
    minLng: Math.min(...lngs),
    maxLng: Math.max(...lngs),
  };
}

describe('storeScreenshotInstall', () => {
  /**
   * Scenario: one screenshot run composites every captured language and writes
   * the sets into the fastlane trees a release tag uploads from. A set written
   * to the wrong locale, merged into a stale one, or framed from a simulator of
   * the wrong size ships a listing the store either rejects or shows wrongly.
   *
   * Expected behaviour: each capture's sets replace the Play and App Store sets
   * of every locale it installs into, mirrors and App Store-only locales
   * included; every captured language has its captions; an App Store raw capture
   * at a size other than its store slot is refused before anything is framed.
   */

  /** A PNG header carrying only the size, which is all the size check reads. */

  describe('installSets', () => {
    const capture = (play: string) => captureLocales().find((c) => c.play === play)!;

    function rendered(store: string, play: string): void {
      for (const n of ['01', '02']) {
        write(path.join(store, 'play', play, `${n}.jpg`), `play-${play}-${n}`);
        write(path.join(store, 'appstore', play, `${n}.jpg`), `phone-${play}-${n}`);
      }
      write(path.join(store, 'ipad', play, '01.jpg'), `ipad-${play}`);
      write(path.join(store, 'feature', play, 'featureGraphic.jpg'), `feature-${play}`);
    }

    vaultIt('writes a capture into its mirror on both stores', () => {
      const store = tmp();
      const fastlane = tmp();
      rendered(store, 'en-AU');
      installSets(store, fastlane, [capture('en-AU')]);
      for (const locale of ['en-AU', 'en-GB']) {
        const images = path.join(fastlane, 'metadata/android', locale, 'images');
        expect(list(path.join(images, 'phoneScreenshots'))).toEqual(['01.jpg', '02.jpg']);
        expect(fs.readFileSync(path.join(images, 'featureGraphic.jpg'), 'utf8')).toBe(
          'feature-en-AU'
        );
        expect(list(path.join(fastlane, 'screenshots', locale))).toEqual([
          '01.jpg',
          '02.jpg',
          'ipad-01.jpg',
        ]);
      }
    });

    vaultIt(
      'fills English (Canada) on the App Store from the en-US capture, and no Play locale',
      () => {
        const store = tmp();
        const fastlane = tmp();
        rendered(store, 'en-US');
        installSets(store, fastlane, [capture('en-US')]);
        expect(fs.readFileSync(path.join(fastlane, 'screenshots/en-CA/01.jpg'), 'utf8')).toBe(
          'phone-en-US-01'
        );
        expect(fs.existsSync(path.join(fastlane, 'metadata/android/en-CA'))).toBe(false);
        expect(list(path.join(fastlane, 'metadata/android/en-US/images/phoneScreenshots'))).toEqual(
          ['01.jpg', '02.jpg']
        );
      }
    );

    vaultIt('names an App Store set by the Apple locale code', () => {
      const store = tmp();
      const fastlane = tmp();
      rendered(store, 'it-IT');
      installSets(store, fastlane, [capture('it-IT')]);
      expect(list(path.join(fastlane, 'screenshots/it'))).toHaveLength(3);
      expect(fs.existsSync(path.join(fastlane, 'screenshots/it-IT'))).toBe(false);
    });

    vaultIt(
      'replaces a locale set whole, so a shot dropped from the run leaves the store too',
      () => {
        const store = tmp();
        const fastlane = tmp();
        write(path.join(fastlane, 'metadata/android/fr-FR/images/phoneScreenshots/07.jpg'));
        write(path.join(fastlane, 'screenshots/fr-FR/07.jpg'));
        write(path.join(fastlane, 'metadata/android/fr-FR/images/icon.png'), 'icon');
        rendered(store, 'fr-FR');
        installSets(store, fastlane, [capture('fr-FR')]);
        expect(list(path.join(fastlane, 'metadata/android/fr-FR/images/phoneScreenshots'))).toEqual(
          ['01.jpg', '02.jpg']
        );
        expect(list(path.join(fastlane, 'screenshots/fr-FR'))).not.toContain('07.jpg');
        expect(
          fs.readFileSync(path.join(fastlane, 'metadata/android/fr-FR/images/icon.png'), 'utf8')
        ).toBe('icon');
      }
    );

    it('refuses a capture with nothing rendered rather than leaving its locales empty', () => {
      const fastlane = tmp();
      write(path.join(fastlane, 'screenshots/de-DE/01.jpg'), 'live');
      expect(() => installSets(tmp(), fastlane, [capture('de-DE')])).toThrow(/de-DE/);
      expect(fs.readFileSync(path.join(fastlane, 'screenshots/de-DE/01.jpg'), 'utf8')).toBe('live');
    });
  });

  describe('CAPTIONS', () => {
    vaultIt.each(captureLocales().map((c) => c.play))('captions every shot in %s', (play) => {
      const strings = CAPTIONS[play];
      expect(strings).toBeDefined();
      expect(strings.shots).toHaveLength(CAPTURED_STEMS.length);
      for (const shot of strings.shots) {
        expect(shot.cap.trim()).not.toBe('');
      }
      expect(strings.tagline.trim()).not.toBe('');
    });
  });

  describe('rawCaptures', () => {
    const STEMS = ['01-feed', '02-section', '03-map'];

    function raws(root: string, platform: string, play: string, size: [number, number]): void {
      for (const stem of STEMS) {
        write(path.join(root, platform, play, `${stem}.png`), png(size[0], size[1]));
      }
    }

    vaultIt('reads a locale captures from its own directory', () => {
      const root = tmp();
      raws(root, 'android', 'ja-JP', [1080, 2340]);
      expect(rawCaptures('play', root, 'ja-JP', 3)).toEqual(
        STEMS.map((s) => path.join(root, 'android', 'ja-JP', `${s}.png`))
      );
    });

    vaultIt('refuses a locale that was not captured, naming it', () => {
      const root = tmp();
      raws(root, 'android', 'en-US', [1080, 2340]);
      expect(() => rawCaptures('play', root, 'pl-PL', 3)).toThrow(/pl-PL/);
    });

    vaultIt('passes iPhone and iPad captures at their store slot size', () => {
      const root = tmp();
      raws(root, 'ios', 'en-US', [1320, 2868]);
      raws(root, 'ipad', 'en-US', [2064, 2752]);
      expect(rawCaptures('appstore', root, 'en-US', 3)).toHaveLength(3);
      expect(rawCaptures('ipad', root, 'en-US', 3)).toHaveLength(3);
    });

    it('refuses an iPhone capture from a smaller simulator, naming the size it needs', () => {
      const root = tmp();
      raws(root, 'ios', 'en-US', [1206, 2622]);
      expect(() => rawCaptures('appstore', root, 'en-US', 3)).toThrow(/1206x2622.*1320x2868/s);
    });

    it('refuses an iPad capture from a smaller simulator', () => {
      const root = tmp();
      raws(root, 'ipad', 'en-US', [1640, 2360]);
      expect(() => rawCaptures('ipad', root, 'en-US', 3)).toThrow(/2064x2752/);
    });
  });

  describe('webRaws', () => {
    const size: [number, number] = [1080, 2400];

    function capture(root: string, dark: boolean): void {
      for (const stem of CAPTURED_STEMS) {
        const dir = path.join(root, 'android', WEB_LOCALE, dark ? 'dark' : '');
        write(path.join(dir, `${stem}.png`), png(...size));
      }
    }

    vaultIt('takes the dark set from the dark captures, not the light ones', () => {
      const root = tmp();
      capture(root, false);
      capture(root, true);
      const { raws, darkRaws } = webRaws('play', root);
      expect(darkRaws).toHaveLength(raws.length);
      for (const file of darkRaws) {
        expect(path.dirname(file)).toBe(path.join(root, 'android', WEB_LOCALE, 'dark'));
      }
    });

    vaultIt(
      'refuses a missing dark capture rather than drawing the light one on a dark stage',
      () => {
        const root = tmp();
        capture(root, false);
        expect(() => webRaws('play', root)).toThrow(/dark captures/);
      }
    );
  });
});

vaultDescribe('storeShotList', () => {
  /**
   * Scenario: the capture flow, the compositor and the validator each need the
   * store's shot list. It is held once (scripts/store/store-shots.ts) and the flow, a
   * YAML file, can only be checked by reading it.
   *
   * Expected behaviour: every shot a store lists is either taken by the flow or
   * composed after it, the flow takes nothing no store lists, and each list fits
   * the store's own screenshot count.
   */

  /**
   * The stem a step takes. The flow shoots through the store-shot helper, which
   * names the shot in SHOT; a direct screenshot names it by its path.
   */

  /** The stems the flow takes, in the order it takes them. */

  describe('the store shot list', () => {
    it.each(TARGETS)('%s takes only shots the flow captures or composition produces', (target) => {
      const taken = new Set(flowStems());
      for (const shot of shotsFor(target)) {
        if (shot.source === 'captured') expect(taken).toContain(shot.stem);
      }
    });

    it('is taken by the flow in the order the list gives, and nothing else is', () => {
      expect(flowStems()).toEqual(CAPTURED_STEMS);
    });

    it('takes the shots in the order feed, sections, map, activity, fitness, insights, strength, recording', () => {
      expect(CAPTURED_STEMS).toEqual([
        '01-feed',
        '02-section',
        '03-map',
        '04-activity',
        '05-fitness',
        '06-insights',
        '07-strength',
        '08-recording',
      ]);
    });

    it('numbers its stems in order, each once', () => {
      const stems = STORE_SHOTS.map((s) => s.stem);
      expect(new Set(stems).size).toBe(stems.length);
      stems.forEach((stem, i) => {
        expect(stem.startsWith(String(i + 1).padStart(2, '0') + '-')).toBe(true);
      });
    });

    it('puts the map, section and strength shots in both phone stores', () => {
      for (const target of ['play', 'appstore'] as const) {
        const stems = shotsFor(target).map((s) => s.stem);
        expect(stems).toEqual(expect.arrayContaining(['03-map', '02-section', '07-strength']));
      }
    });

    it.each(['play', 'ipad'] as const)(
      'carries every captured stem the App Store does on %s',
      (target) => {
        const captured = (t: StoreTarget) =>
          shotsFor(t)
            .filter((s) => s.source === 'captured')
            .map((s) => s.stem);
        expect(captured(target)).toEqual(captured('appstore'));
      }
    );

    it('keeps the privacy panel to the App Store', () => {
      expect(shotsFor('play').map((s) => s.stem)).not.toContain('10-privacy');
      expect(shotsFor('appstore').map((s) => s.stem)).toContain('10-privacy');
    });

    it('fits the number of phone screenshots each store accepts', () => {
      expect(shotsFor('play').length).toBeGreaterThanOrEqual(PLAY_PHONE_SHOTS.min);
      expect(shotsFor('play').length).toBeLessThanOrEqual(PLAY_PHONE_SHOTS.max);
      expect(shotsFor('appstore').length).toBeGreaterThanOrEqual(APPSTORE_PHONE_SHOTS.min);
      expect(shotsFor('appstore').length).toBeLessThanOrEqual(APPSTORE_PHONE_SHOTS.max);
    });

    it('gives every shot a layout', () => {
      for (const shot of STORE_SHOTS) expect(SHOT_LAYOUTS[shot.stem]).toBeDefined();
    });
  });

  describe('the capture flow', () => {
    const at = (needle: string) => {
      const i = FLOW.indexOf(needle);
      expect(i).toBeGreaterThan(-1);
      return i;
    };
    const shotAt = (stem: string) => at(`SHOT: "${stem}"`);

    it('sets the satellite style, 3D terrain and the heatmap before the map shot', () => {
      const shot = shotAt('03-map');
      expect(at('map-style-satellite')).toBeLessThan(shot);
      expect(at('terrain-3d-always')).toBeLessThan(shot);
      expect(at('map-toggle-heatmap')).toBeLessThan(shot);
    });

    it('closes the layers menu after the heatmap toggle and asserts it gone before the map shot', () => {
      const shot = shotAt('03-map');
      const heatmap = FLOW.lastIndexOf('map-toggle-heatmap', shot);
      const closed = FLOW.indexOf('helpers/close-map-layers.yaml', heatmap);
      expect(closed).toBeGreaterThan(heatmap);
      expect(FLOW.slice(closed, shot)).toMatch(/assertNotVisible:\s*\n\s+id: "map-layers-menu"/);
    });

    it('closes the ride popup and asserts it gone before the map shot', () => {
      const shot = shotAt('03-map');
      const closeTap = FLOW.lastIndexOf('activity-popup-close', shot);
      expect(closeTap).toBeGreaterThan(at('regional-map-ready'));
      expect(FLOW.slice(closeTap, shot)).toMatch(
        /assertNotVisible:\s*\n\s+id: "activity-popup-view-details"/
      );
    });

    it('frames the map on the Valais ride rather than the library default', () => {
      expect(FLOW.slice(0, shotAt('03-map'))).toContain('veloq://map?activity=demo-test-0');
    });

    it('scrolls the feed to its top before the feed shot', () => {
      const feed = FLOW.slice(0, shotAt('01-feed'));
      expect(feed).toContain('home-activity-list');
    });

    it('waits for the Insights routes line to clear before the insights shot', () => {
      const before = FLOW.slice(0, shotAt('06-insights'));
      expect(before.lastIndexOf('routes-sync-banner')).toBeGreaterThan(
        before.indexOf('insights-panel')
      );
    });

    it('refuses every shot while the routes sync banner is up', () => {
      const shots = STEPS.flatMap((step, i) => (shotStem(step) !== undefined ? [i] : []));
      expect(shots.length).toBeGreaterThan(0);
      for (const i of shots) {
        const guard = STEPS.slice(Math.max(0, i - 2), i);
        expect(guard).toContainEqual({ assertNotVisible: { id: 'routes-sync-banner' } });
      }
    });

    it('switches debug mode off again after the section shot, before the map and activity shots', () => {
      const section = shotAt('02-section');
      const debugOn = FLOW.indexOf(
        'checked: false\n    commands:\n      - tapOn:\n          id: "settings-debug-switch"'
      );
      expect(debugOn).toBeGreaterThan(-1);
      expect(debugOn).toBeLessThan(section);
      const map = shotAt('03-map');
      const offAgain = FLOW.indexOf(
        'checked: true\n    commands:\n      - tapOn:\n          id: "settings-debug-switch"',
        section
      );
      expect(offAgain).toBeGreaterThan(section);
      expect(offAgain).toBeLessThan(map);
      expect(FLOW.slice(offAgain, map)).toMatch(
        /assertNotVisible:\s*\n\s+id: "settings-debug-switch"/
      );
    });

    it('switches debug mode off, and asserts it reads off, before the first shot', () => {
      const first = shotAt('01-feed');
      const off = FLOW.indexOf('checked: true');
      expect(off).toBeGreaterThan(-1);
      expect(off).toBeLessThan(first);
      const asserted = FLOW.indexOf('checked: false\n', off);
      expect(asserted).toBeGreaterThan(off);
      expect(asserted).toBeLessThan(first);
    });
  });
});

vaultDescribe('storeShotPosition', () => {
  /**
   * Scenario: the recording shot shows a live map under the device's position. A
   * capture that sets none shows the capturing handset's real location on the
   * public site and in the store sets.
   *
   * Expected behaviour: the recording stem carries a mocked track inside the demo
   * library's bounds, a capture on an emulator or simulator plays it, and a
   * physical handset is refused because it cannot be given a position.
   */

  describe('the recording shot position', () => {
    it('is declared on the recording stem and no other', () => {
      const withPosition = STORE_SHOTS.filter((s) => s.position).map((s) => s.stem);
      expect(withPosition).toEqual(['08-recording']);
    });

    it('moves slower between one-second fixes than the recorder accepts for a ride', () => {
      const track = capturePosition('emulator')!;
      for (let i = 1; i < track.length; i++) {
        const [a, b] = [track[i - 1]!, track[i]!];
        const metresPerSecond = haversineDistance(a[0], a[1], b[0], b[1]);
        expect(metresPerSecond).toBeLessThan(getMaxPlausibleSpeed('Ride'));
      }
    });

    it('is a moving track of several fixes inside the demo library bounds', () => {
      const track = capturePosition('emulator');
      expect(track).not.toBeNull();
      expect(track!.length).toBeGreaterThanOrEqual(8);
      const b = demoBounds();
      for (const [lat, lng] of track!) {
        expect(lat).toBeGreaterThanOrEqual(b.minLat);
        expect(lat).toBeLessThanOrEqual(b.maxLat);
        expect(lng).toBeGreaterThanOrEqual(b.minLng);
        expect(lng).toBeLessThanOrEqual(b.maxLng);
      }
      track!.slice(1).forEach((c, i) => expect(c.join(',')).not.toBe(track![i]!.join(',')));
    });

    it('plays on a simulator too', () => {
      expect(capturePosition('simulator')).toEqual(capturePosition('emulator'));
    });

    it('is refused for a physical handset', () => {
      expect(() => capturePosition('physical')).toThrow(/physical/);
    });

    it('prints one "lat,lng" waypoint per line for the capture scripts', () => {
      const run = spawnSync(
        'npx',
        ['--no-install', 'tsx', 'scripts/store/store-shots.ts', 'track', 'emulator'],
        {
          cwd: ROOT,
          encoding: 'utf8',
        }
      );
      expect(run.status).toBe(0);
      const lines = run.stdout.trim().split('\n');
      expect(lines).toHaveLength(capturePosition('emulator')!.length);
      for (const line of lines) expect(line).toMatch(/^-?\d+\.\d+,-?\d+\.\d+$/);
    });
  });
});
