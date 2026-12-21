import * as fs from 'fs';
import * as os from 'os';
import * as path from 'node:path';
import { captureLocales } from '../../../scripts/store/store-locales';
import { installSets, rawCaptures } from '../../../scripts/store/store-screenshots';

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

    it('refuses a capture with nothing rendered rather than leaving its locales empty', () => {
      const fastlane = tmp();
      write(path.join(fastlane, 'screenshots/de-DE/01.jpg'), 'live');
      expect(() => installSets(tmp(), fastlane, [capture('de-DE')])).toThrow(/de-DE/);
      expect(fs.readFileSync(path.join(fastlane, 'screenshots/de-DE/01.jpg'), 'utf8')).toBe('live');
    });
  });

  describe('rawCaptures', () => {
    const STEMS = ['01-feed', '02-section', '03-map'];

    function raws(root: string, platform: string, play: string, size: [number, number]): void {
      for (const stem of STEMS) {
        write(path.join(root, platform, play, `${stem}.png`), png(size[0], size[1]));
      }
    }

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
});
