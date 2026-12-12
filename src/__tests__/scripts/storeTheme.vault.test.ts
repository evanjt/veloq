import * as path from 'node:path';
import {
  dims,
  phoneHtml,
  type Caption,
  featureHtml,
  makeCss,
} from '../../../scripts/store/store-templates';
import { CAPTIONS } from '../../../scripts/store/store-screenshots';
import { captureLocales } from '../../../scripts/store/store-locales';
import { PRIVACY_CAPTION, WIDGETS_CAPTION } from '../../../scripts/store/store-panels';
import { CAPTURED_STEMS, shotsFor, type StoreTarget } from '../../../scripts/store/store-shots';
import { loadFace, wrapLines } from '../../../scripts/store/store-text';
import {
  CAPTURE_SIZE,
  deviceFrame,
  insideRoundedRect,
  STORE_AVD,
  storeAvdConfig,
  storeDeviceRefusal,
  type DeviceKind,
  type ShotLayout,
} from '../../../scripts/store/store-device';
import { storePalette } from '../../../scripts/store/store-theme';
import * as fs from 'fs';
import * as pathStoreCompositeLook from 'path';
import { demoRoutes } from '@/shared/demo/routes/routes';
import { colourTokens } from '@/theme/colourTokens.generated';
import { trackLayer } from '../../../scripts/store/store-tracks';

const FONTS = path.resolve(__dirname, '../../../assets/fonts');

const bold = loadFace(path.join(FONTS, 'Manrope-Bold.ttf'));

const SLOTS: Record<StoreTarget, { width: number; height: number }> = {
  play: { width: 1080, height: 1920 },
  appstore: { width: 1320, height: 2868 },
  ipad: { width: 2064, height: 2752 },
};

const MARGIN = 0.97;

function lineCounts(caption: { cap: string }, target: StoreTarget) {
  const { width, height } = SLOTS[target];
  const d = dims(width, height, 'android');
  const box = (width - 2 * d.pad) * MARGIN;
  return {
    cap: wrapLines(bold, caption.cap, d.cap, box, -0.015),
  };
}

const SLOTSStoreDeviceFrame: { kind: DeviceKind; width: number; height: number }[] = [
  { kind: 'android', width: 1080, height: 1920 },
  { kind: 'iphone', width: 1320, height: 2868 },
  { kind: 'ipad', width: 2064, height: 2752 },
  { kind: 'android', width: 720, height: 1584 },
];

const frameFor = (kind: DeviceKind, width: number, height: number, layout: ShotLayout) => {
  const d = dims(width, height, kind);
  return { d, frame: deviceFrame(kind, d, layout) };
};

const ROOT = pathStoreCompositeLook.resolve(__dirname, '../../..');

const APP_FONTS = pathStoreCompositeLook.join(ROOT, 'assets', 'fonts');

const LOGO = pathStoreCompositeLook.join(ROOT, 'src', 'assets', 'logos', 'logo.svg');

const fontUrls = (html: string) =>
  [...html.matchAll(/url\('file:\/\/([^']+)'\)/g)].map((m) => m[1]);

const imageSources = (html: string) =>
  [...html.matchAll(/<img[^>]*src="file:\/\/([^"]+)"/g)].map((m) => m[1]);

const caption: Caption = { cap: 'Your activity\nhistory' };

const phone = (c: Caption) => phoneHtml(storePalette, dims(1080, 1920, 'android'), c, '/x.png');

const tokenHexes = new Set(
  [
    ...Object.values(colourTokens.light),
    ...Object.values(colourTokens.dark),
    '#FFFFFF',
    '#000000',
  ].map((v) => v.toUpperCase())
);

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',');

const tokenRgb = new Set([...tokenHexes].map(channels));

describe('store-templates', () => {
  describe('storeCaptionFit', () => {
    // Kerning is not read, so a line is held a little inside the box.

    describe('wrapLines', () => {
      const box = 400;

      it('breaks a Latin caption at spaces and keeps a short one on one line', () => {
        expect(wrapLines(bold, 'Short', 40, box)).toEqual(['Short']);
        const lines = wrapLines(bold, 'Fitness, fatigue and form for every ride', 40, box);
        expect(lines.length).toBeGreaterThan(1);
        expect(lines.join(' ')).toBe('Fitness, fatigue and form for every ride');
      });

      it('breaks wide characters anywhere but not before closing punctuation', () => {
        const text = '体能、疲劳与状态都在一张图上显示出来。';
        const lines = wrapLines(bold, text, 40, box);
        expect(lines.length).toBeGreaterThan(1);
        expect(lines.join('')).toBe(text);
        for (const line of lines) expect('、。'.includes(line[0] ?? '')).toBe(false);
      });

      it('refuses a character the face and the wide-character fallback both lack', () => {
        expect(() => wrapLines(bold, 'a\u0e01', 40, box)).toThrow(/U\+e01/);
      });
    });

    describe('store captions at slot width', () => {
      const locales = captureLocales().map((c) => c.play);
      const targets: StoreTarget[] = ['play', 'appstore', 'ipad'];

      it.each(locales)(
        '%s captions exactly the captured shots, with no hand-placed breaks',
        (play) => {
          const { shots } = CAPTIONS[play];
          expect(shots).toHaveLength(CAPTURED_STEMS.length);
          for (const shot of shots) expect(shot.cap).not.toContain('\n');
        }
      );

      it.each(locales)('%s has a headline within two lines for every shot', (play) => {
        for (const target of targets) {
          const stems = shotsFor(target)
            .filter((s) => s.source === 'captured')
            .map((s) => s.stem);
          for (const stem of stems) {
            const caption = CAPTIONS[play].shots[CAPTURED_STEMS.indexOf(stem)];
            expect(caption).toBeDefined();
            const lines = lineCounts(caption, target);
            const where = `${play} ${target} ${stem}: ${JSON.stringify(lines)}`;
            expect({ where, cap: lines.cap.length <= 2 }).toEqual({ where, cap: true });
          }
        }
      });

      it.each([
        ['widgets', WIDGETS_CAPTION],
        ['privacy', PRIVACY_CAPTION],
      ])('fits the %s panel caption on the App Store slot', (_name, caption) => {
        const lines = lineCounts(caption, 'appstore');
        expect(lines.cap.length).toBeLessThanOrEqual(2);
      });
    });
  });

  describe('storeDeviceFrame', () => {
    /**
     * Scenario: each store slot frames its capture in a device of its own class.
     *
     * Expected behaviour: a 'whole' device lies inside the canvas below the
     * headline, the outermost status bar glyphs lie inside the screen's rounded
     * corners, a tablet keeps its capture's aspect, and the rendered page draws
     * the camera cut-out of its class.
     */

    describe('store device frame', () => {
      it.each(SLOTSStoreDeviceFrame)(
        'fits the whole $kind device inside the $width x $height canvas',
        (slot) => {
          const { d, frame } = frameFor(slot.kind, slot.width, slot.height, 'whole');
          const left = (slot.width - frame.outerWidth) / 2;
          const top = d.pad + d.headH;
          expect(left).toBeGreaterThanOrEqual(0);
          expect(left + frame.outerWidth).toBeLessThanOrEqual(slot.width);
          expect(top + frame.outerHeight).toBeLessThanOrEqual(slot.height - d.pad);
        }
      );

      it('draws a Play phone at about two thirds of the canvas width', () => {
        const { frame } = frameFor('android', 1080, 1920, 'whole');
        expect(frame.outerWidth / 1080).toBeGreaterThan(0.62);
        expect(frame.outerWidth / 1080).toBeLessThan(0.7);
      });

      it.each(SLOTSStoreDeviceFrame.filter((s) => s.kind !== 'ipad'))(
        'lets a detail $kind device run off the bottom with its top intact',
        (slot) => {
          const { d, frame } = frameFor(slot.kind, slot.width, slot.height, 'detail');
          expect(frame.outerWidth).toBeGreaterThan(deviceFrame(slot.kind, d, 'whole').outerWidth);
          expect(d.pad + d.headH + frame.outerHeight).toBeGreaterThan(slot.height);
          expect(frame.outerWidth).toBeLessThanOrEqual(slot.width);
        }
      );

      it.each(SLOTSStoreDeviceFrame)(
        'keeps the $kind status bar glyphs inside the rounded screen',
        (slot) => {
          for (const layout of ['whole', 'detail'] as const) {
            const { frame } = frameFor(slot.kind, slot.width, slot.height, layout);
            for (const box of [frame.statusLeft, frame.statusRight]) {
              for (const [x, y] of [
                [box.left, box.top],
                [box.right, box.top],
                [box.left, box.bottom],
                [box.right, box.bottom],
              ] as const) {
                expect(
                  insideRoundedRect(x, y, frame.screenWidth, frame.screenHeight, frame.screenRadius)
                ).toBe(true);
              }
            }
          }
        }
      );

      it('starts the Android clock 25 px in on a 712 px wide capture', () => {
        const { frame } = frameFor('android', 1080, 1920, 'whole');
        expect(frame.statusLeft.left / frame.screenWidth).toBeCloseTo(25 / 712, 4);
      });

      it('gives the tablet its capture aspect with no cut-out', () => {
        const { frame } = frameFor('ipad', 2064, 2752, 'whole');
        const capture = CAPTURE_SIZE.ipad;
        expect(frame.screenWidth / frame.screenHeight).toBeCloseTo(
          capture.width / capture.height,
          2
        );
        expect(frame.cutout).toBeNull();
      });

      it('gives a phone a cut-out of its class', () => {
        expect(frameFor('android', 1080, 1920, 'whole').frame.cutout?.shape).toBe('circle');
        expect(frameFor('iphone', 1320, 2868, 'whole').frame.cutout?.shape).toBe('pill');
      });

      describe('rendered page', () => {
        const caption: Caption = { cap: 'Your activity\nhistory' };
        const html = (kind: DeviceKind, w: number, h: number, layout: ShotLayout) =>
          phoneHtml(storePalette, dims(w, h, kind), caption, '/x.png', layout);

        it('draws the camera cut-out and the frame size of the class', () => {
          const page = html('android', 1080, 1920, 'whole');
          const { frame } = frameFor('android', 1080, 1920, 'whole');
          expect(page).toContain('class="cutout circle"');
          expect(page).toContain(`--devh: ${frame.outerHeight}px`);
          expect(html('iphone', 1320, 2868, 'whole')).toContain('class="cutout pill"');
          expect(html('ipad', 2064, 2752, 'whole')).not.toContain('class="cutout');
        });
      });
    });

    describe('the Android store capture device', () => {
      it('accepts the named emulator and refuses a physical handset or another emulator', () => {
        expect(storeDeviceRefusal(`${STORE_AVD.name}\r\n`)).toBeNull();
        expect(storeDeviceRefusal('')).toContain('physical handset');
        expect(storeDeviceRefusal('Pixel_6_API_34')).toContain(STORE_AVD.name);
      });

      it('gives a screen 439 dp wide, the iPhone Pro Max layout width', () => {
        expect(Math.round((STORE_AVD.width * 160) / STORE_AVD.density)).toBe(439);
      });

      it('rewrites the size keys of a created config and leaves the others', () => {
        const created =
          'hw.lcd.density=420\nhw.lcd.height=2400\nhw.ramSize=2048\nhw.lcd.width=1080\n';
        const out = storeAvdConfig(created);
        expect(out).toContain(`hw.lcd.width=${STORE_AVD.width}`);
        expect(out).toContain(`hw.lcd.height=${STORE_AVD.height}`);
        expect(out).toContain(`hw.lcd.density=${STORE_AVD.density}`);
        expect(out).toContain('hw.ramSize=2048');
        expect(out.match(/hw\.lcd\.width/g)).toHaveLength(1);
        expect(storeAvdConfig(out)).toBe(out);
      });

      it('adds a size key the created config lacks', () => {
        expect(storeAvdConfig('hw.ramSize=2048\n')).toContain(`hw.lcd.width=${STORE_AVD.width}`);
      });
    });
  });
});

/**
 * Scenario: the store composites and the feature graphic are where a stranger
 * first meets the app, so they carry the app's own type, logo and colours.
 *
 * Expected behaviour: every template sets its type in the app's bundled
 * Manrope, the feature graphic draws the outlined logo file, the caption is
 * sentence case with no rule, every colour is a token, the headline stands alone
 * except on an achievement shot, and the line layer is drawn from the demo
 * library's own tracks.
 */

describe('store composite look', () => {
  it('sets every face from the fonts the app bundles', () => {
    const urls = fontUrls(makeCss(storePalette));
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(pathStoreCompositeLook.dirname(url)).toBe(APP_FONTS);
      expect(pathStoreCompositeLook.basename(url)).toMatch(/^Manrope-/);
      expect(fs.existsSync(url)).toBe(true);
    }
  });

  it('draws the logo file on the feature graphic instead of typesetting a wordmark', () => {
    const html = featureHtml(storePalette, 'A headline', 'A tagline', '/raw/01-feed.png');
    expect(imageSources(html)).toContain(LOGO);
    expect(html).not.toMatch(/class="wordmark"/);
  });

  it('keeps the phone composite on the same faces as the feature graphic', () => {
    expect(fontUrls(phone(caption))).toEqual(
      fontUrls(featureHtml(storePalette, 'A headline', 'A tagline', '/x.png'))
    );
  });

  it('carries no uppercase and no rule on any template', () => {
    for (const html of [
      phone(caption),
      featureHtml(storePalette, 'A headline', 'A tagline', '/x.png'),
    ]) {
      expect(html).not.toMatch(/uppercase/);
      expect(html).not.toMatch(/\.rule|class="rule"/);
    }
  });

  it('resolves every colour in the rendered CSS to a colour token', () => {
    for (const html of [
      phone(caption),
      featureHtml(storePalette, 'A headline', 'A tagline', '/x.png'),
    ]) {
      const hexes = html.match(/#[0-9a-fA-F]{6}\b/g) ?? [];
      const rgbas = [...html.matchAll(/rgba\((\d+), (\d+), (\d+), [\d.]+\)/g)].map(
        (m) => `${m[1]},${m[2]},${m[3]}`
      );
      expect(hexes.length + rgbas.length).toBeGreaterThan(0);
      for (const hex of hexes) expect(tokenHexes).toContain(hex.toUpperCase());
      for (const rgb of rgbas) expect(tokenRgb).toContain(rgb);
    }
  });

  it('renders the headline alone, with no kicker and no subtitle', () => {
    const html = phone(caption);
    expect(html).toContain('<div class="caption">');
    expect(html).not.toMatch(/class="(kicker|sub)/);
  });

  describe('track layer', () => {
    const layer = trackLayer(1080, 1920);

    it('draws only tracks of the demo library, every point projected from its own fixes', () => {
      expect(layer.lines.length).toBeGreaterThan(3);
      for (const line of layer.lines) {
        const route = demoRoutes.find((r) => r.id === line.routeId);
        expect(route).toBeDefined();
        expect(line.points.length).toBeGreaterThan(10);
        expect(line.points.length).toBeLessThanOrEqual(route!.coordinates.length);
        // North is up: the northernmost fix has the smallest y.
        const lats = route!.coordinates.map((c) => c[0]);
        const ys = line.points.map((p) => p[1]);
        const drawnNorth = ys.indexOf(Math.min(...ys)) / (ys.length - 1);
        const source = Math.round(drawnNorth * (lats.length - 1));
        const range = Math.max(...lats) - Math.min(...lats);
        expect(Math.max(...lats) - lats[source]!).toBeLessThan(range * 0.05);
      }
    });

    it('keeps every line inside the canvas and is deterministic', () => {
      for (const line of layer.lines) {
        for (const [x, y] of line.points) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(1080);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(y).toBeLessThanOrEqual(1920);
        }
      }
      expect(trackLayer(1080, 1920)).toEqual(layer);
    });

    it('is drawn behind everything at the palette line colour', () => {
      const html = phone(caption);
      expect(html).toContain(`stroke="${storePalette.line}"`);
      expect(html.indexOf('<svg class="tracks"')).toBeLessThan(html.indexOf('class="canvas"'));
    });
  });
});
