import type {
  FfiActivityChangeState,
  FfiActivityDetailData,
  FfiCadenceUnit,
  FfiMaxHrSource,
  FfiStubVerdict,
} from 'veloqrs';

type Overrides = { [K in keyof FfiActivityDetailData]?: FfiActivityDetailData[K] | undefined };

// The first members of the generated enums, written as numbers so that a test which replaces the
// binding module still builds the record.
const ACTIVITY_ZONES = 0 as FfiMaxHrSource;
const RPM = 0 as FfiCadenceUnit;
const NOT_STUB = 1 as FfiStubVerdict;
const UNCHANGED = 1 as FfiActivityChangeState;

/**
 * The engine's detail read of one activity, with every field the generated record holds. A case
 * names only the fields it is about. A field added to the record fails the type check here, once,
 * rather than crashing the suites whose literal lacks it.
 */
export function ffiActivityDetailData(overrides: Overrides = {}): FfiActivityDetailData {
  const complete: FfiActivityDetailData = {
    exerciseGroups: [],
    activityCount: 1,
    hasGpsTrack: false,
    hasSamples: false,
    trackWithoutTimes: false,
    sectionCount: 0,
    routeGroups: [],
    representativeSignature: new ArrayBuffer(0),
    matchedSections: [],
    customSections: [],
    encounters: [],
    sectionCardCount: 0,
    memberships: [],
    highlights: {
      indicators: [],
      routeHighlights: [],
      newGround: [],
      strengthCards: [],
      sectionCounts: [],
    },
    sectionTraces: [],
    prSectionIds: [],
    preview: { records: [] },
    maxHr: 0,
    maxHrSource: ACTIVITY_ZONES,
    hrZones: [],
    summary: { cadenceUnit: RPM },
    powerZones: [],
    hrZoneSeconds: 0,
    powerZoneSeconds: 0,
    ledgerChanges: [],
    routeChanges: [],
    bestEfforts: [],
    changeState: UNCHANGED,
    changedSectionCount: 0,
    stub: NOT_STUB,
    lostTrack: false,
    originalUnreadable: false,
    lostSeries: [],
    provenance: 1 as FfiActivityDetailData['provenance'],
    heatmapHidden: false,
    edits: { edited: {}, changes: [], source: {}, joined: false },
    labels: [],
    planSteps: [],
    blocks: [],
    seriesComputedHere: false,
    suppliedParts: [],
    filledSeries: [],
    placesSummary: { heldAt: [] },
    serverFigures: false,
  };
  const merged: Record<string, unknown> = { ...complete };
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) merged[key] = value;
  }
  return merged as unknown as FfiActivityDetailData;
}
