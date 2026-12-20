/**
 * Scenario: the app icon was drawn with rounded corners baked into the artwork,
 * so iOS flattened the transparent corners onto white and its own corner mask
 * showed white where the two curves part. The config also carried no Android
 * monochrome layer and no iOS dark or tinted variant, so themed and tinted
 * Home Screens fell back to the full-colour tile.
 *
 * Expected behaviour: the guard passes a complete icon set and refuses an
 * icon with any transparent pixel, an `ios.icon` without light, dark
 * and tinted images, a tinted image that is not opaque grayscale, and a
 * monochrome layer that is missing, more than one colour, or a solid tile.
 *
 * The logo sources once drew live text, so every render came out in whatever
 * font the machine substituted, and carried a gold of their own. The guard
 * also refuses a logo SVG holding a text element, a mark or ground gradient
 * whose stops are not the brand colours in appColours.json, and a splash
 * image that is not 400 wide or has no alpha channel.
 *
 * The web favicon was drawn by hand and kept a lighter blue after the brand
 * colour moved, and the Play store icon was rendered at 1024 where the store
 * takes 512. The guard refuses an icon, favicon or store icon whose ground is
 * not the brand colour, and a store icon that is not 512 square.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

const SCRIPT = join(__dirname, '../../../scripts/check-app-icons.mjs');

type Rgba = [number, number, number, number];

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** An 8-bit PNG whose pixel at (x, y) is `pixel(x, y)`, RGBA unless `alpha` is false. */
function image(
  width: number,
  height: number,
  pixel: (x: number, y: number) => Rgba,
  alpha = true
): Buffer {
  const channels = alpha ? 4 : 3;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = alpha ? 6 : 2;
  const raw = Buffer.alloc(height * (width * channels + 1));
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * channels + 1);
    for (let x = 0; x < width; x += 1) {
      raw.set(pixel(x, y).slice(0, channels), row + 1 + x * channels);
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A square 8-bit RGBA PNG. */
function png(size: number, pixel: (x: number, y: number) => Rgba): Buffer {
  return image(size, size, pixel);
}

/** The same arguments give the same image, and drawing a 1024 square pixel by
 *  pixel is most of a case's time, so each fixture is drawn once per file. A
 *  case that edits a fixture replaces the entry in its own table, never the buffer. */
function drawnOnce<A extends unknown[]>(draw: (...args: A) => Buffer): (...args: A) => Buffer {
  const drawn = new Map<string, Buffer>();
  return (...args) => {
    const key = JSON.stringify(args);
    let image = drawn.get(key);
    if (image === undefined) {
      image = draw(...args);
      drawn.set(key, image);
    }
    return image;
  };
}

const SIZE = 1024;
const inMark = (x: number, y: number) => x > 400 && x < 600 && y > 400 && y < 600;

const GROUND: Rgba = [32, 64, 96, 255];
const tile = drawnOnce((size: number = SIZE) => png(size, () => GROUND));
const roundedTile = drawnOnce(() =>
  png(SIZE, (x, y) => {
    const r = 192;
    const cx = Math.min(Math.max(x, r), SIZE - 1 - r);
    const cy = Math.min(Math.max(y, r), SIZE - 1 - r);
    return (x - cx) ** 2 + (y - cy) ** 2 > r * r ? [0, 0, 0, 0] : GROUND;
  })
);
/** A 48 favicon on a rounded tile, the way the generator draws the website's icon. */
const roundedFavicon = drawnOnce((colour: Rgba = GROUND) =>
  png(48, (x, y) => {
    const r = 9;
    const cx = Math.min(Math.max(x, r), 47 - r);
    const cy = Math.min(Math.max(y, r), 47 - r);
    return (x - cx) ** 2 + (y - cy) ** 2 > r * r ? [0, 0, 0, 0] : colour;
  })
);
const markOnClear = drawnOnce((colour: Rgba) =>
  png(SIZE, (x, y) => (inMark(x, y) ? colour : [0, 0, 0, 0]))
);
const markOnBlack = drawnOnce(() =>
  png(SIZE, (x, y) => (inMark(x, y) ? [255, 255, 255, 255] : [0, 0, 0, 255]))
);

const BRAND = {
  appColour: '#204060',
  appColourDeep: '#103050',
  notificationAccent: '#204060',
  markGold: '#E0C060',
  markGoldDeep: '#D0A030',
};

const splash = drawnOnce((width: number = 400, alpha: boolean = true) =>
  image(width, 156, (x) => (x > 100 && x < 300 ? [208, 160, 48, 255] : [0, 0, 0, 0]), alpha)
);

function gradient(id: string, from: string, to: string): string {
  return [
    `<linearGradient id="${id}">`,
    `<stop offset="0%" stop-color="${from}"/>`,
    `<stop offset="100%" stop-color="${to}"/>`,
    '</linearGradient>',
  ].join('');
}

/** A logo source as the generator writes it: an outlined mark, on a ground or not. */
function logo({
  mark = [BRAND.markGold, BRAND.markGoldDeep],
  ground = [BRAND.appColour, BRAND.appColourDeep] as string[] | null,
  body = '<path fill="url(#mark)" d="M0 0H10V10Z"/>',
} = {}): string {
  const defs =
    gradient('mark', mark[0], mark[1]) + (ground ? gradient('ground', ground[0], ground[1]) : '');
  const rect = ground ? '<rect width="10" height="10" fill="url(#ground)"/>' : '';
  return `<svg xmlns="http://www.w3.org/2000/svg"><defs>${defs}</defs>${rect}${body}</svg>\n`;
}

/** The files a complete icon set needs, by path. */
function completeImages(): Record<string, Buffer | string> {
  return {
    'art/icon.png': tile(),
    'art/icon-dark.png': markOnClear([255, 200, 0, 255]),
    'art/icon-tinted.png': markOnBlack(),
    'art/foreground.png': markOnClear([255, 200, 0, 255]),
    'art/monochrome.png': markOnClear([255, 255, 255, 255]),
    'art/splash.png': splash(),
    'art/favicon.png': roundedFavicon(),
    'config/fastlane/metadata/android/en-US/images/icon.png': tile(512),
    'src/theme/appColours.json': JSON.stringify(BRAND),
    'src/assets/logos/icon.svg': logo(),
    'src/assets/logos/splash.svg': logo({ ground: null }),
    'src/assets/logos/icon-tinted.svg': logo({
      ground: null,
      body: '<path fill="#FFFFFF" d="M0 0Z"/>',
    }),
  };
}

function completeConfig() {
  return {
    expo: {
      icon: './art/icon.png',
      web: { favicon: './art/favicon.png' },
      ios: {
        icon: {
          light: './art/icon.png',
          dark: './art/icon-dark.png',
          tinted: './art/icon-tinted.png',
        },
      },
      android: {
        adaptiveIcon: {
          foregroundImage: './art/foreground.png',
          monochromeImage: './art/monochrome.png',
          backgroundColor: '#123456',
        },
      },
      plugins: [
        'expo-web-browser',
        ['expo-splash-screen', { image: './art/splash.png', dark: { image: './art/splash.png' } }],
      ],
    },
  };
}

function runOn(
  config: unknown,
  images: Record<string, Buffer | string>
): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'app-icons-'));
  roots.push(root);
  writeFileSync(join(root, 'app.json'), JSON.stringify(config));
  for (const [path, bytes] of Object.entries(images)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), bytes);
  }
  try {
    const output = execFileSync('node', [SCRIPT, '--root', root], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60_000,
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

it('passes a complete icon set', () => {
  expect(runOn(completeConfig(), completeImages()).status).toBe(0);
});

it('refuses a rounded icon, a string ios.icon and a missing monochrome layer together', () => {
  const config = {
    expo: {
      icon: './art/icon.png',
      android: { adaptiveIcon: { foregroundImage: './art/foreground.png' } },
    },
  };
  const { status, output } = runOn(config, {
    'art/icon.png': roundedTile(),
    'art/foreground.png': markOnClear([255, 200, 0, 255]),
  });

  expect(status).toBe(1);
  expect(output).toMatch(/icon: art\/icon\.png has \d+ pixels? below full opacity/);
  expect(output).toContain('ios.icon');
  expect(output).toContain('monochromeImage');
});

it('refuses a light icon with a single transparent pixel', () => {
  const images = completeImages();
  images['art/icon.png'] = png(SIZE, (x, y) => (x === 0 && y === 0 ? [32, 64, 96, 254] : GROUND));

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('art/icon.png has 1 pixel below full opacity');
});

it('refuses an ios.icon that names its light image alone', () => {
  const config = completeConfig();
  config.expo.ios.icon = { light: './art/icon.png' } as typeof config.expo.ios.icon;

  const { status, output } = runOn(config, completeImages());

  expect(status).toBe(1);
  expect(output).toContain('ios.icon.dark');
  expect(output).toContain('ios.icon.tinted');
});

it('refuses an ios.icon naming a file that does not exist', () => {
  const images = completeImages();
  delete images['art/icon-dark.png'];

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('art/icon-dark.png');
});

it('refuses an iOS image that is not 1024 square', () => {
  const images = completeImages();
  images['art/icon-dark.png'] = png(512, () => [0, 0, 0, 0]);

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('art/icon-dark.png is 512x512');
});

it('refuses a tinted image on a transparent ground, which the build flattens onto white', () => {
  const images = completeImages();
  images['art/icon-tinted.png'] = markOnClear([255, 255, 255, 255]);

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('art/icon-tinted.png');
  expect(output).toContain('below full opacity');
});

it('refuses a tinted image carrying colour', () => {
  const images = completeImages();
  images['art/icon-tinted.png'] = png(SIZE, (x, y) =>
    inMark(x, y) ? [255, 200, 0, 255] : [0, 0, 0, 255]
  );

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('art/icon-tinted.png has');
  expect(output).toContain('not grayscale');
});

it('refuses a monochrome layer drawn in two colours', () => {
  const images = completeImages();
  images['art/monochrome.png'] = png(SIZE, (x, y) => {
    if (!inMark(x, y)) return [0, 0, 0, 0];
    return x < 500 ? [255, 255, 255, 255] : [255, 200, 0, 255];
  });

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('art/monochrome.png');
  expect(output).toContain('colours');
});

it('refuses a monochrome layer that is a solid tile', () => {
  const images = completeImages();
  images['art/monochrome.png'] = png(SIZE, () => [255, 255, 255, 255]);

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('art/monochrome.png');
  expect(output).toContain('transparent');
});

it('refuses a monochrome layer with no opaque pixel', () => {
  const images = completeImages();
  images['art/monochrome.png'] = png(SIZE, () => [0, 0, 0, 0]);

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('art/monochrome.png has no opaque pixel');
});

it('refuses a logo source that draws live text', () => {
  const images = completeImages();
  images['src/assets/logos/splash.svg'] = logo({
    ground: null,
    body: '<text font-family="Verdana" fill="url(#mark)">veloq</text>',
  });

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('src/assets/logos/splash.svg');
  expect(output).toContain('<text');
});

it('refuses a mark gradient that is not the gold pair in appColours.json', () => {
  const images = completeImages();
  images['src/assets/logos/icon.svg'] = logo({ mark: ['#FFD700', '#FFA500'] });

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('src/assets/logos/icon.svg');
  expect(output).toContain('#FFD700');
  expect(output).toContain(BRAND.markGold);
});

it('refuses a ground gradient that is not the brand blues in appColours.json', () => {
  const images = completeImages();
  images['src/assets/logos/icon.svg'] = logo({ ground: ['#5B9BD5', '#3A7AB8'] });

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('src/assets/logos/icon.svg');
  expect(output).toContain('#5B9BD5');
});

it('refuses a logo gradient the generator does not draw', () => {
  const images = completeImages();
  images['src/assets/logos/icon.svg'] = logo({
    body: `<defs>${gradient('goldtr', '#FFD700', '#FFA500')}</defs><path fill="url(#goldtr)" d="M0 0Z"/>`,
  });

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('goldtr');
});

it('refuses a set with no logo sources or no app colours to judge them by', () => {
  const images = completeImages();
  for (const path of Object.keys(images)) {
    if (path.startsWith('src/')) delete images[path];
  }

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('appColours.json');
  expect(output).toContain('src/assets/logos');
});

it('refuses a splash image at the wrong width', () => {
  const images = completeImages();
  images['art/splash.png'] = splash(512);

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('art/splash.png is 512 wide, not 400');
});

it('refuses a splash image with no alpha channel', () => {
  const images = completeImages();
  images['art/splash.png'] = splash(400, false);

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('art/splash.png has no alpha channel');
});

it('refuses a config with no splash image', () => {
  const config = completeConfig();
  config.expo.plugins = ['expo-web-browser'];

  const { status, output } = runOn(config, completeImages());

  expect(status).toBe(1);
  expect(output).toContain('expo-splash-screen');
});

it('refuses an icon whose ground is not the brand colour', () => {
  const images = completeImages();
  images['art/icon.png'] = png(SIZE, () => [91, 155, 213, 255]);

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('icon: art/icon.png has its ground at #5B9BD5');
  expect(output).toContain(BRAND.appColour);
});

it('refuses a favicon drawn in a blue the brand has left', () => {
  const images = completeImages();
  images['art/favicon.png'] = roundedFavicon([75, 139, 199, 255]);

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('web.favicon: art/favicon.png has its ground at #4B8BC7');
});

it('refuses a favicon with no opaque pixel to read a ground from', () => {
  const images = completeImages();
  images['art/favicon.png'] = png(48, () => [0, 0, 0, 0]);

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('web.favicon: art/favicon.png has no opaque ground');
});

it('refuses a Play store icon at 1024, which the store does not take', () => {
  const images = completeImages();
  images['config/fastlane/metadata/android/en-US/images/icon.png'] = tile(1024);

  const { status, output } = runOn(completeConfig(), images);

  expect(status).toBe(1);
  expect(output).toContain('images/icon.png is 1024x1024, not 512x512');
});

it('refuses a Play store icon in an old colour or missing', () => {
  const stale = completeImages();
  stale['config/fastlane/metadata/android/en-US/images/icon.png'] = png(512, () => [
    91, 155, 213, 255,
  ]);
  expect(runOn(completeConfig(), stale).output).toContain('has its ground at #5B9BD5');

  const missing = completeImages();
  delete missing['config/fastlane/metadata/android/en-US/images/icon.png'];
  const { status, output } = runOn(completeConfig(), missing);
  expect(status).toBe(1);
  expect(output).toContain('images/icon.png is not in the tree');
});
