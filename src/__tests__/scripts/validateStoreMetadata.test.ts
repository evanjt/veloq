import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import {
  imageErrors,
  keywordWarnings,
  listingBudgetErrors,
  listingFloorErrors,
  readImageInfo,
  screenshotErrors,
  shotListWarnings,
  storeFloors,
  textFieldErrors,
  unsupportedClaimsIn,
  validateMetadata,
} from '../../../scripts/validate-store-metadata';
import { uniqueStoreLocales } from '../../../scripts/store/store-locales';

function png(width: number, height: number, colourType: number): Buffer {
  const header = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colourType;
  const length = Buffer.alloc(4);
  length.writeUInt32BE(13, 0);
  const body = Buffer.concat([Buffer.from('IHDR'), ihdr]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body), 0);
  return Buffer.concat([header, length, body, crc]);
}

function jpeg(width: number, height: number): Buffer {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]);
  const sof = Buffer.alloc(19);
  sof[0] = 0xff;
  sof[1] = 0xc0;
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof]);
}

const root = path.resolve(__dirname, '../../..');

const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

const page = read('site/static/privacy/index.html');

const appJson = JSON.parse(read('app.json')).expo;

const appDependencies: Record<string, string> = JSON.parse(read('package.json')).dependencies;

type Lang = 'en' | 'es' | 'fr';

const LANGS: Lang[] = ['en', 'es', 'fr'];

function translationTables(): Record<Lang, Record<string, string>> {
  const m = page.match(/const translations = (\{[\s\S]*?\n {6}\});/);
  if (!m) throw new Error('the page carries no translations table');
  return new Function(`return ${m[1]}`)();
}

function markupText(key: string): string | null {
  const escaped = key.replace(/\./g, '\\.');
  const m = page.match(new RegExp(`data-i18n="${escaped}"[^>]*>([\\s\\S]*?)</(?:li|p|h2|h3)>`));
  return m ? m[1] : null;
}

const tables = translationTables();

type Capability = 'location' | 'bluetooth' | 'camera' | 'notifications' | 'purchases';

function pluginNames(): string[] {
  return (appJson.plugins as (string | [string, unknown])[]).map((p) =>
    Array.isArray(p) ? p[0] : p
  );
}

function declaredCapabilities(): Capability[] {
  const plugins = pluginNames();
  const androidPermissions: string[] = appJson.android.permissions ?? [];
  const iosModes: string[] = appJson.ios.infoPlist?.UIBackgroundModes ?? [];
  const found: Capability[] = [];
  if (
    androidPermissions.some((p) => /LOCATION/.test(p)) ||
    iosModes.includes('location') ||
    plugins.includes('expo-location')
  )
    found.push('location');
  if (plugins.includes('react-native-ble-plx')) found.push('bluetooth');
  if (plugins.includes('expo-camera')) found.push('camera');
  if (plugins.includes('expo-notifications') || androidPermissions.includes('POST_NOTIFICATIONS'))
    found.push('notifications');
  // The purchase library carries no config plugin, so its shipped dependency is the declaration.
  if ('react-native-iap' in appDependencies) found.push('purchases');
  return found;
}

const DISCLOSURE: Record<Capability, { key: string; phrase: Record<Lang, RegExp> }> = {
  location: {
    key: 'permissions.location',
    phrase: { en: /location/i, es: /ubicación/i, fr: /localisation/i },
  },
  bluetooth: {
    key: 'permissions.bluetooth',
    phrase: { en: /Bluetooth/, es: /Bluetooth/, fr: /Bluetooth/ },
  },
  camera: {
    key: 'permissions.camera',
    phrase: { en: /camera/i, es: /cámara/i, fr: /caméra/i },
  },
  notifications: {
    key: 'permissions.notifications',
    phrase: { en: /notification/i, es: /notificaci/i, fr: /notification/i },
  },
  purchases: {
    key: 'purchases.content',
    phrase: { en: /purchase/i, es: /compra/i, fr: /achat/i },
  },
};

describe('storeMetadataRules', () => {
  /**
   * Scenario: a release tag uploads the listing texts and images under
   * config/fastlane to both stores. A field over a store's published limit, a
   * screenshot at the wrong resolution or with an alpha channel, or a missing
   * App Store deliver file is refused by the store after the upload starts.
   *
   * Expected behaviour: the validator refuses each of those before anything is
   * sent, and warns about keyword choices that waste Apple's indexed words.
   */

  describe('textFieldErrors', () => {
    it('refuses a missing and an empty field', () => {
      expect(textFieldErrors('ios', 'xx', 'name.txt', null).map((e) => e.type)).toEqual([
        'missing_file',
      ]);
      expect(textFieldErrors('ios', 'xx', 'name.txt', '  \n').map((e) => e.type)).toEqual([
        'empty_file',
      ]);
    });

    it('holds each field to its store limit, counted in characters', () => {
      expect(textFieldErrors('ios', 'xx', 'subtitle.txt', 'x'.repeat(30))).toEqual([]);
      expect(
        textFieldErrors('ios', 'xx', 'subtitle.txt', 'x'.repeat(31)).map((e) => e.type)
      ).toEqual(['over_limit']);
      expect(textFieldErrors('android', 'xx', 'short_description.txt', 'é'.repeat(80))).toEqual([]);
      expect(
        textFieldErrors('android', 'xx', 'short_description.txt', 'x'.repeat(81)).map((e) => e.type)
      ).toEqual(['over_limit']);
      expect(
        textFieldErrors('ios', 'xx', 'promotional_text.txt', 'x'.repeat(171)).map((e) => e.type)
      ).toEqual(['over_limit']);
    });

    it('does not count the trailing newline against a field limit', () => {
      expect(textFieldErrors('android', 'xx', 'title.txt', `${'x'.repeat(30)}\n`)).toEqual([]);
    });

    vaultIt('leaves a field with no published limit unbounded', () => {
      expect(textFieldErrors('ios', 'xx', 'support_url.txt', 'x'.repeat(5000))).toEqual([]);
    });
  });

  describe('keywordWarnings', () => {
    vaultIt('warns about a keyword that repeats the name, subtitle or category', () => {
      expect(
        keywordWarnings('xx', 'kayak,paddle,river', 'Paddlelog', 'River trips', 'SPORTS')
      ).toEqual([expect.stringContaining("'river'")]);
      expect(keywordWarnings('xx', 'kayak,sports', 'Paddlelog', 'Trips', 'SPORTS')).toEqual([
        expect.stringContaining("'sports'"),
      ]);
    });

    vaultIt('warns about a word placed twice and a space after a comma', () => {
      expect(keywordWarnings('xx', 'canoe trip,trip', 'Paddlelog', 'Logs', '')).toEqual([
        expect.stringContaining("'trip' appears twice"),
      ]);
      expect(keywordWarnings('xx', 'canoe, kayak', 'Paddlelog', 'Logs', '')).toEqual([
        expect.stringContaining('Space after comma'),
      ]);
    });

    vaultIt('warns when the field fits in characters but not in bytes', () => {
      const kana = 'カヌー'.repeat(33);
      expect(keywordWarnings('xx', kana, 'Paddlelog', 'Logs', '')).toEqual([
        expect.stringContaining('bytes'),
      ]);
    });

    vaultIt('passes a keyword set with no wasted word', () => {
      expect(
        keywordWarnings('xx', 'canoe,kayak,portage', 'Paddlelog', 'Lake trips', 'SPORTS')
      ).toEqual([]);
    });
  });

  describe('readImageInfo', () => {
    it('reads a PNG header and its alpha channel', () => {
      expect(readImageInfo(png(1320, 2868, 2))).toEqual({
        width: 1320,
        height: 2868,
        hasAlpha: false,
      });
      expect(readImageInfo(png(512, 512, 6))?.hasAlpha).toBe(true);
      expect(readImageInfo(png(512, 512, 4))?.hasAlpha).toBe(true);
    });

    it('reads a JPEG frame header past the segments before it', () => {
      expect(readImageInfo(jpeg(1080, 1920))).toEqual({
        width: 1080,
        height: 1920,
        hasAlpha: false,
      });
    });

    vaultIt('reads nothing from a file that is neither', () => {
      expect(readImageInfo(Buffer.from('not an image'))).toBeNull();
    });
  });

  describe('imageErrors', () => {
    const phone = { width: 1080, height: 1920 };

    it('refuses a wrong size and an alpha channel where the store forbids one', () => {
      expect(imageErrors('android', 'xx', 'a.png', png(720, 1584, 2), phone, false)).toEqual([
        expect.objectContaining({ type: 'image_size' }),
      ]);
      expect(imageErrors('android', 'xx', 'a.png', png(1080, 1920, 6), phone, false)).toEqual([
        expect.objectContaining({ type: 'image_alpha' }),
      ]);
      expect(imageErrors('android', 'xx', 'a.png', Buffer.from('x'), phone, false)).toEqual([
        expect.objectContaining({ type: 'image_unreadable' }),
      ]);
    });

    it('accepts an exact size, and alpha where it is allowed', () => {
      expect(imageErrors('android', 'xx', 'a.png', png(1080, 1920, 2), phone, false)).toEqual([]);
      expect(imageErrors('android', 'xx', 'a.png', png(1080, 1920, 6), phone, true)).toEqual([]);
    });
  });

  describe('screenshotErrors', () => {
    let root: string;

    beforeEach(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-shots-'));
    });

    afterEach(() => {
      fs.rmSync(root, { recursive: true, force: true });
    });

    function write(rel: string, data: Buffer) {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), data);
    }

    function writeNumbered(dir: string, count: number, prefix: string, data: Buffer) {
      for (let i = 1; i <= count; i++) {
        write(`${dir}/${prefix}${String(i).padStart(2, '0')}.png`, data);
      }
    }

    vaultIt('is quiet about an absent tree unless screenshots are required', () => {
      const dirs = {
        metadataDir: path.join(root, 'metadata'),
        screenshotsDir: path.join(root, 's'),
      };
      expect(screenshotErrors('ios', 'xx', dirs, false)).toEqual([]);
      expect(screenshotErrors('ios', 'xx', dirs, true).map((e) => e.type)).toEqual([
        'missing_screenshots',
      ]);
      expect(screenshotErrors('android', 'xx', dirs, true).map((e) => e.type)).toEqual([
        'missing_screenshots',
        'missing_screenshots',
      ]);
    });

    it('holds a present Play tree to its counts and sizes', () => {
      const dirs = {
        metadataDir: path.join(root, 'metadata'),
        screenshotsDir: path.join(root, 's'),
      };
      write('metadata/android/xx/images/phoneScreenshots/1.png', png(1080, 1920, 2));
      expect(screenshotErrors('android', 'xx', dirs, false).map((e) => e.type)).toEqual([
        'screenshot_count',
      ]);
      write('metadata/android/xx/images/phoneScreenshots/2.png', png(720, 1584, 2));
      write('metadata/android/xx/images/featureGraphic.png', png(1024, 500, 2));
      write('metadata/android/xx/images/icon.png', png(512, 512, 6));
      expect(screenshotErrors('android', 'xx', dirs, true).map((e) => e.type)).toEqual([
        'image_size',
      ]);
    });

    it('requires the iPad class beside the iPhone set at release', () => {
      const dirs = {
        metadataDir: path.join(root, 'metadata'),
        screenshotsDir: path.join(root, 's'),
      };
      writeNumbered('s/xx', 8, '', png(1320, 2868, 2));
      expect(screenshotErrors('ios', 'xx', dirs, false)).toEqual([]);
      expect(screenshotErrors('ios', 'xx', dirs, true).map((e) => e.type)).toEqual([
        'missing_screenshots',
      ]);
      write('s/xx/ipad-01-feed.png', png(2064, 2752, 2));
      expect(screenshotErrors('ios', 'xx', dirs, true)).toEqual([]);
    });

    vaultIt('holds the iPhone set between the captured shots and the App Store list', () => {
      const dirs = {
        metadataDir: path.join(root, 'metadata'),
        screenshotsDir: path.join(root, 's'),
      };
      writeNumbered('s/xx', 7, '', png(1320, 2868, 2));
      expect(screenshotErrors('ios', 'xx', dirs, false).map((e) => e.type)).toEqual([
        'screenshot_count',
      ]);
      writeNumbered('s/xx', 8, '', png(1320, 2868, 2));
      expect(screenshotErrors('ios', 'xx', dirs, false)).toEqual([]);
      writeNumbered('s/xx', 10, '', png(1320, 2868, 2));
      expect(screenshotErrors('ios', 'xx', dirs, false)).toEqual([]);
      writeNumbered('s/xx', 11, '', png(1320, 2868, 2));
      expect(screenshotErrors('ios', 'xx', dirs, false).map((e) => e.type)).toEqual([
        'screenshot_count',
      ]);
    });

    describe('the shot list', () => {
      const dirs = () => ({
        metadataDir: path.join(root, 'metadata'),
        screenshotsDir: path.join(root, 's'),
      });
      const playDir = 'metadata/android/xx/images/phoneScreenshots';

      vaultIt('warns when a Play set holds fewer shots than the list', () => {
        writeNumbered(playDir, 7, '', png(1080, 1920, 2));
        expect(shotListWarnings('android', 'xx', dirs())).toEqual([
          expect.stringContaining('the shot list has 8 (missing 08)'),
        ]);
      });

      vaultIt('is quiet about a Play set that matches the list', () => {
        writeNumbered(playDir, 8, '', png(1080, 1920, 2));
        expect(shotListWarnings('android', 'xx', dirs())).toEqual([]);
      });

      vaultIt('warns when a Play set has the right count but the wrong numbering', () => {
        writeNumbered(playDir, 7, '', png(1080, 1920, 2));
        write(`${playDir}/09.png`, png(1080, 1920, 2));
        expect(shotListWarnings('android', 'xx', dirs())).toEqual([
          expect.stringContaining('(missing 08; unexpected 09)'),
        ]);
      });

      vaultIt('warns when an iPad set holds fewer shots than the list', () => {
        writeNumbered('s/xx', 3, 'ipad-', png(2064, 2752, 2));
        expect(shotListWarnings('ios', 'xx', dirs())).toEqual([
          expect.stringContaining('the shot list has 8'),
        ]);
      });

      vaultIt('is quiet about a store set that is absent', () => {
        expect(shotListWarnings('ios', 'xx', dirs())).toEqual([]);
        expect(shotListWarnings('android', 'xx', dirs())).toEqual([]);
      });
    });
  });

  describe('listingBudgetErrors', () => {
    const section = (title: string, body: string) => `${title}\n${body}`;
    const listing = (bodies: string[]) =>
      [
        'Opening line.',
        ...['Record', 'Insights', 'Maps', 'Routes', 'Charts', 'Fitness', 'Strength', 'Widgets'].map(
          (t, i) => section(t, bodies[i] ?? 'Short line.')
        ),
        section('Notifications', 'Short line.'),
        section('Backups', 'Short line.'),
        section('Privacy', 'Short line.'),
        'Closing line.',
      ].join('\n\n');

    vaultIt('passes a listing of short feature lines', () => {
      expect(listingBudgetErrors('en-AU', listing([]))).toEqual([]);
    });

    vaultIt('refuses one feature section that has grown into a paragraph', () => {
      const errors = listingBudgetErrors('en-AU', listing(['x'.repeat(121)]));
      expect(errors.map((e) => e.type)).toEqual(['over_budget']);
      expect(errors[0]?.message).toContain('Record');
    });

    vaultIt('accepts a feature line at the ceiling', () => {
      expect(listingBudgetErrors('en-AU', listing(['x'.repeat(120)]))).toEqual([]);
    });

    vaultIt('refuses a description that has grown back toward the store limit', () => {
      const long = Array.from({ length: 8 }, () => 'x'.repeat(120));
      const text = `${listing(long)}\n\n${'y'.repeat(500)}`;
      expect(listingBudgetErrors('en-AU', text).map((e) => e.message)).toEqual([
        expect.stringContaining('description'),
      ]);
    });

    vaultIt(
      'gives a longer language a larger ceiling than English and a denser one a smaller',
      () => {
        const line = 'x'.repeat(150);
        expect(listingBudgetErrors('en-AU', listing([line])).length).toBe(1);
        expect(listingBudgetErrors('de-DE', listing([line]))).toEqual([]);
        expect(listingBudgetErrors('zh-Hans', listing(['x'.repeat(80)])).length).toBe(1);
      }
    );

    vaultIt('reads a Play description whose section titles are bold', () => {
      const bold = listing(['x'.repeat(121)]).replace(/^(Record)$/m, '<b>$1</b>');
      expect(listingBudgetErrors('en-AU', bold).map((e) => e.type)).toEqual(['over_budget']);
    });
  });

  describe('listingFloorErrors', () => {
    let root: string;

    beforeEach(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-floor-'));
    });

    afterEach(() => {
      fs.rmSync(root, { recursive: true, force: true });
    });

    function write(rel: string, text: string) {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), text);
    }

    const floors = { ios: '16.4', android: '7.0' };

    vaultIt(
      'refuses an iOS description that leaves out the floor and passes one that names it',
      () => {
        write('ios/en-AU/description.txt', 'Closing line.\n\nRequires iOS 16.4 or later.');
        write('ios/de-DE/description.txt', 'Schlusszeile.\n\nNennt keine Version.');
        expect(listingFloorErrors(root, floors).map((e) => [e.platform, e.locale, e.type])).toEqual(
          [['ios', 'de-DE', 'floor_not_stated']]
        );
      }
    );

    vaultIt('holds each Play full description to the Android floor the same way', () => {
      write('android/en-AU/full_description.txt', 'Requires Android 7.0 or later.');
      write('android/de-DE/full_description.txt', 'Nennt keine Version.');
      expect(listingFloorErrors(root, floors).map((e) => [e.platform, e.locale, e.type])).toEqual([
        ['android', 'de-DE', 'floor_not_stated'],
      ]);
    });

    vaultIt(
      'is quiet about a locale with no description on disk, which the field check reports',
      () => {
        expect(listingFloorErrors(root, floors)).toEqual([]);
      }
    );

    vaultIt('reads both floors from the expo-build-properties plugin in app.json', () => {
      expect(
        storeFloors({
          expo: {
            plugins: [
              'expo-notifications',
              [
                'expo-build-properties',
                { android: { minSdkVersion: 24 }, ios: { deploymentTarget: '16.4' } },
              ],
            ],
          },
        })
      ).toEqual({ ios: '16.4', android: '7.0' });
    });

    vaultIt(
      'refuses an app.json that states no iOS deployment target or an unnamed Android level',
      () => {
        expect(() => storeFloors({ expo: { plugins: [] } })).toThrow('deploymentTarget');
        expect(() =>
          storeFloors({
            expo: {
              plugins: [
                [
                  'expo-build-properties',
                  { android: { minSdkVersion: 99 }, ios: { deploymentTarget: '16.4' } },
                ],
              ],
            },
          })
        ).toThrow('99');
      }
    );
  });

  describe('unsupportedClaimsIn', () => {
    vaultIt('refuses a listing that sends activity data or wellness to iCloud Drive', () => {
      expect(
        unsupportedClaimsIn(
          'Backups of settings and sections to a folder, iCloud Drive or WebDAV. Your activity data to iCloud Drive.'
        )
      ).toEqual(['iCloud backup of activity data']);
      expect(
        unsupportedClaimsIn(
          'Backups of settings and sections to a folder, iCloud Drive or WebDAV. Wellness in iCloud Drive.'
        )
      ).toEqual(['iCloud backup of activity data']);
    });

    vaultIt('passes a listing that names iCloud Drive for the metadata alone', () => {
      expect(
        unsupportedClaimsIn(
          'Backups of settings and sections to a folder, iCloud Drive or WebDAV. Activity and wellness: optional.'
        )
      ).toEqual([]);
    });

    vaultIt('passes a backup line that names a folder you pick and a WebDAV server', () => {
      expect(
        unsupportedClaimsIn(
          'Automatic backups of your settings and section edits to a folder you pick or a WebDAV server.'
        )
      ).toEqual([]);
    });
  });

  describe('the repository listings', () => {
    vaultIt('pass every field limit and deliver file check', () => {
      expect(validateMetadata().map((e) => e.message)).toEqual([]);
    });

    vaultIt('carry an App Store listing for every store locale, en-CA included', () => {
      expect(uniqueStoreLocales('ios')).toContain('en-CA');
    });
  });
});

vaultDescribe('privacyPageDisclosesCollection', () => {
  /**
   * Scenario: the store review reads the privacy page against the permissions
   * the build declares and the data the sign-in worker keeps.
   * Expected behaviour: while the page says the worker keeps an athlete ID and
   * an IP address, no language claims nothing is collected or that a tile
   * request carries nothing identifying; and every sensitive capability the app
   * declares has its own line on the page, in the markup and in the English,
   * Spanish and French tables.
   */

  describe('the privacy page claims no less collection than the app does', () => {
    it('names the athlete ID and IP address the sign-in worker keeps', () => {
      for (const lang of LANGS) {
        expect(tables[lang]['thirdParty.cloudflare.item2']).toMatch(/athlete|atleta|athlète/i);
        expect(tables[lang]['thirdParty.cloudflare.item3']).toMatch(/\bIP\b/);
      }
    });

    it('makes no claim the listings are refused, in any language', () => {
      // The page must name iCloud Drive to say earlier backups there are read and none is written.
      const withoutIcloudItem = page
        .split('\n')
        .filter(
          (line) => !line.includes('"backup.icloud"') && !line.includes('data-i18n="backup.icloud"')
        )
        .join('\n');
      expect(unsupportedClaimsIn(withoutIcloudItem)).toEqual([]);
    });

    it('says what a tile request carries in every language', () => {
      for (const lang of LANGS) {
        expect(tables[lang]['thirdParty.maps.desc']).toMatch(/\bIP\b/);
      }
      expect(markupText('thirdParty.maps.desc')).toMatch(/\bIP\b/);
    });
  });

  describe('every sensitive capability the app declares is on the privacy page', () => {
    it('finds the capabilities the build declares', () => {
      expect(declaredCapabilities()).toEqual([
        'location',
        'bluetooth',
        'camera',
        'notifications',
        'purchases',
      ]);
    });

    it.each(declaredCapabilities())('%s has a line in the markup and every table', (capability) => {
      const { key, phrase } = DISCLOSURE[capability];
      expect(markupText(key)).toMatch(phrase.en);
      for (const lang of LANGS) {
        expect(tables[lang][key]).toMatch(phrase[lang]);
      }
    });

    it('every key the markup shows is translated in every table', () => {
      const keys = [...page.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
      for (const lang of LANGS) {
        expect(keys.filter((k) => !(k in tables[lang]))).toEqual([]);
      }
    });
  });
});
