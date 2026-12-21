import React from 'react';
import { View, useWindowDimensions } from 'react-native';
import {
  FfiFollowDirection,
  FfiFollowStatus,
  type FfiMergeCandidate,
  type FfiMergeDropped,
  type FfiNextTurn,
  type FfiRouteFollow,
} from 'veloqrs';
import { useTheme } from '@/shared/app';
import { FollowedRouteView } from '@/features/recording/components/FollowedRouteChip';
import { MergeConfirmView } from '@/features/routes/components/MergeConfirmView';
import { PreviewDiffStrip } from '@/features/routes/components/preview/PreviewDiffStrip';
import { SectionLapList } from '@/features/routes/components/section/SectionLapList';
import type {
  SectionLap,
  SectionPerformanceRecord,
} from '@/features/routes/hooks/useSectionPerformances';
import type { GalleryEntry } from '@/shared/gallery/types';

function entry<P>(e: GalleryEntry<P>): GalleryEntry {
  return e as unknown as GalleryEntry;
}

const noop = () => undefined;

/** The capture shrinks to its content, so a card drawn for a screen's width is given it. */
function ScreenWidth({ children }: { children: React.ReactNode }) {
  const { width } = useWindowDimensions();
  return <View style={{ width }}>{children}</View>;
}

/** The sheet's frame without its scroll view, which needs the height a sheet gives it. */
function PlainFrame({ footer, children }: { footer: React.ReactNode; children: React.ReactNode }) {
  return (
    <ScreenWidth>
      {children}
      {footer}
    </ScreenWidth>
  );
}

/** A thinned line as the engine encodes it: a count, a mode byte and zigzag varint deltas. */
function encodeLine(points: readonly (readonly [number, number])[]): ArrayBuffer {
  const out: number[] = [];
  const varint = (value: number) => {
    let v = value;
    while (v > 0x7f) {
      out.push((v % 128) | 0x80);
      v = Math.floor(v / 128);
    }
    out.push(v);
  };
  varint(points.length);
  out.push(0);
  let lat = 0;
  let lng = 0;
  for (const [la, ln] of points) {
    const nextLat = Math.round(la * 1e6);
    const nextLng = Math.round(ln * 1e6);
    for (const delta of [nextLat - lat, nextLng - lng])
      varint(delta >= 0 ? delta * 2 : -delta * 2 - 1);
    lat = nextLat;
    lng = nextLng;
  }
  return new Uint8Array(out).buffer;
}

const MILL_ROAD: readonly (readonly [number, number])[] = [
  [46.2, 7.3],
  [46.2012, 7.3031],
  [46.2018, 7.3079],
  [46.2041, 7.3112],
  [46.2049, 7.3168],
];
const MILL_ROAD_TO_CHURCH: readonly (readonly [number, number])[] = [
  [46.2004, 7.3002],
  [46.2019, 7.3047],
  [46.2023, 7.3101],
  [46.2056, 7.3139],
];

function candidate(over: Partial<FfiMergeCandidate>): FfiMergeCandidate {
  return {
    sectionId: 'gallery-merge-candidate',
    name: 'Mill Road climb',
    sportTypes: ['Ride'],
    distanceMeters: 1_850,
    visitCount: 7,
    overlapPct: 0.82,
    centerDistanceMeters: 140,
    encodedPolyline: encodeLine(MILL_ROAD),
    ...over,
  };
}

const MERGE_PRIMARY = {
  id: 'gallery-merge-primary',
  name: 'Mill Road',
  sportTypes: ['Ride'],
  visitCount: 12,
  distanceMeters: 1_920,
};

const MERGE_CANDIDATES: FfiMergeCandidate[] = [
  candidate({}),
  candidate({
    sectionId: 'gallery-merge-candidate-two',
    name: 'Mill Road to the church',
    visitCount: 4,
    overlapPct: 0.64,
    centerDistanceMeters: 210,
    distanceMeters: 1_700,
    encodedPolyline: encodeLine(MILL_ROAD_TO_CHURCH),
  }),
];

const DROPPED: FfiMergeDropped[] = [
  { activityId: 'gallery-dropped-1', name: 'Sunday spin', startDate: 1_767_000_000 },
  { activityId: 'gallery-dropped-2', name: 'Lunch loop', startDate: 1_766_400_000 },
];

type MergeFixture = React.ComponentProps<typeof MergeConfirmView>;

function lap(index: number, over: Partial<SectionLap> = {}): SectionLap {
  return {
    id: `gallery-lap-${index}`,
    activityId: 'gallery-lapped-run',
    time: 212 + index * 3,
    pace: 5.2,
    distance: 1_100,
    direction: 'same',
    startIndex: index * 400,
    endIndex: index * 400 + 380,
    avgHr: 158,
    avgPower: 241,
    excluded: false,
    isRecord: false,
    estimated: false,
    vamMPerH: null,
    verticalWPerKg: null,
    ...over,
  };
}

function lappedRecord(): SectionPerformanceRecord {
  const laps = [lap(0, { isRecord: true }), lap(1, { estimated: true }), lap(2)];
  return {
    activityId: 'gallery-lapped-run',
    activityName: 'Hill repeats',
    activityDate: new Date(2026, 10, 14, 7, 30),
    laps,
    lapCount: laps.length,
    bestTime: 212,
    bestPace: 5.2,
    bestPaceText: null,
    bestForwardTime: 212,
    bestReverseTime: null,
    bestEstimated: false,
    avgTime: 218,
    avgPace: 5.0,
    avgPaceText: null,
    direction: 'same',
    sectionDistance: 1_100,
  };
}

type LapFixture = Omit<React.ComponentProps<typeof SectionLapList>, 'isDark'>;

function LapListFixture(props: LapFixture) {
  const { isDark } = useTheme();
  return (
    <ScreenWidth>
      <SectionLapList {...props} isDark={isDark} />
    </ScreenWidth>
  );
}

function follow(over: Partial<FfiRouteFollow>): FfiRouteFollow {
  return {
    alongM: 6_400,
    remainingM: 11_300,
    crossTrackM: 4,
    routeBearingDeg: 90,
    bearingToRouteDeg: 0,
    status: FfiFollowStatus.OnRoute,
    direction: FfiFollowDirection.Forward,
    ...over,
  };
}

const TURN: FfiNextTurn = { alongM: 6_520, distanceM: 120, angleDeg: -78 };

const FOLLOWED_ROUTE = { name: 'Lakeshore loop', distanceMeters: 17_700, bestTimeSeconds: 2_940 };

type FollowFixture = React.ComponentProps<typeof FollowedRouteView>;

function followed(guidance: FfiRouteFollow, heading: number | null = 90): FollowFixture {
  return { route: FOLLOWED_ROUTE, onStop: noop, guidance, heading };
}

type DiffFixture = React.ComponentProps<typeof PreviewDiffStrip>;

/** Section screens whose states the demo library cannot reach, drawn from fixtures. */
export const SECTION_GALLERY_ENTRIES: readonly GalleryEntry[] = [
  entry<MergeFixture>({
    id: 'merge-confirm',
    title: 'MergeConfirmView',
    source: 'src/features/routes/components/MergeConfirmView.tsx',
    note: 'The sheet is drawn in a plain frame, with the rides its preview lists as left out.',
    render: (props) => <MergeConfirmView {...props} />,
    variants: [
      {
        name: 'candidates',
        props: {
          input: { primary: MERGE_PRIMARY, candidates: MERGE_CANDIDATES },
          previewDropped: () => DROPPED,
          onMerge: noop,
          onCancel: noop,
          initialCandidateId: 'gallery-merge-candidate',
          Frame: PlainFrame,
        },
      },
    ],
  }),
  entry<LapFixture>({
    id: 'section-lap-list',
    title: 'SectionLapList',
    source: 'src/features/routes/components/section/SectionLapList.tsx',
    note: 'The second lap is a time the engine projected to a gate.',
    render: (props) => <LapListFixture {...props} />,
    variants: [
      {
        name: 'estimated-lap',
        props: {
          records: [lappedRecord()],
          onExcludeLap: noop,
          onIncludeLap: noop,
        },
      },
    ],
  }),
  entry<DiffFixture>({
    id: 'preview-diff-strip',
    title: 'PreviewDiffStrip',
    source: 'src/features/routes/components/preview/PreviewDiffStrip.tsx',
    note: 'The strip the rescan preview shows once a run has finished, before Keep or Discard.',
    render: (props) => (
      <ScreenWidth>
        <PreviewDiffStrip {...props} />
      </ScreenWidth>
    ),
    variants: [
      {
        name: 'after-rescan',
        props: {
          counts: { current: 38, proposed: 32, unchanged: 5, changed: 21, new: 6, gone: 12 },
        },
      },
    ],
  }),
  entry<FollowFixture>({
    id: 'followed-route',
    title: 'FollowedRouteView',
    source: 'src/features/recording/components/FollowedRouteChip.tsx',
    render: (props) => (
      <ScreenWidth>
        <FollowedRouteView {...props} />
      </ScreenWidth>
    ),
    variants: [
      { name: 'on-route', props: followed(follow({ nextTurn: TURN })) },
      {
        name: 'off-route',
        props: followed(
          follow({
            status: FfiFollowStatus.OffRoute,
            crossTrackM: 85,
            bearingToRouteDeg: 40,
          })
        ),
      },
      { name: 'back-on-route', props: followed(follow({ alongM: 7_100, remainingM: 10_600 })) },
    ],
  }),
];
