import type { FfiCadenceUnit, FfiMaxHrSource, FfiStubVerdict } from 'veloqrs';
import type {
  ActivityDetailBundle,
  useActivityDetailData,
} from '@/features/activity/hooks/useActivityDetailData';

type Overrides = { [K in keyof ActivityDetailBundle]?: ActivityDetailBundle[K] | undefined };

// The first member of the generated enum, written as its number so that a test which replaces
// the binding module still builds the bundle.
const ACTIVITY_ZONES = 0 as FfiMaxHrSource;
const RPM = 0 as FfiCadenceUnit;
const NOT_STUB = 1 as FfiStubVerdict;

/**
 * The detail screen's read of one activity, with every field the type holds. A case names only
 * the fields it is about. A field added to the type fails the type check here, once, rather than
 * crashing the suites whose literal lacks it.
 */
export function activityDetailBundle(overrides: Overrides = {}): ActivityDetailBundle {
  const complete: ActivityDetailBundle = {
    exerciseGroups: [],
    strengthRecord: null,
    liftPairing: null,
    watchQuestion: null,
    activityCount: 1,
    hasGpsTrack: false,
    terrainPose: null,
    terrainPosePanel: null,
    hasSamples: false,
    trackWithoutTimes: false,
    fitSource: null,
    fitKeptFrom: null,
    sectionCount: 0,
    routeGroups: [],
    representativeSignature: new ArrayBuffer(0),
    matchedSections: [],
    customSections: [],
    encounters: [],
    sectionCardCount: 0,
    highlights: {
      indicators: [],
      routeHighlights: [],
      newGround: [],
      strengthCards: [],
      sectionCounts: [],
    },
    sectionTraces: {},
    prSectionIds: new Set<string>(),
    preview: { records: [] },
    maxHR: 0,
    maxHrSource: ACTIVITY_ZONES,
    hrZones: [],
    powerZones: [],
    hrZoneSeconds: 0,
    powerZoneSeconds: 0,
    summary: { cadenceUnit: RPM },
    ledgerChanges: [],
    routeChanges: [],
    bestEfforts: [],
    changeState: 'unchanged',
    changedSectionCount: 0,
    intervalsId: null,
    poolSwim: null,
    syncFailure: null,
    heldBack: null,
    weather: null,
    stub: NOT_STUB,
    lostTrack: false,
    lostSeries: [],
    originalUnreadable: false,
    provenance: null,
    placesSummary: { heldAt: [] },
    serverFigures: false,
    heatmapHidden: false,
    replacedClimb: null,
    edits: { edited: {}, changes: [], source: {}, joined: false },
    labels: [],
    planSteps: [],
    planEntry: null,
    planStay: null,
    blocks: [],
  };
  const merged: Record<string, unknown> = { ...complete };
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) merged[key] = value;
  }
  return merged as unknown as ActivityDetailBundle;
}

type Read = ReturnType<typeof useActivityDetailData>;

/** What `useActivityDetailData` hands a screen: nothing read yet unless the case gives the bundle or an error. */
export function activityDetailRead(overrides: Partial<Read> = {}): Read {
  return { data: null, error: undefined, refresh: jest.fn(), ...overrides };
}
