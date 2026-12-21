import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import {
  imageErrors,
  readImageInfo,
  screenshotErrors,
  textFieldErrors,
} from '../../../scripts/validate-store-metadata';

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
  });
});
