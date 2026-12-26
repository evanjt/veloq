import React from 'react';
import { View, useWindowDimensions } from 'react-native';
import {
  FfiControlReason,
  FfiFailedKind,
  FfiJobControl,
  FfiJobFailureReason,
  FfiJobGroup,
  FfiJobPlace,
  FfiRunUnit,
  FfiJobState,
  FfiJobWait,
  FfiMaxHrSource,
  type FfiFailedActivity,
  type FfiJobRow,
  type FfiJobsHeadline,
  type HrZoneBand,
  type PowerZoneBand,
} from 'veloqrs';
import { SummaryCard } from '@/features/home/components/SummaryCard';
import { ActivityCard } from '@/features/activity/components/ActivityCard';
import { ActivityDetailCard } from '@/features/activity/components/ActivityDetailCard';
import { ZoneTimeCard } from '@/features/activity/components/ZoneTimeCard';
import { HRZonesChart } from '@/features/activity/components/HRZonesChart';
import { PowerZonesChart } from '@/features/activity/components/PowerZonesChart';
import { SectionRow } from '@/features/routes/components/SectionRow';
import { RouteRow } from '@/features/routes/components/RouteRow';
import { FitnessChart } from '@/features/fitness/components/FitnessChart';
import { FormZoneChart } from '@/features/fitness/components/FormZoneChart';
import { BackgroundJobsList } from '@/features/settings/components/BackgroundJobsActivityBar';
import { BackgroundJobErrors } from '@/features/settings/components/BackgroundJobPage';
import { JobErrorActivityList } from '@/features/settings/components/JobErrorActivities';
import { LibraryActionsSection } from '@/features/settings/components/LibraryActionsSection';
import { JobControls } from '@/features/settings/components/JobControls';
import { InsightListCard } from '@/features/insights/components/InsightListCard';
import { HeroNameRow, HeroStatsRow, HeroDateLine } from '@/shared/ui';
import type { HeroStat } from '@/shared/ui';
import type { Insight } from '@/features/insights/types';
import type { GalleryEntry, GalleryVariant } from '@/shared/gallery/types';
import { ABSENT } from '@/shared/format/absent';
import {
  demoDetailData,
  demoFeedCard,
  demoRouteGroup,
  demoSection,
  demoWellnessDays,
} from './demoFixtures';

/** The capture shrinks to its content, so a card drawn for a screen's width is given it. */
function ScreenWidth({ children }: { children: React.ReactNode }) {
  const { width } = useWindowDimensions();
  return <View style={{ width }}>{children}</View>;
}

/** A screen that fills its parent is drawn in a frame, because the stage gives it no height. */
function ScreenFrame({ children }: { children: React.ReactNode }) {
  const { width, height } = useWindowDimensions();
  return <View style={{ width, height: height * 0.7 }}>{children}</View>;
}

function entry<P>(e: GalleryEntry<P>): GalleryEntry {
  return e as unknown as GalleryEntry;
}

/** A variant whose props are read when the gallery draws it, so the demo library loads then. */
function lazy<P>(name: string, props: () => P): GalleryVariant<P> {
  return {
    name,
    get props() {
      return props();
    },
  };
}

const noop = () => undefined;
const LONG_NAME =
  'Early morning out-and-back along the lakeshore to the far end of the valley and home again by the old railway cutting';
const DEMO_ACTIVITY_ID = 'demo-test-0';

const RESUMES_AT = Date.UTC(2026, 11, 6, 8, 30);

function job(token: string, over: Partial<FfiJobRow> = {}): FfiJobRow {
  return {
    job: token,
    units: { handled: FfiRunUnit.Activities, changed: FfiRunUnit.Activities },
    group: FfiJobGroup.SyncAndDownloads,
    state: FfiJobState.Idle,
    place: placeOfState(over.state ?? FfiJobState.Idle),
    done: 0,
    total: 0,
    owed: 0,
    waitsOn: new FfiJobWait.None(),
    controls: [],
    notStoppable: false,
    quiet: false,
    failedActivities: 0,
    failedDestinations: [],
    ...over,
  };
}

function placeOfState(state: FfiJobState): FfiJobPlace {
  if (state === FfiJobState.Failed) return FfiJobPlace.NeedsYou;
  if (state === FfiJobState.Running) return FfiJobPlace.Running;
  if (state === FfiJobState.Waiting) return FfiJobPlace.Waiting;
  return FfiJobPlace.Resting;
}

function headlineOf(rows: readonly FfiJobRow[]): FfiJobsHeadline {
  const count = (place: FfiJobPlace) => rows.filter((row) => row.place === place).length;
  return {
    needsYou: count(FfiJobPlace.NeedsYou),
    running: count(FfiJobPlace.Running),
    waiting: count(FfiJobPlace.Waiting),
  };
}

type SummaryFixture = React.ComponentProps<typeof SummaryCard>;
type ActivityCardFixture = React.ComponentProps<typeof ActivityCard>;
type DetailCardFixture = React.ComponentProps<typeof ActivityDetailCard>;
type SectionRowFixture = React.ComponentProps<typeof SectionRow>;
type RouteRowFixture = React.ComponentProps<typeof RouteRow>;
type FitnessChartFixture = React.ComponentProps<typeof FitnessChart>;
type FormChartFixture = React.ComponentProps<typeof FormZoneChart>;
function jobControls(row: FfiJobRow): JobControlsFixture {
  return { row, refused: null, onControl: () => {}, onDismissRefusal: () => {} };
}

type BackgroundJobsFixture = Omit<
  React.ComponentProps<typeof BackgroundJobsList>,
  'headline' | 'recent'
>;
type JobErrorsFixture = React.ComponentProps<typeof BackgroundJobErrors>;
type JobErrorListFixture = React.ComponentProps<typeof JobErrorActivityList>;
type JobControlsFixture = React.ComponentProps<typeof JobControls>;
type InsightFixture = React.ComponentProps<typeof InsightListCard>;
type ZoneTimeFixture = React.ComponentProps<typeof ZoneTimeCard>;
type HrZonesFixture = React.ComponentProps<typeof HRZonesChart>;
type PowerZonesFixture = React.ComponentProps<typeof PowerZonesChart>;

interface HeroFixture {
  name: string;
  date: string;
  stats: HeroStat[];
  editable?: boolean;
  onSurface?: boolean;
}

function summaryProps(days: number, metrics: number, label: string): SummaryFixture {
  const wellness = demoWellnessDays(days > 1 ? 'typical' : 'single');
  const fitness = wellness.map((d) => d.ctl ?? 0);
  const last = wellness[wellness.length - 1];
  const all: SummaryFixture['supportingMetrics'] = [
    { id: 'weekHours', label: `${label} hours`, value: '6.5', unit: 'h', navigationTarget: '/' },
    { id: 'weekCount', label: `${label} activities`, value: 5, navigationTarget: '/' },
    { id: 'ftp', label: 'FTP', value: 250, unit: 'W', navigationTarget: '/' },
    { id: 'hrv', label: 'HRV', value: 62, unit: 'ms', navigationTarget: '/' },
  ];
  return {
    heroMetric: 'form',
    heroValue: last?.formText ?? last?.form ?? ABSENT,
    heroLabel: 'Form',
    showSparkline: days > 1,
    fitnessData: fitness,
    fatigueData: wellness.map((d) => d.atl ?? 0),
    formData: wellness.map((d) => d.form ?? 0),
    supportingMetrics: all.slice(0, metrics),
  };
}

const ZONE_LABEL = (duration: string) => `Time in zones ${duration}`;
const formatRange = (min: number, max: number | null) =>
  max === null ? `${min}+` : `${min}-${max}`;

function sampleBands(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    zone: i + 1,
    min: i * 40,
    max: i === count - 1 ? undefined : (i + 1) * 40 - 1,
    seconds: 600 * (count - i),
    share: Math.round(100 / count),
  }));
}

function insight(overrides: Partial<Insight>): Insight {
  return {
    id: 'gallery-insight',
    category: 'section_pr',
    priority: 3,
    title: 'New section record',
    line: 'Fastest on the river climb, 12 s under the last best',
    icon: 'trophy',
    iconTone: 'info',
    timestamp: 0,
    isNew: false,
    ...overrides,
  };
}

/** The feature surfaces, each fed from the demo library. */
export const FEATURE_GALLERY_ENTRIES: readonly GalleryEntry[] = [
  entry<SummaryFixture>({
    id: 'summary-card',
    title: 'SummaryCard',
    source: 'src/features/home/components/SummaryCard.tsx',
    render: (props) => <SummaryCard {...props} />,
    variants: [
      lazy('typical', () => summaryProps(42, 4, 'Week')),
      lazy('sparse', () => summaryProps(1, 1, 'Week')),
      lazy('dense', () => summaryProps(42, 4, LONG_NAME)),
    ],
  }),
  entry<ActivityCardFixture>({
    id: 'activity-card',
    title: 'ActivityCard',
    source: 'src/features/activity/components/ActivityCard.tsx',
    note: 'The map preview is the static route line the feed draws; a live map view snapshots blank.',
    render: (props) => <ActivityCard {...props} />,
    variants: [
      lazy('typical', () => ({ activity: demoFeedCard('Ride') })),
      lazy('sparse', () => {
        const {
          distance: _distance,
          avgHr: _avgHr,
          avgPower: _avgPower,
          skyline: _skyline,
          ...bare
        } = demoFeedCard('Ride');
        return { activity: { ...bare, hasGps: false } };
      }),
      lazy('dense', () => ({ activity: { ...demoFeedCard('Ride'), name: LONG_NAME } })),
      lazy('run', () => ({ activity: demoFeedCard('Run') })),
      lazy('swim', () => ({ activity: demoFeedCard('Swim') })),
    ],
  }),
  entry<DetailCardFixture>({
    id: 'activity-detail-card',
    title: 'ActivityDetailCard',
    source: 'src/features/activity/components/ActivityDetailCard.tsx',
    render: (props) => <ActivityDetailCard {...props} />,
    variants: [
      lazy('typical', () => {
        demoDetailData(DEMO_ACTIVITY_ID);
        return { id: DEMO_ACTIVITY_ID };
      }),
      { name: 'sparse', props: { id: 'gallery-no-such-activity', variant: 'screen' } },
    ],
  }),
  entry<SectionRowFixture>({
    id: 'section-row',
    title: 'SectionRow',
    source: 'src/features/routes/components/SectionRow.tsx',
    render: (props) => <SectionRow {...props} />,
    variants: [
      lazy('typical', () => ({ section: demoSection(0, { visitCount: 6 }), onPress: noop })),
      lazy('sparse', () => ({ section: demoSection(1, { name: undefined }) })),
      lazy('dense', () => ({
        section: demoSection(2, { name: LONG_NAME, visitCount: 240, sportTypes: ['Ride', 'Run'] }),
        distanceFromUser: 12_400,
        onPress: noop,
      })),
      lazy('disabled', () => ({ section: demoSection(0), isDisabled: true })),
    ],
  }),
  entry<RouteRowFixture>({
    id: 'route-row',
    title: 'RouteRow',
    source: 'src/features/routes/components/RouteRow.tsx',
    render: (props) => <RouteRow {...props} />,
    variants: [
      lazy('typical', () => ({
        route: demoRouteGroup(0, { activityCount: 8, bestTime: 1800 }),
        navigable: true,
      })),
      lazy('sparse', () => ({
        route: demoRouteGroup(1, { distance: undefined, activityCount: 1 }),
      })),
      lazy('dense', () => ({
        route: demoRouteGroup(2, { name: LONG_NAME, activityCount: 480 }),
        navigable: true,
        distanceFromUser: 56_000,
      })),
    ],
  }),
  entry<FitnessChartFixture>({
    id: 'fitness-chart',
    title: 'FitnessChart',
    source: 'src/features/fitness/components/FitnessChart.tsx',
    render: (props) => <FitnessChart {...props} />,
    variants: [
      lazy('typical', () => ({ data: demoWellnessDays('typical') })),
      lazy('sparse', () => ({ data: demoWellnessDays('single') })),
      lazy('dense', () => ({ data: demoWellnessDays('dense') })),
      { name: 'empty', props: { data: [] } },
      lazy('held', () => ({ data: demoWellnessDays('typical'), held: true })),
    ],
  }),
  entry<FormChartFixture>({
    id: 'form-zone-chart',
    title: 'FormZoneChart',
    source: 'src/features/fitness/components/FormZoneChart.tsx',
    render: (props) => <FormZoneChart {...props} />,
    variants: [
      lazy('typical', () => ({ data: demoWellnessDays('typical') })),
      lazy('sparse', () => ({ data: demoWellnessDays('single') })),
      lazy('dense', () => ({ data: demoWellnessDays('dense') })),
      { name: 'empty', props: { data: [] } },
    ],
  }),
  entry<InsightFixture>({
    id: 'insight-list-card',
    title: 'InsightListCard',
    source: 'src/features/insights/components/InsightListCard.tsx',
    render: (props) => <InsightListCard {...props} />,
    variants: [
      { name: 'typical', props: { insight: insight({}), onPress: noop } },
      {
        name: 'sparse',
        props: { insight: insight({ line: 'Rested', category: 'hrv_trend' }), onPress: noop },
      },
      {
        name: 'dense',
        props: {
          insight: insight({
            line: LONG_NAME,
            isNew: true,
            category: 'efficiency_trend',
          }),
          onPress: noop,
        },
      },
    ],
  }),
  entry<HeroFixture>({
    id: 'detail-hero',
    title: 'DetailHero',
    source: 'src/shared/ui/DetailHero.tsx',
    note: 'The hero is drawn without its map; a live map view snapshots blank.',
    render: ({ name, date, stats, editable, onSurface }) => (
      <View>
        <HeroNameRow
          name={name}
          onSurface={onSurface ?? true}
          {...(editable ? { editable: { testIDPrefix: 'gallery-hero', onStartEdit: noop } } : {})}
        />
        <HeroDateLine>{date}</HeroDateLine>
        <HeroStatsRow stats={stats} onSurface={onSurface ?? true} />
      </View>
    ),
    variants: [
      {
        name: 'typical',
        props: {
          name: 'Morning ride',
          date: 'Sat 5 Dec, 07:12',
          editable: true,
          stats: [
            { text: '42.2 km', label: 'Distance: 42.2 km' },
            { text: '1:32:10', label: 'Time: 1:32:10' },
            { text: '640 m', label: 'Climb: 640 m' },
          ],
        },
      },
      {
        name: 'sparse',
        props: { name: 'Ride', date: 'Sat 5 Dec', stats: [{ text: '1:02', label: 'Time: 1:02' }] },
      },
      {
        name: 'dense',
        props: {
          name: LONG_NAME,
          date: 'Saturday 5 December 2026, 07:12 to 09:44',
          editable: true,
          stats: [
            { text: '1,042.2 km', label: 'Distance: 1,042.2 km' },
            { text: '120:32:10', label: 'Time: 120:32:10' },
            { text: '12,640 m', label: 'Climb: 12,640 m' },
            { text: '1,240 kcal', label: 'Energy: 1,240 kcal' },
          ],
        },
      },
    ],
  }),
  entry<ZoneTimeFixture>({
    id: 'zone-time-card',
    title: 'ZoneTimeCard',
    source: 'src/features/activity/components/ZoneTimeCard.tsx',
    render: (props) => <ZoneTimeCard {...props} />,
    variants: [
      {
        name: 'typical',
        props: {
          blockId: 'gallery-zones',
          title: 'Time in zones',
          headerLabel: 'FTP 250 W',
          zoneTotalLabel: ZONE_LABEL,
          bands: sampleBands(5),
          formatRange,
          chartName: 'Zones',
        },
      },
      {
        name: 'sparse',
        props: {
          blockId: 'gallery-zones-sparse',
          title: 'Time in zones',
          zoneTotalLabel: ZONE_LABEL,
          bands: sampleBands(1),
          formatRange,
          chartName: 'Zones',
        },
      },
      {
        name: 'dense',
        props: {
          blockId: 'gallery-zones-dense',
          title: LONG_NAME,
          headerLabel: LONG_NAME,
          notes: ['Maximum heart rate assumed from age', 'Re-test to refine the zones'],
          zoneTotalLabel: ZONE_LABEL,
          bands: sampleBands(7),
          formatRange,
          chartName: 'Zones',
        },
      },
    ],
  }),
  entry<HrZonesFixture>({
    id: 'hr-zones-chart',
    title: 'HRZonesChart',
    source: 'src/features/activity/components/HRZonesChart.tsx',
    render: (props) => <HRZonesChart {...props} />,
    variants: [
      lazy('typical', () => {
        const detail = demoDetailData(DEMO_ACTIVITY_ID);
        return {
          hrZones: detail?.hrZones as HrZoneBand[] | undefined,
          maxHR: detail?.maxHr,
          maxHrSource: detail?.maxHrSource ?? FfiMaxHrSource.ActivityZones,
        };
      }),
      { name: 'sparse', props: { hrZones: [] } },
    ],
  }),
  entry<PowerZonesFixture>({
    id: 'power-zones-chart',
    title: 'PowerZonesChart',
    source: 'src/features/activity/components/PowerZonesChart.tsx',
    render: (props) => <PowerZonesChart {...props} />,
    variants: [
      lazy('typical', () => {
        const detail = demoDetailData(DEMO_ACTIVITY_ID);
        return { powerZones: (detail?.powerZones ?? []) as PowerZoneBand[], ftp: 250 };
      }),
      { name: 'sparse', props: { powerZones: [], ftp: null } },
    ],
  }),
  entry<JobControlsFixture>({
    id: 'job-controls',
    title: 'JobControls',
    source: 'src/features/settings/components/JobControls.tsx',
    note: 'The engine lists each control and its reason; the section draws only what it lists.',
    render: (props) => <JobControls {...props} />,
    variants: [
      {
        name: 'pausable-running',
        props: jobControls(
          job('elevationBackfill', {
            state: FfiJobState.Running,
            controls: [
              { control: FfiJobControl.Pause, enabled: true },
              { control: FfiJobControl.CancelRun, enabled: true },
            ],
          })
        ),
      },
      {
        name: 'paused',
        props: jobControls(
          job('elevationBackfill', {
            state: FfiJobState.Paused,
            controls: [{ control: FfiJobControl.Resume, enabled: true }],
          })
        ),
      },
      {
        name: 'held-run-now-disabled',
        props: jobControls(
          job('streamBackfill', {
            state: FfiJobState.Waiting,
            controls: [
              {
                control: FfiJobControl.RunNow,
                enabled: false,
                reason: new FfiControlReason.HeldUntil({ untilMs: RESUMES_AT }),
              },
            ],
          })
        ),
      },
      {
        name: 'not-stoppable',
        props: jobControls(job('passRecount', { state: FfiJobState.Running, notStoppable: true })),
      },
    ],
  }),
  entry<BackgroundJobsFixture>({
    id: 'background-jobs-list',
    title: 'BackgroundJobsList',
    source: 'src/features/settings/components/BackgroundJobsActivityBar.tsx',
    note: 'One row per state stands in for the engine, which reports every job at once.',
    render: (props) => (
      <ScreenWidth>
        <BackgroundJobsList {...props} headline={headlineOf(props.rows)} recent={[]} />
      </ScreenWidth>
    ),
    variants: [
      {
        name: 'running',
        props: {
          rows: [
            job('streamBackfill', { state: FfiJobState.Running, done: 120, total: 480 }),
            job('detection'),
          ],
        },
      },
      {
        name: 'waiting-on-share',
        props: {
          rows: [
            job('streamBackfill', {
              state: FfiJobState.Waiting,
              owed: 210,
              waitsOn: new FfiJobWait.DailyShare(),
              untilMs: RESUMES_AT,
            }),
          ],
        },
      },
      {
        name: 'paused',
        props: { rows: [job('elevationBackfill', { state: FfiJobState.Paused, owed: 18 })] },
      },
      {
        name: 'failed',
        props: { rows: [job('partRepair', { state: FfiJobState.Failed })] },
      },
      {
        name: 'held',
        props: {
          rows: [
            job('garminPull', {
              state: FfiJobState.Held,
              place: FfiJobPlace.NeedsYou,
              waitsOn: new FfiJobWait.Athlete(),
            }),
          ],
        },
      },
      {
        name: 'done',
        props: { rows: [job('cutover', { state: FfiJobState.Done })] },
      },
    ],
  }),
  entry<JobErrorsFixture>({
    id: 'background-job-errors',
    title: 'BackgroundJobErrors',
    source: 'src/features/settings/components/BackgroundJobPage.tsx',
    note: 'The failure counts stand in for the engine, which reports them on the job page.',
    render: (props) => (
      <ScreenWidth>
        <BackgroundJobErrors {...props} />
      </ScreenWidth>
    ),
    variants: [
      {
        name: 'three-reasons',
        props: {
          job: 'elevationBackfill',
          failures: [
            { reason: FfiJobFailureReason.NoTrack, activities: 3 },
            { reason: FfiJobFailureReason.Offline, activities: 2 },
            { reason: FfiJobFailureReason.StorageFull, activities: 1 },
          ],
        },
      },
    ],
  }),
  entry<JobErrorListFixture>({
    id: 'job-error-activities',
    title: 'JobErrorActivityList',
    source: 'src/features/settings/components/JobErrorActivities.tsx',
    note: 'The activities stand in for the engine, which pages them one reason at a time.',
    render: (props) => (
      <ScreenFrame>
        <JobErrorActivityList {...props} />
      </ScreenFrame>
    ),
    variants: [
      {
        name: 'activities',
        props: {
          title: 'No GPS track in the activity',
          read: (): FfiFailedActivity[] => [
            {
              activityId: 'gallery-failed-1',
              kind: FfiFailedKind.Activity,
              name: 'Lakeshore loop',
              startDateLocal: '2026-12-05T07:12:00',
              sport: 'Ride',
            },
            {
              activityId: 'gallery-failed-2',
              kind: FfiFailedKind.Activity,
              name: 'Valley climb',
              startDateLocal: '2026-12-03T17:40:00',
              sport: 'Ride',
            },
            {
              activityId: 'gallery-failed-3',
              kind: FfiFailedKind.Activity,
              name: 'Railway cutting',
              startDateLocal: '2026-11-28T09:05:00',
              sport: 'Run',
            },
          ],
          onRetry: noop,
        },
      },
    ],
  }),
  entry<React.ComponentProps<typeof LibraryActionsSection>>({
    id: 'library-actions',
    title: 'LibraryActionsSection',
    source: 'src/features/settings/components/LibraryActionsSection.tsx',
    note: 'A demo library hides this card, so it is drawn as an intervals.icu sign-in would show it.',
    render: (props) => (
      <ScreenWidth>
        <LibraryActionsSection {...props} />
      </ScreenWidth>
    ),
    variants: [{ name: 'signed-in', props: { asMethod: 'oauth' } }],
  }),
];
