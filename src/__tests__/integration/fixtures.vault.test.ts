import {
  getActivities,
  fixtures,
  getActivityMap,
  getActivityStreams,
} from '@/shared/demo/activity';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { haversineDistance } from '@/shared/geo/distance';
import { formatLocalDate } from '@/shared/time/localDay';

const MAESTRO_DIR = path.resolve(__dirname, '../../../.maestro');

const KNOWN_PACKS = new Set([
  'pack-auth',
  'pack-nav',
  'pack-home',
  'pack-activity',
  'pack-map',
  'pack-fitness',
  'pack-routes',
  'pack-settings',
  'pack-data',
  'pack-stress',
  'pack-stress-long',
  'pack-recording',
  'pack-routes-long',
  'pack-recording-long',
]);

const UNTIERED_FLOWS = new Set(['first-sync-section-growth.yaml']);

const flowFiles = fs
  .readdirSync(MAESTRO_DIR)
  .filter((f) => f.endsWith('.yaml') && f !== 'config.yaml')
  .sort();

function allFlowFiles(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return allFlowFiles(full);
      return entry.name.endsWith('.yaml') ? [path.relative(MAESTRO_DIR, full)] : [];
    })
    .sort();
}

const everyFlowFile = allFlowFiles(MAESTRO_DIR);

const SCREENSHOT_DIR = 'screenshots/';

function readFlow(file: string): string {
  return fs.readFileSync(path.join(MAESTRO_DIR, file), 'utf8');
}

const TAGS: Record<string, string[]> = (() => {
  const result = spawnSync(
    'node',
    [path.join(MAESTRO_DIR, 'shard-flows.mjs'), '--tags', MAESTRO_DIR],
    { encoding: 'utf8' }
  );
  if (result.status !== 0) throw new Error(result.stderr);
  return JSON.parse(result.stdout);
})();

function tierTags(file: string): string[] {
  return (TAGS[file] ?? []).filter((tag) => /^tier\d$/.test(tag));
}

function packTags(file: string): string[] {
  return (TAGS[file] ?? []).filter((tag) => /^pack-[a-z-]+$/.test(tag));
}

const SCREENSHOT_STEP = /^\s*-\s*takeScreenshot:/gm;

function scalar(raw: string): string {
  const text = raw.trim();
  const quoted = text.match(/^"([^"]*)"|^'([^']*)'/);
  if (quoted) return quoted[1] ?? quoted[2];
  return text.replace(/\s+#.*$/, '');
}

function screenshotPaths(content: string): string[] {
  const lines = content.split('\n');
  const paths: string[] = [];
  lines.forEach((line, i) => {
    const step = line.match(/^(\s*)-\s*takeScreenshot:(.*)$/);
    if (!step) return;
    const inline = scalar(step[2]);
    if (inline) {
      paths.push(inline);
      return;
    }
    // The map form: `path:` among the keys indented under the step.
    for (const next of lines.slice(i + 1)) {
      if (next.trim() === '') continue;
      if (next.search(/\S/) <= step[1].length) break;
      const key = next.match(/^\s*path:(.*)$/);
      if (key) {
        paths.push(scalar(key[1]));
        break;
      }
    }
  });
  return paths;
}

const RECORD_ID = 'demo-test-7';

const MARGIN = 0.9;

type Routed = {
  id: string;
  start_date_local: string;
  moving_time: number;
  elapsed_time: number;
  _routeId?: string;
};

const activities = getActivities() as unknown as Routed[];

const record = activities.find((a) => a.id === RECORD_ID);

const rivals = activities.filter((a) => a.id !== RECORD_ID && a._routeId === record?._routeId);

const SHORTEST_STRETCH_M = 200;

const LONGEST_STRETCH_M = 2000;

const SHARED_GROUND_M = 60;

type Track = [number, number][];

function trackOf(id: string): Track {
  return (getActivityMap(id)?.latlngs ?? []) as Track;
}

function stretchSpeeds(track: Track, times: number[], keep: (i: number) => boolean): number[] {
  let metres = 0;
  let previous: [number, number] | undefined;
  const points = track.map((point, i) => {
    if (previous) metres += haversineDistance(...previous, ...point);
    previous = point;
    return { along: metres, time: times[i] ?? NaN, kept: keep(i) };
  });
  const speeds: number[] = [];
  for (const [i, from] of points.entries()) {
    if (!from.kept) continue;
    for (const to of points.slice(i + 1)) {
      const covered = to.along - from.along;
      if (covered > LONGEST_STRETCH_M) break;
      if (covered < SHORTEST_STRETCH_M || !to.kept) continue;
      speeds.push(covered / Math.max(to.time - from.time, 0.001));
    }
  }
  return speeds;
}

type Fixtures = typeof import('@/shared/demo/activity');

function activitiesOn(day: Date): Routed[] {
  jest.useFakeTimers({ now: day, doNotFake: ['setTimeout', 'setInterval', 'setImmediate'] });
  let loaded: Routed[] = [];
  jest.isolateModules(() => {
    const fixtures: Fixtures = require('@/shared/demo/activity');
    loaded = fixtures.getActivities() as unknown as Routed[];
  });
  jest.useRealTimers();
  return loaded;
}

/**
 * Scenario: the feed flows reach the stable demo activities by scrolling. The
 * generated fillers are dated from the reference day, so a stable activity's
 * position in the feed moves with the calendar.
 *
 * Expected behaviour: the demo feed is newest first and interleaves the stable
 * activities with fillers, so nothing may depend on where a stable card lands.
 */

describe('the demo feed the flow scrolls', () => {
  const activities = getActivities();
  const order = activities.map((a) => a.id);

  it('is sorted newest first, so a sweep from the top walks recent cards', () => {
    const times = activities.map((a) => new Date(a.start_date_local).getTime());
    for (let i = 1; i < times.length; i++) {
      expect(times[i]).toBeLessThanOrEqual(times[i - 1]);
    }
  });

  it('carries the stable activities the flow taps by id', () => {
    expect(order).toContain('demo-test-0');
    expect(order).toContain('demo-test-1');
  });

  it('interleaves the stable activities with generated fillers rather than grouping them', () => {
    // The fillers share the stable activities' days, so both kinds appear
    // among the recent cards. Which sits first is the calendar's to decide.
    const recent = order.slice(0, 8);
    expect(recent.some((id) => id.startsWith('demo-test-'))).toBe(true);
    expect(recent.some((id) => !id.startsWith('demo-test-'))).toBe(true);
  });
});

describe('demoMaestroFlowTags', () => {
  /**
   * Static guards for the Maestro flow suite.
   *
   * Scenario: flow tags drive CI selection (tier gates, pack pipelines), and
   * deep links into demo activities silently exercise the error screen when the
   * ID doesn't exist in the fixtures.
   * Expected behaviour: every flow carries exactly one tier tag; tier0-3 flows
   * carry exactly one known pack tag; tier4/5 flows carry none; and every
   * demo-prefixed deep link resolves to a real fixture activity ID.
   *
   * Also guards where captures land. `takeScreenshot` resolves its path against
   * the working directory, so a bare name drops a PNG beside `package.json`.
   */

  // Flows no suite may pick up, so they carry no tier tag: one signs in to a real
  // library, one needs a runner to hand it a sealed export and its recovery key.

  // Helpers and the upgrade pair live in subdirectories and capture too, so the
  // screenshot guard walks the whole tree rather than the top level alone.

  // The directory `.gitignore` already ignores, so a run leaves the tree clean.

  // The shard selector's own reader, so the guard sees the tags the gate shards by.

  describe('maestro flow tags', () => {
    // Guards against MAESTRO_DIR resolving somewhere with no flows, which would
    // make every it.each below vacuous rather than failing.
    it('finds the flow suite', () => {
      expect(flowFiles.length).toBeGreaterThan(0);
    });

    it.each(flowFiles)('%s has exactly one tier tag', (file) => {
      if (UNTIERED_FLOWS.has(file)) {
        expect(tierTags(file)).toHaveLength(0);
        return;
      }
      expect(tierTags(file)).toHaveLength(1);
    });

    it.each(flowFiles)('%s pack tagging matches its tier', (file) => {
      if (UNTIERED_FLOWS.has(file)) {
        expect(packTags(file)).toHaveLength(0);
        return;
      }
      const tier = tierTags(file)[0];
      const packs = packTags(file);
      if (tier === 'tier4' || tier === 'tier5') {
        expect(packs).toHaveLength(0);
      } else {
        expect(packs).toHaveLength(1);
        expect(KNOWN_PACKS.has(packs[0])).toBe(true);
      }
    });
  });

  describe('maestro demo deep links', () => {
    const validIds = new Set(fixtures.activities.map((a) => a.id));

    it.each(flowFiles)('%s demo deep links resolve to fixture activities', (file) => {
      const content = readFlow(file);
      const linked = [...content.matchAll(/veloq:\/\/activity\/([\w-]+)/g)].map((m) => m[1]);
      // Non-demo IDs (e.g. "this-does-not-exist") are intentional error-state
      // probes; demo-prefixed IDs must exist or the flow tests the wrong screen.
      const demoLinks = linked.filter((id) => id.startsWith('demo-'));
      const unknown = demoLinks.filter((id) => !validIds.has(id));
      expect(unknown).toEqual([]);
    });
  });

  // Every step, counted without reading its path.

  /** A YAML scalar's value: quoted either way, or plain up to a comment. */

  /** The path of every `takeScreenshot` step, in each form Maestro accepts. */

  describe('the screenshot path reader', () => {
    it.each([
      ['double-quoted', '- takeScreenshot: "screenshots/a"\n'],
      ['single-quoted', "- takeScreenshot: 'screenshots/a'\n"],
      ['unquoted', '- takeScreenshot: screenshots/a\n'],
      ['unquoted with a comment', '- takeScreenshot: screenshots/a # after login\n'],
      ['path: map', '- takeScreenshot:\n    path: screenshots/a\n'],
      ['quoted path: map', '- takeScreenshot:\n    path: "screenshots/a"\n'],
    ])('reads the %s form', (_form, flow) => {
      expect(screenshotPaths(`- launchApp\n${flow}- back\n`)).toEqual(['screenshots/a']);
    });

    it('reads one path per step across forms', () => {
      const flow = [
        '- takeScreenshot: after-login',
        "- takeScreenshot: 'screenshots/b'",
        '- takeScreenshot:',
        '    path: c',
        '- tapOn: "x"',
      ].join('\n');
      expect(screenshotPaths(flow)).toEqual(['after-login', 'screenshots/b', 'c']);
    });
  });

  describe('maestro screenshot paths', () => {
    it('finds the flow suite', () => {
      expect(everyFlowFile.length).toBeGreaterThan(0);
    });

    it('captures somewhere, so the guard below is not vacuous', () => {
      const total = everyFlowFile.reduce(
        (n, file) => n + [...readFlow(file).matchAll(SCREENSHOT_STEP)].length,
        0
      );
      expect(total).toBeGreaterThan(0);
    });

    it.each(everyFlowFile)('%s writes every capture under screenshots/', (file) => {
      const content = readFlow(file);
      const paths = screenshotPaths(content);
      // A form the reader cannot parse would otherwise pass unchecked.
      expect(paths).toHaveLength([...content.matchAll(SCREENSHOT_STEP)].length);
      const stray = paths.filter((p) => !p.startsWith(SCREENSHOT_DIR));
      expect(stray).toEqual([]);
    });
  });
});

describe('demoRecordActivity', () => {
  /**
   * Scenario: the feed PR pill and the sections list record mark need a section
   * whose current record is held by an activity the flows can name. The demo
   * time stream is uniform over the stored track, so a section's lap time scales
   * with the activity's moving time on the same route.
   *
   * Expected behaviour: one stable ride is the newest on its route and is faster
   * than every other activity on it by a margin that track trimming and
   * dropouts cannot close.
   */

  describe('the demo record activity', () => {
    it('is a tracked ride with rivals on its route', () => {
      expect(record).toBeDefined();
      expect(record?._routeId).toBe('route-valais-ride-2');
      expect(rivals.length).toBeGreaterThan(10);
    });

    it('is the newest activity on its route, so the sections list marks it', () => {
      for (const rival of rivals) {
        expect(new Date(record!.start_date_local).getTime()).toBeGreaterThan(
          new Date(rival.start_date_local).getTime()
        );
      }
    });

    it('is faster than every rival by a margin jitter cannot close', () => {
      const fastestRival = Math.min(...rivals.map((a) => a.moving_time));
      expect(record!.moving_time).toBeLessThanOrEqual(fastestRival * MARGIN);
    });
  });

  /** The shortest ground a section is cut over, and the longest stretch measured. */

  /** How close a point has to lie to the record ride's track to count as shared ground. */

  /**
   * Speeds over every stretch of `track` between the bounds, as the engine reads a lap: the
   * distance ridden between two points over the time stream's gap between them. `keep` limits
   * the stretches to those whose ends both satisfy it.
   */

  describe('the record ride against every other ride over shared ground', () => {
    const recordTrack = trackOf(RECORD_ID);
    const recordTimes = getActivityStreams(RECORD_ID)!.time!;
    const slowestRecordStretch = Math.min(...stretchSpeeds(recordTrack, recordTimes, () => true));
    const onRecordGround = (point: [number, number]) =>
      recordTrack.some((other) => haversineDistance(...point, ...other) <= SHARED_GROUND_M);
    const rides = (getActivities() as unknown as (Routed & { type: string })[]).filter(
      (a) => a.type === 'Ride' && a.id !== RECORD_ID
    );

    it('measures shared ground for rides on both demo ride routes', () => {
      const sharing = new Set(
        rides.filter((a) => trackOf(a.id).some(onRecordGround)).map((a) => a._routeId)
      );
      expect(sharing.size).toBeGreaterThan(1);
    });

    it('is never outpaced, so a section of any length keeps its record', () => {
      const outpacing: string[] = [];
      for (const ride of rides) {
        const track = trackOf(ride.id);
        const times = getActivityStreams(ride.id)?.time ?? [];
        if (track.length < 2 || times.length !== track.length) continue;
        const shared = track.map(onRecordGround);
        const fastest = Math.max(0, ...stretchSpeeds(track, times, (i) => shared[i] === true));
        if (fastest >= slowestRecordStretch) {
          outpacing.push(`${ride.id} ${fastest.toFixed(1)} m/s`);
        }
      }
      expect({ slowestRecordStretch, outpacing }).toEqual({
        slowestRecordStretch: expect.any(Number),
        outpacing: [],
      });
    });
  });

  describe('the demo library on any day', () => {
    const days = Array.from({ length: 21 }, (_, i) => new Date(2027, 0, 4 + i));
    const at = (day: Date, hours: number, minutes: number) =>
      new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes);
    const openings = days.flatMap((day) => [
      at(day, 0, 5),
      at(day, 6, 59),
      at(day, 12, 0),
      at(day, 23, 30),
    ]);
    const endOf = (a: Routed) => new Date(a.start_date_local).getTime() + a.elapsed_time * 1000;
    const ymd = (day: Date) => formatLocalDate(day);
    const dayOf = (a: Routed) => a.start_date_local.slice(0, 10);

    it.each(openings)('ends no activity after the moment demo was opened (%s)', (opened) => {
      const late = activitiesOn(opened).filter((a) => endOf(a) > opened.getTime());
      expect(late.map((a) => `${a.id} ${a.start_date_local}`)).toEqual([]);
    });

    it.each(days)('holds no ride on the reference day when opened at 06:59 (%s)', (day) => {
      const today = activitiesOn(at(day, 6, 59)).filter((a) => dayOf(a) === ymd(day));
      expect(today.map((a) => `${a.id} ${a.start_date_local}`)).toEqual([]);
    });

    it.each(days)('holds a ride on the reference day when opened at 23:30 (%s)', (day) => {
      const today = activitiesOn(at(day, 23, 30)).filter((a) => dayOf(a) === ymd(day));
      expect(today.length).toBeGreaterThan(0);
    });

    it.each(days)(
      'gives the days before the reference day the same rides at noon and at 23:30 (%s)',
      (day) => {
        const before = (opened: Date) =>
          activitiesOn(opened)
            .filter((a) => dayOf(a) < ymd(day))
            .map((a) => `${a.id} ${a.start_date_local}`);
        expect(before(at(day, 23, 30))).toEqual(before(at(day, 12, 0)));
      }
    );

    it.each(days)('keeps the record ride the newest on its route (%s)', (day) => {
      const all = activitiesOn(at(day, 23, 30));
      const holder = all.find((a) => a.id === RECORD_ID)!;
      const newer = all.filter(
        (a) =>
          a.id !== RECORD_ID &&
          a._routeId === holder._routeId &&
          new Date(a.start_date_local).getTime() >= new Date(holder.start_date_local).getTime()
      );
      expect(newer.map((a) => `${a.id} ${a.start_date_local}`)).toEqual([]);
    });
  });
});
