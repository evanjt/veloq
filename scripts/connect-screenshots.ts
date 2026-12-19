#!/usr/bin/env tsx
// Renders every connect page at three large-screen sizes in both colour schemes,
// from a scripted phone holding the demo library, and writes the PNGs, the
// axe-core report beside each one and a contact sheet. The page is built the way
// the deploy builds it and runs in the browser harness the page's own tests use,
// so nothing here reaches a network.
//
// Usage: npm run connect:screenshots [-- --out <dir>] [--routes feed,map] [--sizes 1280x800]
//
// `--out` defaults to `connect-screenshots/`, which is git-ignored.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { contactSheet } from './lib/contactSheet';
import { cropPng } from './lib/docsCapture';
import { exportBuilderHref } from '../web/connect/exportBuilder';
import { phoneScript } from '../src/__tests__/__shared__/connectPhoneScripts';
import { BACKUP_CAPTURES } from '../src/__tests__/__shared__/connectBackupAnswers';
import {
  COMPARED_RIDES,
  SHOWN_ACTIVITY,
  UNTRACKED_ACTIVITY,
} from '../src/__tests__/__shared__/connectDemoLibrary';
import {
  buildPage,
  findChromium,
  launchConnectBrowser,
  type ConnectBrowser,
  type ConnectPage,
  type Script,
} from '../src/__tests__/__shared__/headlessConnectPage';

export interface Size {
  width: number;
  height: number;
}

/** The sizes the owner reviews on a large screen. `--sizes` takes others, such as 1280x800. */
export const SIZES: Size[] = [
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
];

/** Injected into each page, so no capture depends on a copy the page loads itself. */
const AXE_SOURCE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

/** A violation of these fails the run. Other impacts are written beside the PNG and pass. */
const BLOCKING_IMPACTS = new Set(['serious', 'critical']);

/** Rules that fail the run whatever their impact: a repeated landmark name or a blank table header. */
const BLOCKING_RULES = new Set(['landmark-unique', 'empty-table-header']);

/** The size a docs picture is drawn at. */
const DOCS_SIZE: Size = { width: 1440, height: 900 };

export function blocksRun(violation: Pick<Violation, 'id' | 'impact'>): boolean {
  return BLOCKING_IMPACTS.has(violation.impact ?? '') || BLOCKING_RULES.has(violation.id);
}

interface Violation {
  id: string;
  impact: string | null | undefined;
  help: string;
  helpUrl: string;
  targets: string[];
}

const SCHEMES = ['light', 'dark'] as const;
type Scheme = (typeof SCHEMES)[number];

export type Capture = {
  /** The hash the page is sent to; absent leaves it where the connection puts it. */
  hash?: string;
  /** A phone that never answers, or answers with a failure, instead of the demo library. */
  phone?: 'unpaired' | 'failing' | 'behind';
  /** Methods the phone takes and never answers, so the page shows its waiting state for them. */
  silent?: string[];
  /** Answers given in place of the demo library's, by method, for a state the library never reaches. */
  answers?: Record<string, unknown>;
  /** Opens each shot in a browser of its own, so no storage from an earlier shot is shown. */
  fresh?: true;
  /** An expression true once the screen has drawn its content. */
  ready: string;
  /** What is done once it has, and an expression true when that has taken effect. */
  then?: { do: string; until: string };
  /**
   * An expression awaited in the page once the PNG is taken, with the PNG as a data URL in
   * `window.shot`. A string it gives is the reason the capture is wrong; anything else passes.
   */
  check?: string;
};

const has = (selector: string) => `document.querySelector(${JSON.stringify(selector)}) !== null`;

/** The backup pane has drawn the state the phone's answer leaves it in. */
const backupDrawn = (state: 'never' | 'current' | 'behind') =>
  has(`#settings-backup-state[data-state="${state}"]`);

/**
 * Chooses the first `count` rows of a table: a click on the first, then, once the page has drawn
 * that, a shift-click on the last.
 */
const chooseRows = (table: string, count: number) => {
  const rows = JSON.stringify(`${table} tbody tr[data-row]`);
  return `(() => { const rows = () => document.querySelectorAll(${rows}); rows()[0]?.click(); setTimeout(() => rows()[${count - 1}]?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })), 300); })()`;
};

/** A panel below a detail page's chart, found by its test id and brought to the top of the shot. */
const panel = (hash: string, testId: string): Capture => ({
  hash,
  ready: has(`[data-testid="${testId}"]`),
  then: {
    do: `document.querySelector(${JSON.stringify(`[data-testid="${testId}"]`)})?.scrollIntoView({ block: 'start' })`,
    until: 'true',
  },
});

/**
 * The lane chart's SVG group, which the activity-coloured capture hovers. The chart's More menu
 * renders an icon SVG earlier in the same container, so a bare `svg` reaches the icon.
 */
export const LANE_CHART = '#activity-lanes svg[role="group"]';

/** Three activity files dragged over the page's body as `type`, a drag entering it or a drop. */
const filesOver = (type: 'dragenter' | 'drop') =>
  `(() => { const files = new DataTransfer(); for (const [name, size] of [['morning.fit', 412000], ['evening.fit', 388000], ['commute.gpx', 96000]]) files.items.add(new File([new Uint8Array(size)], name)); document.body.dispatchEvent(new DragEvent(${JSON.stringify(type)}, { dataTransfer: files, bubbles: true, cancelable: true })); })()`;

/**
 * Three files dropped on the import centre and started, with Start or Confirm pressed as each step
 * draws it, until `stop` holds. The confirm is looked for first, since Start stays in the page.
 */
const importThrough = (stop: string) =>
  `${filesOver('drop')}; const press = setInterval(() => { (document.querySelector('#import-confirm') ?? document.querySelector('#import-start'))?.click(); if (${stop}) clearInterval(press); }, 200)`;

/** The detection lab's slider the captures release, one step up by its arrow key. */
const LAB_SLIDER = '#detection-lab-minActivities-slider';
const RELEASE_LAB_SLIDER = `document.querySelector(${JSON.stringify(`${LAB_SLIDER} [role="slider"]`)})?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`;

/** Every page, by the name its files carry. Each ready check reads an id the screen renders. */
export const ROUTES: Record<string, Capture> = {
  feed: {
    hash: '#/activities',
    ready: `document.querySelectorAll('#feed-scroll tbody tr').length > 5`,
  },
  'feed-selected': {
    hash: `#/activities?id=${SHOWN_ACTIVITY}`,
    ready: `document.querySelectorAll('#feed-scroll tbody tr').length > 5 && ${has('#detail-pane [data-kit]')}`,
  },
  activity: {
    hash: `#/activity/${SHOWN_ACTIVITY}`,
    ready: `document.querySelectorAll('#activity-tiles li').length > 3`,
  },
  // A range of the ride cut as a section: grips on the track, the distances and the name.
  'activity-create-section': {
    hash: `#/activity/${SHOWN_ACTIVITY}`,
    ready: `document.querySelectorAll('#activity-tiles li').length > 3`,
    then: {
      do: `[...document.querySelectorAll('#activity-header button')].find((b) => b.textContent === 'Create section')?.click()`,
      until: has('#create-section'),
    },
  },
  // The edit panel open over the page: name, type, description and effort, each with its source.
  'activity-edit': {
    hash: `#/activity/${SHOWN_ACTIVITY}?edit=1`,
    ready: `${has('#activity-edit')} && document.querySelectorAll('#activity-tiles li').length > 3`,
  },
  'activity-charts': {
    hash: `#/activity/${SHOWN_ACTIVITY}`,
    ready: `document.querySelectorAll('#activity-lanes .lane').length > 2`,
    // The charts and the tables under them, which sit below the fold of the first screen.
    then: {
      do: `document.querySelector('#activity-lanes').scrollIntoView({ block: 'start' })`,
      until: 'true',
    },
  },
  // The track shaded by grade: the Layers panel opens, which renders its Colour by control, and the
  // pointer rests halfway along the charts once the last colour is chosen.
  'activity-coloured': {
    hash: `#/activity/${SHOWN_ACTIVITY}`,
    ready: `document.querySelectorAll('#activity-tiles li').length > 3 && ${has('#activity-map #map-layers button')}`,
    then: {
      do: `document.querySelector('#activity-map #map-layers button').click();
        setTimeout(() => {
          [...document.querySelectorAll('#activity-colour button')].at(-1)?.click();
          const svg = document.querySelector(${JSON.stringify(LANE_CHART)});
          const box = svg.getBoundingClientRect();
          svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: box.left + box.width / 2, clientY: box.top + 40 }));
        }, 400)`,
      until: has('#crosshair-reading:not(:empty)'),
    },
  },
  'activity-no-gps': {
    hash: `#/activity/${UNTRACKED_ACTIVITY}`,
    ready: `${has('#activity-columns[data-map="none"]')} && document.querySelectorAll('#activity-tiles li').length > 2`,
  },
  // The library's last month: done and planned on their days, today marked, the week totals.
  calendar: {
    hash: '#/calendar/2026-11',
    ready: `document.querySelectorAll('#calendar-grid .calendar-item').length > 10`,
  },
  // A planned workout open in the side panel with its step bar and lines.
  'calendar-panel': {
    hash: '#/calendar/2026-11?item=event%3A1',
    ready: has('#calendar-panel .step-bar'),
  },
  // A month the plan was never fetched for, while the fetch is out: the done training stays.
  'calendar-fetching': {
    hash: '#/calendar/2026-03',
    silent: ['calendar.fetchWindow'],
    ready: `${has('#calendar-fetching')} && ${has('#calendar-grid .calendar-item')}`,
  },
  // The year of the library's last month: a bar for each week done and planned, the projection and the markers.
  'calendar-year': {
    hash: '#/calendar/2026',
    ready: `${has('#calendar-year .calendar-year-done')} && ${has('#calendar-year .calendar-year-marker')}`,
  },
  // The week of the library's last day: each day's done training, a paired plan and today marked.
  'calendar-week': {
    hash: '#/calendar/2026-W45',
    ready: `document.querySelectorAll('#calendar-week-view .calendar-week-day').length === 7 && ${has('#calendar-week-view .calendar-item')}`,
  },
  // A month before the library with nothing done or planned.
  'calendar-empty': { hash: '#/calendar/2025-06', ready: has('#calendar-empty') },
  fitness: { hash: '#/fitness', ready: has('#fitness-tiles') },
  insights: { hash: '#/insights', ready: has('#insight-cards article') },
  map: {
    hash: '#/map',
    ready: has('canvas.maplibregl-canvas'),
    // Frames the library's own activities, which the map does not open on.
    then: {
      do: `document.querySelector('#map-stage .map-cluster [data-action="fit"]')?.click()`,
      until: 'true',
    },
  },
  // The selection panel open on an activity, the markers coloured by age.
  'map-selected': {
    hash: `#/map?selected=${encodeURIComponent(`activity:${SHOWN_ACTIVITY}`)}&colour=recency`,
    ready: has('#map-selection .preview h3'),
  },
  // The panel folded to its chip.
  'map-collapsed': { hash: '#/map?panel=closed', ready: has('#map-chip') },
  // A section picked from its list, and the list pane holding sections.
  'map-section': {
    hash: `#/map?list=sections&selected=${encodeURIComponent('section:section-0')}`,
    ready: has('#map-selection .preview h3'),
  },
  routes: { hash: '#/routes', ready: has('#routes-list tbody tr') },
  sections: { hash: '#/sections', ready: has('#sections-list tbody tr') },
  // Settings opens on its first section.
  settings: {
    hash: '#/settings',
    ready: has('#settings-title'),
  },
  'settings-display': {
    hash: '#/settings/display-settings',
    ready: has('#settings-rows li'),
  },
  'map-settings': { hash: '#/settings/map-settings', ready: has('#settings-maps dd') },
  'summary-card-settings': {
    hash: '#/settings/summary-card-settings',
    ready: has('#settings-summary-card dd'),
  },
  'notification-settings': {
    hash: '#/settings/notification-settings',
    ready: has('#settings-notifications dd'),
  },
  'settings-thresholds': {
    hash: '#/settings/thresholds-settings',
    ready: has('#settings-thresholds-Ride tbody tr'),
  },
  // The detection lab on the live catalogue of the first riding area.
  'detection-lab': {
    hash: '#/detection',
    ready: `${has('#detection-lab-areas li')} && ${has('#detection-lab-map[data-state="current"]')}`,
  },
  // A slider released while the phone has not yet said where the run stands.
  'detection-lab-running': {
    hash: '#/detection',
    fresh: true,
    silent: ['detection.previewProgress'],
    ready: has(`${LAB_SLIDER} [role="slider"]`),
    then: { do: RELEASE_LAB_SLIDER, until: has('#detection-lab-progress') },
  },
  // A slider released while the phone holds detection back.
  'detection-lab-held': {
    hash: '#/detection',
    fresh: true,
    answers: {
      'detection.previewStart': { outcome: 'held', retryAtMs: null, hold: 'elevationPaused' },
    },
    ready: has(`${LAB_SLIDER} [role="slider"]`),
    then: { do: RELEASE_LAB_SLIDER, until: has('[data-notice="held"]') },
  },
  'detection-lab-grouping': {
    hash: '#/detection?mode=grouping',
    ready: has('#detection-lab-grouping-counts'),
  },
  // Library opens on Status; Backup is one of its sections.
  library: { hash: '#/library', ready: has('#settings-status dd') },
  // The backup pane in each state a backup leaves: the demo library has never backed up, and each
  // capture after it changes one field of a library that has, or of the demo's never answer.
  'library-backup': { hash: '#/library/backup', ready: backupDrawn('never') },
  'library-backup-current': {
    hash: '#/library/backup',
    answers: { 'status.backup': BACKUP_CAPTURES.current },
    ready: backupDrawn('current'),
  },
  'library-backup-behind': {
    hash: '#/library/backup',
    answers: { 'status.backup': BACKUP_CAPTURES.behind },
    ready: backupDrawn('behind'),
  },
  // A backup running over one already taken, so the state line stays and the running line is added.
  'library-backup-running': {
    hash: '#/library/backup',
    answers: { 'status.backup': BACKUP_CAPTURES.running },
    ready: has('#settings-backup-running'),
  },
  'library-backup-left-out': {
    hash: '#/library/backup',
    answers: { 'status.backup': BACKUP_CAPTURES.leftOut },
    ready: has('#settings-backup-left-out'),
  },
  // The import centre empty, with three files dropped elsewhere on the page and waiting for Start,
  // and for a browser linked without the import right.
  'library-import': { hash: '#/library/import', ready: has('#import-file-choose') },
  'library-import-queued': {
    hash: '#/library/import',
    ready: has('#import-file-choose'),
    then: { do: filesOver('drop'), until: has('#import-queue') },
  },
  'library-import-no-right': {
    hash: '#/library/import',
    answers: {
      'status.linkedDevices': {
        devices: [
          {
            id: '1',
            name: 'Studio laptop',
            createdAt: 1,
            lastSeenAt: null,
            expiresAt: 2_592_001,
            connectedSince: 2,
            kind: 'browser',
            scope: ['read'],
          },
        ],
        thisBrowser: '1',
      },
    },
    ready: has('#import-no-right'),
  },
  // Three files sent, scanned, confirmed and imported: two stored, one beside a possible duplicate,
  // and one that failed with the phone's reason.
  'library-import-done': {
    hash: '#/library/import',
    answers: {
      'import.status': {
        state: 'done',
        stopped: null,
        detail: null,
        seen: 4,
        stored: 3,
        alreadyStored: 0,
        failed: 1,
        otherFormat: 0,
        skipped: 0,
        ambiguous: 1,
        current: null,
        failures: [{ name: 'trips/broken.fit', key: null, reason: 'no records in the file' }],
      },
      'import.result': {
        result: {
          runId: 7,
          state: 'done',
          halt: null,
          stored: 3,
          firstStart: 1_736_000_000,
          lastStart: 1_737_000_000,
          distance: 90_000,
          elapsed: 10_800,
          sports: [{ sport: 'Ride', count: 3 }],
          linked: 0,
          held: 0,
          possibleDuplicates: 1,
          failed: 1,
          failures: [{ reason: 'no records in the file', count: 1, names: ['trips/broken.fit'] }],
          skipped: 0,
        },
      },
      'import.resultPage': {
        entries: COMPARED_RIDES.slice(0, 3).map((id, index) => ({
          index,
          name: `trips/ride-${index}.fit`,
          rideId: id,
          start: 1_737_000_000 - index * 86_400,
          reason: null,
          rivals: [],
        })),
      },
    },
    ready: has('#import-file-choose'),
    then: {
      do: importThrough(has('#import-result-table')),
      until: `document.querySelectorAll('#import-result-table a.import-activity').length === 3`,
    },
  },
  // Three files sent, and the phone holds the import before its first byte: the bar drawn against the size.
  'library-import-sending': {
    hash: '#/library/import',
    silent: ['import.begin'],
    ready: has('#import-file-choose'),
    then: {
      do: importThrough(
        `(document.querySelector('#import-status')?.textContent ?? '').startsWith('Sent ')`
      ),
      until: `(document.querySelector('#import-status')?.textContent ?? '').startsWith('Sent ')`,
    },
  },
  // Three files scanned and confirmed: the phone walks them, and the file it is on is named beside the count.
  'library-import-importing': {
    hash: '#/library/import',
    answers: {
      'import.status': {
        state: 'scanned',
        stopped: null,
        detail: null,
        seen: 2,
        stored: 1,
        alreadyStored: 0,
        failed: 0,
        otherFormat: 0,
        skipped: 0,
        ambiguous: 0,
        current: 'evening.fit',
        failures: [],
      },
    },
    ready: has('#import-file-choose'),
    then: { do: importThrough(has('#import-walked')), until: has('#import-walked') },
  },
  // The phone could not read the archive, so the import stopped with nothing walked and nothing stored.
  'library-import-stopped': {
    hash: '#/library/import',
    answers: {
      'import.status': {
        state: 'stopped',
        stopped: 'unreadable',
        detail: null,
        seen: 0,
        stored: 0,
        alreadyStored: 0,
        failed: 0,
        otherFormat: 0,
        skipped: 0,
        ambiguous: 0,
        current: null,
        failures: [],
      },
    },
    ready: has('#import-file-choose'),
    then: { do: importThrough(has('#import-counts')), until: has('#import-counts') },
  },
  // Files dragged over a page that is not the import centre.
  'page-drop': {
    hash: '#/activities',
    ready: `document.querySelectorAll('#feed-scroll tbody tr').length > 5`,
    then: { do: filesOver('dragenter'), until: has('#page-drop') },
  },
  // The export builder over the whole library, and opened from a selection of three rides as GPX.
  'library-export': { hash: '#/library/export', ready: has('#export-estimate-rides') },
  'library-export-selection': {
    hash: exportBuilderHref(COMPARED_RIDES, 'gpx'),
    ready: has('#export-selection') + ' && ' + has('#export-estimate-rides'),
  },
  route: { hash: '#/route/route-0', ready: has('#route-attempts tbody tr[data-row]') },
  'route-years': panel('#/route/route-0', 'detail-years'),
  // A view of the route's attempts chosen by the chart's view switch, and an attempt chosen in the table.
  'route-spread': {
    hash: '#/route/route-0',
    ready: has('#route-attempts tbody tr[data-row]'),
    then: {
      do: `document.querySelector('#detail-chart [data-kit=segmented] button:nth-child(2)')?.click()`,
      until: has('#detail-chart figure.chart .mark-bar'),
    },
  },
  'route-delta': {
    hash: '#/route/route-0',
    ready: has('#route-attempts tbody tr[data-row]'),
    then: {
      do: `document.querySelector('#route-attempts tbody tr[data-row]')?.click(); document.querySelector('#detail-chart [data-kit=segmented] button:nth-child(3)')?.click()`,
      until: has('#detail-chart figure.chart .mark-line'),
    },
  },
  'route-selected': {
    hash: '#/route/route-0',
    ready: has('#route-attempts tbody tr[data-row]'),
    then: {
      do: `document.querySelectorAll('#route-attempts tbody tr[data-row]')[2]?.click()`,
      until: `document.querySelector('#route-attempts tr[aria-selected="true"]') !== null`,
    },
  },
  // Four attempts chosen in the table, drawn along the route over its elevation profile.
  'route-overlay': {
    hash: '#/route/route-0?view=overlay',
    ready: has('#route-attempts tbody tr[data-row]'),
    then: {
      do: chooseRows('#route-attempts', 4),
      until: `document.querySelectorAll('#detail-chart path.mark-line[data-series]').length === 4`,
    },
  },
  'sections-selected': {
    hash: '#/sections?selected=section-0',
    ready: has('#sections-selection .panel-title'),
  },
  'sections-retired': { hash: '#/sections?view=retired', ready: has('#sections-list tbody tr') },
  'sections-names': {
    hash: '#/sections?view=names',
    ready: has('#sections-list tbody tr[data-row]'),
  },
  // The review queue: the notice names the sections awaiting acceptance, and Show them lists only
  // those in the table. Accept all is not pressed, since it accepts them at once.
  'sections-review': {
    hash: '#/sections',
    ready: `[...document.querySelectorAll('.review-notice button')].some((b) => /Show them/.test(b.textContent)) && ${has('#sections-list tbody tr[data-row="section-5"]')}`,
    then: {
      do: `[...document.querySelectorAll('.review-notice button')].find((b) => /Show them/.test(b.textContent))?.click()`,
      until: `![...document.querySelectorAll('.review-notice button')].some((b) => /Show them/.test(b.textContent))`,
    },
  },
  // Three activities on the shared chart with its axes, and their tracks on the shared map.
  'compare-activities': {
    hash: `#/compare?ids=${COMPARED_RIDES.join(',')}`,
    ready: has('#compare-chart figure.chart'),
  },
  // Two strength exercises on the shared chart, one line each for the best set and the one-rep max.
  'compare-exercises': {
    hash: '#/compare?kind=exercises&ids=0,28',
    ready: has('#compare-page[data-compare-kind="exercises"] path.mark-line'),
  },
  // Two sections, each tile's laps through the shared chart in its compare colour.
  'compare-sections': {
    hash: '#/compare?kind=sections&ids=section-0,section-1',
    ready: has('#section-compare-tiles figure.chart'),
  },
  section: { hash: '#/section/section-0', ready: has('#section-header') },
  // The four panels under the section's chart: years, splits, what moves with the time, efficiency.
  'section-years': panel('#/section/section-0', 'detail-years'),
  'section-splits': panel('#/section/section-0', 'detail-splits'),
  'section-moves-with': panel('#/section/section-0', 'detail-moves-with'),
  'section-efficiency': panel('#/section/section-0', 'detail-efficiency'),
  // Three laps chosen in the table, drawn along the section over its elevation profile.
  'section-overlay': {
    hash: '#/section/section-0?view=overlay',
    ready: has('#section-laps tbody tr[data-row]'),
    then: {
      do: chooseRows('#section-laps', 3),
      until: `document.querySelectorAll('#detail-chart path.mark-line[data-series]').length === 3`,
    },
  },
  // The ends of the section's line as two grips on the map, with the length and grade between them.
  'section-edit-bounds': {
    hash: '#/section/section-0',
    ready: has('#section-header'),
    then: {
      do: `[...document.querySelectorAll('#section-header [data-kit="detail-actions"] button')].find((b) => b.textContent === 'Edit bounds')?.click()`,
      until: has('#section-editor'),
    },
  },
  // The same editor with the ride's own track shown beyond the ends.
  'section-edit-beyond': {
    hash: '#/section/section-0',
    ready: has('#section-header'),
    then: {
      do: `[...document.querySelectorAll('#section-header [data-kit="detail-actions"] button')].find((b) => b.textContent === 'Edit bounds')?.click();
        setTimeout(() => [...document.querySelectorAll('#section-editor button')].find((b) => b.textContent === 'Beyond the ends')?.click(), 400)`,
      until: `document.querySelector('#section-editor [role="radio"][aria-checked="true"]')?.textContent === 'Beyond the ends'`,
    },
  },
  // A neighbour chosen to merge, drawn beside the section in its own colour.
  'section-merge-chosen': {
    hash: '#/section/section-0?tab=merge&candidate=section-1',
    ready: has('#detail-body tbody tr'),
    then: {
      do: `document.querySelector('[data-kit="tabs"]')?.scrollIntoView({ block: 'start' })`,
      until: 'true',
    },
  },
  'section-spread': {
    hash: '#/section/section-0?view=spread',
    ready: has('#detail-chart svg'),
  },
  'section-delta': {
    hash: '#/section/section-0?view=delta',
    ready: has('#detail-chart svg'),
  },
  // The laps table sits below the header and the charts, so the table is brought to the top of the shot.
  'section-laps': {
    hash: '#/section/section-0',
    ready: has('#section-laps tbody tr'),
    then: {
      do: `document.querySelector('#section-laps')?.scrollIntoView({ block: 'start' })`,
      until: 'true',
    },
  },
  // The ledger is a tab beside the laps, so the tabs are brought to the top of the shot.
  'section-history': {
    hash: '#/section/section-0?tab=history',
    ready: has('#detail-body .history li'),
    then: {
      do: `document.querySelector('[data-kit="tabs"]')?.scrollIntoView({ block: 'start' })`,
      until: 'true',
    },
  },
  'section-merge': {
    hash: '#/section/section-0?tab=merge',
    ready: has('#detail-body tbody tr'),
    then: {
      do: `document.querySelector('[data-kit="tabs"]')?.scrollIntoView({ block: 'start' })`,
      until: 'true',
    },
  },
  // The strength period is a preset, and last90Days is the nearest one to three months.
  strength: {
    hash: '#/strength?range=last90Days',
    ready: has('#strength-exercises tbody tr') + ' && ' + has('#strength-balance li'),
  },
  'strength-tables': {
    hash: '#/strength?range=last90Days',
    ready: has('#strength-weeks tbody tr'),
    then: {
      do: `document.querySelector('.strength-tables')?.scrollIntoView({ block: 'start' })`,
      until: 'true',
    },
  },
  'strength-muscle': {
    hash: '#/strength?range=last90Days&muscle=chest',
    ready: has('#strength-exercises tbody tr') + ' && ' + has('[data-muscle][data-chosen]'),
  },
  exercises: { hash: '#/exercises', ready: has('#exercises tbody tr') },
  'exercises-selected': {
    hash: '#/exercises',
    ready: has('#exercises tbody tr'),
    then: {
      do: `document.querySelectorAll('#exercises tbody tr input[type="checkbox"]').forEach((box, at) => { if (at < 2) box.click() })`,
      until: has('#exercises [data-kit="table-bulk"]'),
    },
  },
  exercise: { hash: '#/exercise/0', ready: has('#exercise-sessions tbody tr') },
  recordings: { hash: '#/recordings', ready: has('#recordings-list tr[data-row]') },
  recording: { hash: '#/recording/recording-1', ready: has('#recording-stats li') },
  workouts: { hash: '#/workouts', ready: has('#workouts-saved tbody tr') },
  'workouts-edit': {
    hash: '#/workout/workout-1',
    ready: has('#workout-exercises li') + ' && ' + has('#workout-picker tbody tr'),
  },
  live: { hash: '#/live', ready: has('#live-sets-table tbody tr') },
  pairing: { phone: 'unpaired', fresh: true, ready: has('#pair #code') },
  // An address no page is built for, inside the shell.
  'not-found': { hash: '#/volumez', ready: has('#not-found [data-kit="state"]') },
  // The account menu open over the activities page.
  'account-menu': {
    hash: '#/activities',
    ready: `document.querySelectorAll('#feed-scroll tbody tr').length > 5`,
    then: {
      do: `document.querySelector('#account button')?.click()`,
      until: has('#account-menu'),
    },
  },
  // Every read the phone is asked fails, and each panel says so in place while the link stays up.
  errors: {
    phone: 'failing',
    fresh: true,
    hash: '#/activities',
    ready: `${has('[data-read-error="failed"]')} && ${has('#status[data-state="connected"]')}`,
  },
  // A phone one app version behind lists only the feed's reads: each panel that needs another
  // says to update the phone, in place.
  'behind-activity': {
    phone: 'behind',
    fresh: true,
    hash: `#/activity/${SHOWN_ACTIVITY}`,
    ready: has('[data-read-error="unsupported"]'),
  },
  'behind-fitness': {
    phone: 'behind',
    fresh: true,
    hash: '#/fitness',
    ready: has('#panel-wellness [data-read-error="unsupported"]'),
  },
  'behind-routes': {
    phone: 'behind',
    fresh: true,
    hash: '#/routes',
    ready: has('[data-read-error="unsupported"]'),
  },
  'behind-strength': {
    phone: 'behind',
    fresh: true,
    hash: '#/insights?type=strength',
    ready: has('[data-read-error="unsupported"]'),
  },
};

const AXE_RUN = `axe.run(document).then((result) => result.violations.map((violation) => ({
  id: violation.id,
  impact: violation.impact,
  help: violation.help,
  helpUrl: violation.helpUrl,
  targets: violation.nodes.map((node) => node.target.join(' ')),
})))`;

/** Runs axe-core over the page as it is now, and returns its violations. */
export async function audit(page: ConnectPage): Promise<Violation[]> {
  await page.evaluate(`${AXE_SOURCE}\n;true`);
  return page.evaluate<Violation[]>(AXE_RUN);
}

/**
 * The labels of the kit's badges that cut their text short. A badge and each element inside it
 * is measured, so a label clipped inside its own box is caught as well as the box itself.
 */
const CLIPPED_BADGES = `[...new Set([...document.querySelectorAll('[data-kit="badge"], [data-kit="badge"] *')]
  .filter((element) => element.clientWidth > 0 && element.scrollWidth > element.clientWidth)
  .map((element) => element.closest('[data-kit="badge"]').textContent.trim()))]`;

/** Reads the page as it is now, and returns the text of each badge that truncates its label. */
export async function clippedBadges(page: ConnectPage): Promise<string[]> {
  return page.evaluate<string[]>(CLIPPED_BADGES);
}

const describeViolation = (violation: Violation) =>
  `${violation.id} (${violation.impact}): ${violation.help}, at ${violation.targets.join('; ')}`;

const scriptFor = async (capture: Capture): Promise<Script> => {
  const script = await phoneScript(capture.phone ?? 'demo');
  const answered = capture.answers
    ? { ...script, results: { ...script.results, ...capture.answers } }
    : script;
  return capture.silent
    ? { ...answered, silent: [...(answered.silent ?? []), ...capture.silent] }
    : answered;
};

const settle = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function shoot(
  page: ConnectPage,
  capture: Capture,
  timeoutMs: number
): Promise<{ png: Buffer; problem: string | null }> {
  if (capture.phone !== 'unpaired') {
    await page.until(
      `document.querySelector('#status[data-state="connected"]') !== null`,
      timeoutMs
    );
    if (capture.hash) await page.evaluate(`location.hash = ${JSON.stringify(capture.hash)}`);
  }
  await page.until(capture.ready, timeoutMs);
  if (capture.then) {
    await page.evaluate(capture.then.do);
    await page.until(capture.then.until, timeoutMs);
    await settle(2_000);
  }
  await settle(1_200);
  const png = await page.screenshot();
  if (!capture.check) return { png, problem: null };
  await page.evaluate(
    `window.shot = ${JSON.stringify(`data:image/png;base64,${png.toString('base64')}`)}`
  );
  const verdict = await page.evaluate<unknown>(capture.check);
  return { png, problem: typeof verdict === 'string' ? verdict : null };
}

/**
 * One Connect page drawn as a docs picture: the capture `name`, cut to the element carrying
 * `data-testid` `crop`. A page without the element fails naming the page and the test id, which
 * is how a removed test id reaches the run that takes the picture.
 */
export async function captureConnectElement(
  name: string,
  crop: string,
  options: { size?: Size; scheme?: Scheme; chromium?: string; timeoutMs?: number } = {}
): Promise<{ png: Buffer; bounds: { left: number; top: number; right: number; bottom: number } }> {
  const capture = ROUTES[name];
  if (!capture) throw new Error(`Connect page ${name} is no capture in connect-screenshots`);
  const executable = options.chromium ?? findChromium();
  if (!executable) throw new Error('no Chromium found; set CHROME_PATH');
  const timeoutMs = options.timeoutMs ?? 30_000;
  const built = buildPage();
  const browser = await launchConnectBrowser(executable, built.dir);
  let page: ConnectPage | null = null;
  try {
    page = await browser.open(await scriptFor(capture), 'en', {
      ...(options.size ?? DOCS_SIZE),
      scheme: options.scheme ?? 'light',
    });
    const { png } = await shoot(page, capture, timeoutMs);
    const selector = JSON.stringify(`[data-testid="${crop}"]`);
    const rect = await page.evaluate<{
      x: number;
      y: number;
      width: number;
      height: number;
    } | null>(
      `(() => { const r = document.querySelector(${selector})?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`
    );
    if (!rect || rect.width === 0 || rect.height === 0) {
      throw new Error(`Connect page ${name}: no element with data-testid ${crop} is drawn`);
    }
    const bounds = {
      left: Math.floor(rect.x),
      top: Math.floor(rect.y),
      right: Math.ceil(rect.x + rect.width),
      bottom: Math.ceil(rect.y + rect.height),
    };
    return { png: cropPng(png, bounds), bounds };
  } finally {
    await page?.close();
    await browser.close();
    built.remove();
  }
}

export interface Options {
  out: string;
  routes?: string[];
  sizes?: Size[];
  chromium?: string;
  /** The captures by name; the connect page's own routes unless a run names others. */
  captures?: Record<string, Capture>;
  /** How long each wait for the phone or a ready check may take. */
  timeoutMs?: number;
}

/** One capture that did not produce its PNG, or whose page logged an error. */
export interface Failure {
  name: string;
  size: Size;
  scheme: Scheme;
  message: string;
}

export interface Report {
  /** The files written, in the order the captures ran. */
  written: string[];
  failed: Failure[];
}

/** The process exit status for a run: zero only when every capture was written. */
export function exitStatus(report: Report): number {
  return report.failed.length > 0 ? 1 : 0;
}

/**
 * Writes `<route>-<width>-<scheme>.png` and its `.axe.json` violations for each
 * route, size and scheme, and `index.html`. A capture that fails, or whose page
 * has a serious or critical violation, is reported and the rest still run.
 */
export async function captureScreenshots(options: Options): Promise<Report> {
  const captures = options.captures ?? ROUTES;
  const names = options.routes ?? Object.keys(captures);
  const unknown = names.filter((name) => !(name in captures));
  if (unknown.length > 0) {
    throw new Error(
      `no such route: ${unknown.join(', ')}; the routes are ${Object.keys(captures).join(', ')}`
    );
  }
  const executable = options.chromium ?? findChromium();
  if (!executable) throw new Error('no Chromium found; set CHROME_PATH');
  const sizes = options.sizes ?? SIZES;
  const timeoutMs = options.timeoutMs ?? 30_000;

  rmSync(options.out, { recursive: true, force: true });
  mkdirSync(options.out, { recursive: true });
  const built = buildPage();
  let shared: ConnectBrowser | null = null;
  const report: Report = { written: [], failed: [] };
  // The capture that first drew each PNG, by size, scheme and digest, so a repeat can be named.
  const firstDrawn = new Map<string, string>();
  try {
    shared = await launchConnectBrowser(executable, built.dir);
    for (const name of names) {
      const capture = captures[name] as Capture;
      const script = await scriptFor(capture);
      for (const size of sizes) {
        for (const scheme of SCHEMES) {
          const browser = capture.fresh
            ? await launchConnectBrowser(executable, built.dir)
            : (shared as ConnectBrowser);
          let page: ConnectPage | null = null;
          try {
            page = await browser.open(script, 'en', { ...size, scheme });
            const { png, problem } = await shoot(page, capture, timeoutMs);
            const stem = `${name}-${size.width}-${scheme}`;
            writeFileSync(resolve(options.out, `${stem}.png`), png);
            report.written.push(`${stem}.png`);
            if (problem !== null) report.failed.push({ name, size, scheme, message: problem });
            const digest = `${size.width}x${size.height} ${scheme} ${createHash('sha256').update(png).digest('hex')}`;
            const first = firstDrawn.get(digest);
            if (first !== undefined && first !== name) {
              report.failed.push({
                name,
                size,
                scheme,
                message: `repeats ${first}: its PNG is byte-identical to ${first} at ${size.width} ${scheme}, so one state is shown twice`,
              });
            } else {
              firstDrawn.set(digest, name);
            }
            const clipped = await clippedBadges(page);
            if (clipped.length > 0) {
              report.failed.push({
                name,
                size,
                scheme,
                message: `a badge cuts its label short: ${clipped.join('; ')}`,
              });
            }
            const violations = await audit(page);
            writeFileSync(
              resolve(options.out, `${stem}.axe.json`),
              JSON.stringify(violations, null, 2)
            );
            const logged = [
              ...page.errors(),
              ...(await page.evaluate<string[]>(
                `(window.__fake && window.__fake.violations || []).map((v) => 'content security policy: ' + v)`
              )),
            ];
            if (logged.length > 0) {
              report.failed.push({ name, size, scheme, message: logged.join('\n') });
            }
            const blocking = violations.filter(blocksRun);
            if (blocking.length > 0) {
              report.failed.push({
                name,
                size,
                scheme,
                message: blocking.map(describeViolation).join('\n'),
              });
            }
          } catch (error) {
            report.failed.push({
              name,
              size,
              scheme,
              message: [(error as Error).message, ...(page?.errors() ?? [])].join('\n'),
            });
          } finally {
            await page?.close();
            if (capture.fresh) await browser.close();
          }
        }
      }
    }
  } finally {
    await shared?.close();
    built.remove();
  }
  writeFileSync(resolve(options.out, 'index.html'), connectSheet(names, sizes, report.written));
  return report;
}

function connectSheet(names: string[], sizes: Size[], written: string[]): string {
  const shown = new Set(written);
  const sections = names.map((name) => {
    const tiles = sizes.flatMap((size) =>
      SCHEMES.flatMap((scheme) => {
        const file = `${name}-${size.width}-${scheme}.png`;
        return shown.has(file) ? [{ file, caption: [`${size.width} ${scheme}`] }] : [];
      })
    );
    return { heading: name, rows: [{ tiles }] };
  });
  return contactSheet({ title: 'Connect page screenshots', sections });
}

function argument(flag: string): string | undefined {
  const at = process.argv.indexOf(flag);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

if (require.main === module) {
  const sizes = argument('--sizes')
    ?.split(',')
    .map((text) => {
      const [width, height] = text.split('x').map(Number);
      return { width: width as number, height: height as number };
    });
  const routes = argument('--routes')?.split(',');
  captureScreenshots({
    out: resolve(argument('--out') ?? 'connect-screenshots'),
    ...(routes ? { routes } : {}),
    ...(sizes ? { sizes } : {}),
  }).then(
    (report) => {
      for (const failure of report.failed) {
        console.error(
          `${failure.name} at ${failure.size.width} in ${failure.scheme}: ${failure.message}`
        );
      }
      console.log(
        `wrote ${report.written.length} screenshots` +
          (report.failed.length > 0 ? `, ${report.failed.length} failed` : '')
      );
      process.exitCode = exitStatus(report);
    },
    (error) => {
      console.error(String(error.message ?? error));
      process.exit(1);
    }
  );
}
