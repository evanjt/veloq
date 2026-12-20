/**
 * Scenario: the screenshot tool builds the connect page, serves it a scripted
 * phone holding the demo library and captures routes in each colour scheme.
 * A capture that never draws is reported, the others are still written, and
 * the run exits non-zero.
 *
 * Expected behaviour: one PNG per route, size and scheme, of the size asked,
 * that is not one flat colour, and an index that names each of them. The light
 * and dark captures of one route differ. A failed capture is named in the
 * report and fails the exit status.
 *
 * Runs with `npm run test:map-pages-captures`, which needs a Chromium.
 */

import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

import {
  ROUTES,
  SIZES,
  captureScreenshots,
  exitStatus,
  type Capture,
} from '../../../scripts/connect-screenshots';
import { phoneScript } from '../__shared__/connectPhoneScripts';
import {
  buildPage,
  describeWithChromium,
  findChromium,
  launchConnectBrowser,
} from '../__shared__/headlessConnectPage';

const chromium = findChromium();

/** The size and the distinct pixel values of a PNG of 8-bit RGB or RGBA rows. */
function inspect(file: string) {
  const bytes = readFileSync(file);
  expect(bytes.subarray(1, 4).toString('ascii')).toBe('PNG');
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const colourType = bytes[25];
  const channels = colourType === 6 ? 4 : 3;
  const data: Buffer[] = [];
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at);
    if (bytes.subarray(at + 4, at + 8).toString('ascii') === 'IDAT') {
      data.push(bytes.subarray(at + 8, at + 8 + length));
    }
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const seen = new Set<string>();
  const stride = 1 + width * channels;
  for (let row = 0; row < height; row += 7) {
    seen.add(raw.subarray(row * stride + 1, row * stride + 1 + width * channels).toString('hex'));
  }
  return { width, height, rows: seen.size, raw };
}

describeWithChromium('the connect screenshot tool', () => {
  let out: string;
  beforeEach(() => {
    out = mkdtempSync(join(tmpdir(), 'connect-shots-'));
  });
  afterEach(() => rmSync(out, { recursive: true, force: true }));

  /** Each page wrote its light and dark PNG and axe report at 1280, and the two schemes differ. */
  function expectDrawn(pages: string[]) {
    const expected = pages.flatMap((page) => [
      `${page}-1280-dark.axe.json`,
      `${page}-1280-dark.png`,
      `${page}-1280-light.axe.json`,
      `${page}-1280-light.png`,
    ]);
    expect(readdirSync(out).sort()).toEqual([...expected, 'index.html'].sort());
    for (const page of pages) {
      const light = inspect(join(out, `${page}-1280-light.png`));
      const dark = inspect(join(out, `${page}-1280-dark.png`));
      for (const shot of [light, dark]) {
        expect([shot.width, shot.height]).toEqual([1280, 800]);
        expect(shot.rows).toBeGreaterThan(20);
      }
      expect(light.raw.equals(dark.raw)).toBe(false);
    }
  }

  it('writes a non-blank PNG of each route, size and scheme and an index naming them', async () => {
    const report = await captureScreenshots({
      out,
      routes: ['feed', 'routes', 'pairing'],
      sizes: [{ width: 1280, height: 800 }],
      chromium: chromium as string,
    });
    expect(report.failed).toEqual([]);
    expect(exitStatus(report)).toBe(0);
    const files = readdirSync(out).sort();
    expect(files).toEqual([
      'feed-1280-dark.axe.json',
      'feed-1280-dark.png',
      'feed-1280-light.axe.json',
      'feed-1280-light.png',
      'index.html',
      'pairing-1280-dark.axe.json',
      'pairing-1280-dark.png',
      'pairing-1280-light.axe.json',
      'pairing-1280-light.png',
      'routes-1280-dark.axe.json',
      'routes-1280-dark.png',
      'routes-1280-light.axe.json',
      'routes-1280-light.png',
    ]);
    for (const name of ['feed', 'routes', 'pairing']) {
      const light = inspect(join(out, `${name}-1280-light.png`));
      const dark = inspect(join(out, `${name}-1280-dark.png`));
      for (const shot of [light, dark]) {
        expect([shot.width, shot.height]).toEqual([1280, 800]);
        expect(shot.rows).toBeGreaterThan(20);
      }
      expect(light.raw.equals(dark.raw)).toBe(false);
    }
    const index = readFileSync(join(out, 'index.html'), 'utf8');
    expect(index).toContain('feed-1280-light.png');
    expect(index).toContain('pairing-1280-dark.png');
  }, 180_000);

  it('reports a capture that never draws, still writes the others, and exits non-zero', async () => {
    const report = await captureScreenshots({
      out,
      routes: ['absent', 'feed'],
      captures: {
        absent: { ready: `document.querySelector('#no-such-screen') !== null` },
        feed: ROUTES.feed as NonNullable<(typeof ROUTES)['feed']>,
      },
      sizes: [{ width: 1280, height: 800 }],
      timeoutMs: 8_000,
      chromium: chromium as string,
    });
    expect(report.failed.map((failure) => `${failure.name} ${failure.scheme}`)).toEqual([
      'absent light',
      'absent dark',
    ]);
    expect(report.written).toEqual(['feed-1280-light.png', 'feed-1280-dark.png']);
    expect(readdirSync(out).sort()).toEqual([
      'feed-1280-dark.axe.json',
      'feed-1280-dark.png',
      'feed-1280-light.axe.json',
      'feed-1280-light.png',
      'index.html',
    ]);
    expect(exitStatus(report)).toBe(1);
  }, 120_000);

  it('writes a PNG of each detail page the demo library answers, in each scheme', async () => {
    const pages = [
      'route',
      'section',
      'section-edit-bounds',
      'strength',
      'strength-muscle',
      'exercises',
      'exercises-selected',
      'recordings',
      'recording',
      'workouts',
      'workouts-edit',
      'live',
      'settings',
      'compare-activities',
      'behind-routes',
      'compare-sections',
    ];
    const report = await captureScreenshots({
      out,
      routes: pages,
      sizes: [{ width: 1280, height: 800 }],
      chromium: chromium as string,
    });
    expect(report.failed).toEqual([]);
    expectDrawn(pages);
  }, 900_000);

  it('writes a PNG of each section and route panel the demo library answers, in each scheme', async () => {
    const pages = [
      'route-years',
      'section-years',
      'section-splits',
      'section-moves-with',
      'section-efficiency',
    ];
    const report = await captureScreenshots({
      out,
      routes: pages,
      sizes: [{ width: 1280, height: 800 }],
      chromium: chromium as string,
    });
    expect(report.failed).toEqual([]);
    expectDrawn(pages);
  }, 600_000);

  it('fails the run, naming the capture it repeats, when two captures draw the same PNG', async () => {
    const backup = ROUTES['library-backup'] as Capture;
    const report = await captureScreenshots({
      out,
      routes: ['library-backup', 'library-backup-again'],
      captures: { 'library-backup': backup, 'library-backup-again': { ...backup } },
      sizes: [{ width: 1280, height: 800 }],
      chromium: chromium as string,
    });
    expect(report.failed.map((failure) => `${failure.name} ${failure.scheme}`)).toEqual([
      'library-backup-again light',
      'library-backup-again dark',
    ]);
    expect(report.failed[0]?.message).toContain('library-backup');
    expect(exitStatus(report)).toBe(1);
  }, 120_000);

  it('refuses a route it does not know', async () => {
    await expect(
      captureScreenshots({ out, routes: ['nowhere'], chromium: chromium as string })
    ).rejects.toThrow(/nowhere/);
  });

  it('captures at the three large-screen sizes by default', () => {
    expect(SIZES).toEqual([
      { width: 1440, height: 900 },
      { width: 1920, height: 1080 },
      { width: 2560, height: 1440 },
    ]);
  });

  it('fails the run, by name and rule, when a route has a serious accessibility violation', async () => {
    const scratch: Capture = {
      hash: '#/feed',
      ready: ROUTES.feed?.ready as string,
      then: {
        do: `document.querySelector('#feed-scroll').append(Object.assign(document.createElement('button'), { className: 'scratch-unlabelled' }))`,
        until: `document.querySelector('.scratch-unlabelled') !== null`,
      },
    };
    const report = await captureScreenshots({
      out,
      routes: ['scratch'],
      captures: { scratch },
      sizes: [{ width: 1280, height: 800 }],
      chromium: chromium as string,
    });
    expect(report.failed.map((failure) => `${failure.name} ${failure.scheme}`)).toEqual([
      'scratch light',
      'scratch dark',
    ]);
    expect(report.failed[0]?.message).toContain('button-name');
    expect(exitStatus(report)).toBe(1);
    const violations = JSON.parse(readFileSync(join(out, 'scratch-1280-light.axe.json'), 'utf8'));
    expect(violations.map((violation: { id: string }) => violation.id)).toContain('button-name');
  }, 120_000);

  it('fails the run, by name, when a badge cuts its label short', async () => {
    const scratch: Capture = {
      hash: '#/feed',
      ready: ROUTES.feed?.ready as string,
      then: {
        do: `(() => { const box = document.createElement('span'); box.setAttribute('data-kit', 'badge'); box.className = 'scratch-clipped'; box.textContent = 'Clipped status label far too long for its box'; box.style.cssText = 'display:inline-block;width:40px;white-space:nowrap;overflow:hidden'; document.querySelector('#feed-scroll').append(box); })()`,
        until: `document.querySelector('.scratch-clipped') !== null`,
      },
    };
    const report = await captureScreenshots({
      out,
      routes: ['scratch'],
      captures: { scratch },
      sizes: [{ width: 1280, height: 800 }],
      chromium: chromium as string,
    });
    expect(report.failed.map((failure) => `${failure.name} ${failure.scheme}`)).toEqual([
      'scratch light',
      'scratch dark',
    ]);
    expect(report.failed[0]?.message).toContain('Clipped status label');
    expect(exitStatus(report)).toBe(1);
  }, 120_000);

  it('passes the workout editor at a large screen in both schemes, with no contrast failure', async () => {
    const report = await captureScreenshots({
      out,
      routes: ['workouts-edit'],
      sizes: [{ width: 1440, height: 900 }],
      chromium: chromium as string,
    });
    expect(report.failed).toEqual([]);
    expect(exitStatus(report)).toBe(0);
    for (const scheme of ['light', 'dark']) {
      const violations = JSON.parse(
        readFileSync(join(out, `workouts-edit-1440-${scheme}.axe.json`), 'utf8')
      );
      expect(violations.map((violation: { id: string }) => violation.id)).not.toContain(
        'color-contrast'
      );
    }
  }, 180_000);

  it('keeps every badge whole on the recordings and activities tables at a large screen', async () => {
    const report = await captureScreenshots({
      out,
      routes: ['recordings', 'feed'],
      sizes: [{ width: 1440, height: 900 }],
      chromium: chromium as string,
    });
    expect(report.failed.filter((failure) => failure.message.includes('cuts its label'))).toEqual(
      []
    );
  }, 240_000);

  it.each([
    ['a console error', `console.error('scratch failure')`, 'scratch failure'],
    [
      'a content security policy violation',
      `document.dispatchEvent(Object.assign(new Event('securitypolicyviolation'), { violatedDirective: 'script-src', blockedURI: 'https://blocked.invalid/x.js' }))`,
      'script-src',
    ],
  ])(
    'fails the run, by name, when a route logs %s',
    async (_label, trigger, expected) => {
      const scratch: Capture = {
        hash: '#/feed',
        ready: ROUTES.feed?.ready as string,
        then: { do: trigger, until: 'true' },
      };
      const report = await captureScreenshots({
        out,
        routes: ['scratch'],
        captures: { scratch },
        sizes: [{ width: 1280, height: 800 }],
        chromium: chromium as string,
      });
      expect(report.failed.map((failure) => `${failure.name} ${failure.scheme}`)).toEqual([
        'scratch light',
        'scratch dark',
      ]);
      expect(report.failed[0]?.message).toContain(expected);
      expect(exitStatus(report)).toBe(1);
    },
    120_000
  );

  it('keeps a phone whose every read fails connected while each panel shows its error', async () => {
    const built = buildPage();
    const browser = await launchConnectBrowser(chromium as string, built.dir);
    try {
      const page = await browser.open(await phoneScript('failing'), 'en', {
        width: 1280,
        height: 800,
      });
      await page.until(`document.querySelector('#status[data-state="connected"]') !== null`);
      await page.evaluate(`(() => {
        window.__states = [document.querySelector('#status').dataset.state];
        new MutationObserver(() => {
          const state = document.querySelector('#status')?.dataset.state;
          if (state !== window.__states[window.__states.length - 1]) window.__states.push(state);
        }).observe(document.body, { subtree: true, attributes: true, childList: true });
        location.hash = '#/feed';
      })()`);
      await page.until(`document.querySelector('[data-read-error="failed"]') !== null`);
      await new Promise((done) => setTimeout(done, 4_000));
      expect(await page.evaluate<string[]>('window.__states')).toEqual(['connected']);
      await page.close();
    } finally {
      await browser.close();
      built.remove();
    }
  }, 120_000);
});
