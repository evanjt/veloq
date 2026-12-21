/**
 * Tests for convertNativeSectionToApp from sectionConversions.ts.
 */

import {
  convertNativeSectionToApp,
  convertSectionWithPolylineToApp,
} from '@/shared/ffi/sectionConversions';
import type { Section as NativeSection } from 'veloqrs';

import { encodeTrack } from '@/__tests__/__shared__/trackBytes';

// Real decoder, native binding stubbed out: the encoded bytes are the point.
jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    decodeCoords: jest.requireActual('../../../../modules/veloqrs/src/coords').decodeCoords,
  })
);

jest.mock('@/shared/ffi/ffiConversions', () => ({
  convertActivityPortions: (portions: { direction: string }[]) =>
    portions.map((p) => ({
      ...p,
      direction: p.direction === 'reverse' ? 'reverse' : 'same',
    })),
}));

// ---------------------------------------------------------------------------
// Both producers send the one section record: the in-memory catalogue
// (getSections, getSectionById) and the database (getSectionsForActivity).
// ---------------------------------------------------------------------------

function makeCatalogueSection(overrides: Record<string, unknown> = {}): NativeSection {
  return {
    id: 'section-1',
    sectionType: 'auto',
    sportTypes: ['Ride'],
    encodedPolyline: encodeTrack([
      { latitude: 48.0, longitude: 11.0 },
      { latitude: 48.1, longitude: 11.1 },
    ]),
    representativeActivityId: 'act-1',
    activityIds: ['act-1', 'act-2'],
    activityPortions: [{ activityId: 'act-1', direction: 'same', startIndex: 0, endIndex: 10 }],
    routeIds: ['route-1'],
    visitCount: 5,
    distanceMeters: 1200,
    name: 'Hill Climb',
    confidence: 0.85,
    observationCount: 4,
    averageSpread: 12.5,
    pointDensity: [3, 4, 5],
    stability: 0.9,
    version: 2,
    updatedAt: '2026-01-15T10:00:00Z',
    createdAt: '2026-01-01T08:00:00Z',
    isUserDefined: false,
    disabled: false,
    supersededBy: null,
    ...overrides,
  } as unknown as NativeSection;
}

// ---------------------------------------------------------------------------
// convertNativeSectionToApp
// ---------------------------------------------------------------------------

describe('convertNativeSectionToApp', () => {
  it('carries the elevation loss the engine recorded', () => {
    const native = makeCatalogueSection({ elevationGainM: 12, elevationLossM: 640 });
    const result = convertNativeSectionToApp(native);

    expect(result.elevationGainM).toBe(12);
    expect(result.elevationLossM).toBe(640);
  });

  it('converts activityPortions with direction casting', () => {
    const native = makeCatalogueSection({
      activityPortions: [
        { activityId: 'a1', direction: 'same', startIndex: 0, endIndex: 5 },
        { activityId: 'a2', direction: 'reverse', startIndex: 3, endIndex: 8 },
      ],
    });
    const result = convertNativeSectionToApp(native);

    expect(result.activityPortions).toHaveLength(2);
    expect(result.activityPortions![0].direction).toBe('same');
    expect(result.activityPortions![1].direction).toBe('reverse');
  });
});

// ---------------------------------------------------------------------------
// One builder per engine record, each spreading rather than listing, so an
// enrichment column reaches every screen the day it lands. `isLift` is the case
// in point: a listed builder had it on the detail screen and not on the list,
// which is what listing does to the column nobody remembered to add.
// ---------------------------------------------------------------------------

describe('every builder carries the enrichment columns', () => {
  const ENRICHMENT = {
    elevationGainM: 120.5,
    elevationLossM: 60.25,
    avgGradePercent: 4.2,
    maxGradePercent: 11.7,
    klass: 'climb',
    isLift: true,
    rankScore: 0.91,
    sportRankScore: 0.77,
  };

  it('off the full section record', () => {
    const section = convertNativeSectionToApp(makeCatalogueSection(ENRICHMENT));

    expect(section).toMatchObject(ENRICHMENT);
  });

  it('off the list record, which had been dropping half of them', () => {
    const section = convertSectionWithPolylineToApp({
      id: 'section-3',
      visitCount: 3,
      activityCount: 3,
      distanceMeters: 900,
      confidence: 0.7,
      encodedPolyline: encodeTrack([{ latitude: 46.0, longitude: 7.0 }]),
      sportTypes: ['Ride'],
      isUserDefined: false,
      disabled: false,
      ...ENRICHMENT,
    } as unknown as Parameters<typeof convertSectionWithPolylineToApp>[0]);

    expect(section).toMatchObject(ENRICHMENT);
  });
});

describe('the list builder', () => {
  const LIST_RECORD = {
    id: 'section-5',
    visitCount: 4,
    activityCount: 4,
    distanceMeters: 1500,
    confidence: 0.6,
    encodedPolyline: encodeTrack([{ latitude: 46.0, longitude: 7.0 }]),
    sportTypes: ['Ride'],
    isUserDefined: true,
    disabled: true,
    supersededBy: 'custom_9',
  };

  function build(overrides: Record<string, unknown> = {}) {
    return convertSectionWithPolylineToApp({
      ...LIST_RECORD,
      ...overrides,
    } as unknown as Parameters<typeof convertSectionWithPolylineToApp>[0]);
  }

  it('reads the flags off the record rather than casting for them', () => {
    expect(build()).toMatchObject({
      isUserDefined: true,
      disabled: true,
      supersededBy: 'custom_9',
    });
  });
});
