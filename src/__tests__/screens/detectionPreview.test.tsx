import { FfiStartOutcome } from 'veloqrs';
import React from 'react';
import { Alert, ScrollView, StyleSheet } from 'react-native';
import Slider from '@react-native-community/slider';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { router } from 'expo-router';
import { PreviewCentrePicker } from '@/features/routes/components/preview/PreviewCentrePicker';
import { PreviewParamPanel } from '@/features/routes/components/preview/PreviewParamPanel';
import { PreviewDiffStrip } from '@/features/routes/components/preview/PreviewDiffStrip';
import { PreviewRunCost } from '@/features/routes/components/preview/PreviewRunCost';
import DetectionPreviewScreen from '@/app/detection-preview';
import { i18n, initialiseI18n, changeLanguage } from '@/i18n';
import { layout, spacing } from '@/theme';
import {
  toPreviewSection,
  type PreviewCentre,
  type PreviewResult,
  type PreviewSection,
} from '../../../modules/veloqrs/src/delegates/preview';
import type { FfiPreviewSection } from '../../../modules/veloqrs/src/generated/veloqrs';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('../__shared__/veloqrsStub').withOverrides({
        ...require('../__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ),
        sections: { getRetiredMapData: () => mockEnv.retiredMap() },
      }),
    () => require('../__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/app/useBackIntercept', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/useBackIntercept', [
    () => ({
      useBackIntercept: (active: boolean, onBack: (carryOut: () => void) => void) => {
        mockBackHold.active = active;
        mockBackHold.onBack = onBack;
      },
    }),
    () => jest.requireActual('@/shared/app/useBackIntercept'),
  ])
);

jest.mock('react-native-safe-area-context', () =>
  require('../__shared__/moduleVariants').variants('react-native-safe-area-context', [
    () => {
      const { View } = require('react-native');
      return {
        ...jest.requireActual('react-native-safe-area-context'),
        useSafeAreaInsets: () => mockInsets,
        SafeAreaProvider: View,
        SafeAreaView: View,
      };
    },
    () => jest.requireActual('react-native-safe-area-context'),
  ])
);

jest.mock('@/shared/app/TopSafeAreaContext', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/TopSafeAreaContext', [
    () => ({
      ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
      useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: mockScreenEdges }),
      useScreenSafeAreaEdges: () => mockScreenEdges,
    }),
    () => jest.requireActual('@/shared/app/TopSafeAreaContext'),
  ])
);

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants('react-i18next', [
    () => {
      const actual = jest.requireActual('react-i18next');
      return {
        ...actual,
        useTranslation: (...args: unknown[]) =>
          mockEnv.realI18n ? actual.useTranslation(...args) : { t: (key: string) => key },
      };
    },
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('react-native-iap', () =>
  require('../__shared__/moduleVariants').variants('react-native-iap', [
    () => ({
      useIAP: () => ({}),
      ErrorCode: {},
    }),
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('expo-router', () =>
  require('../__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      router: { canGoBack: () => true, back: jest.fn(), push: jest.fn() },
      useSegments: () => mockSegments,
      useLocalSearchParams: () => mockEnv.params,
      useFocusEffect: (effect: () => void | (() => void)) => require('react').useEffect(effect, []),
    }),
    () => jest.requireActual('expo-router'),
  ])
);

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app', [
    () => {
      const actual = jest.requireActual('@/shared/app');
      return {
        ...actual,
        useTheme: (...args: unknown[]) =>
          mockEnv.stubShell ? { isDark: false } : actual.useTheme(...args),
        useTopSafeArea: (...args: unknown[]) =>
          mockEnv.stubShell
            ? { hasTopBanner: false, topInset: 0, screenEdges: [] }
            : actual.useTopSafeArea(...args),
        useScreenSafeAreaEdges: (...args: unknown[]) =>
          mockEnv.stubShell ? [] : actual.useScreenSafeAreaEdges(...args),
      };
    },
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('@/features/routes/hooks/useDetectionHold', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/hooks/useDetectionHold', [
    () => {
      const actual = jest.requireActual('@/features/routes/hooks/useDetectionHold');
      return {
        ...actual,
        useDetectionHold: (...args: unknown[]) =>
          mockEnv.hold ? mockEnv.hold() : actual.useDetectionHold(...args),
        useCutoverHeld: (...args: unknown[]) =>
          mockEnv.cutover ? mockEnv.cutover() : actual.useCutoverHeld(...args),
      };
    },
    () => jest.requireActual('@/features/routes/hooks/useDetectionHold'),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEnv.engine(),
      get UNIFIED_CONFIG() {
        return mockEnv.unifiedConfig;
      },
    }),
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('@/features/routes/hooks/usePreviewCentres', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/hooks/usePreviewCentres', [
    () => ({
      usePreviewCentres: () => mockEnv.centres,
    }),
    () => jest.requireActual('@/features/routes/hooks/usePreviewCentres'),
  ])
);

jest.mock('@/features/routes/hooks/usePreviewDetect', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/hooks/usePreviewDetect', [
    () => ({
      usePreviewDetect: () => mockEnv.detect(),
    }),
    () => jest.requireActual('@/features/routes/hooks/usePreviewDetect'),
  ])
);

jest.mock('@/features/routes/hooks/usePreviewCurrentSections', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/hooks/usePreviewCurrentSections',
    [
      () => {
        const actual = jest.requireActual('@/features/routes/hooks/usePreviewCurrentSections');
        return {
          usePreviewCurrentSections: (...args: unknown[]) =>
            mockEnv.currentSections ?? actual.usePreviewCurrentSections(...args),
        };
      },
      () => jest.requireActual('@/features/routes/hooks/usePreviewCurrentSections'),
    ]
  )
);

jest.mock('@/features/routes/hooks/useSectionRescan', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/hooks/useSectionRescan', [
    () => {
      const actual = jest.requireActual('@/features/routes/hooks/useSectionRescan');
      return {
        useSectionRescan: (...args: unknown[]) =>
          mockEnv.rescan ? mockEnv.rescan() : actual.useSectionRescan(...args),
      };
    },
    () => jest.requireActual('@/features/routes/hooks/useSectionRescan'),
  ])
);

jest.mock('@/features/routes/components', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/components', [
    () => {
      const { createElement } = require('react');
      const slot = (name: string) =>
        function PreviewSlot(props: Record<string, unknown>) {
          const component = mockEnv.components[name];
          return component
            ? createElement(component as React.ComponentType<Record<string, unknown>>, props)
            : null;
        };
      return {
        PreviewCentrePicker: slot('PreviewCentrePicker'),
        DetectionPreviewScreen: jest.requireActual(
          '@/features/routes/components/DetectionPreviewScreen'
        ).DetectionPreviewScreen,
        PreviewDiffStrip: slot('PreviewDiffStrip'),
        PreviewRunCost: slot('PreviewRunCost'),
        PreviewMapView: slot('PreviewMapView'),
        PreviewParamPanel: slot('PreviewParamPanel'),
        PreviewSheet: jest.requireActual('@/features/routes/components/preview/PreviewSheet')
          .PreviewSheet,
        PreviewSectionPopover: slot('PreviewSectionPopover'),
        RetiredPairCard: slot('RetiredPairCard'),
        RetiredRowList: slot('RetiredRowList'),
      };
    },
    () => jest.requireActual('@/features/routes/components'),
  ])
);

type Slot = React.ComponentType<never> | null;

const mockBackHold = {
  active: false,
  onBack: (_carryOut: () => void) => {},
};

const mockEnv = {
  engine: (): Record<string, unknown> => ({}),
  unifiedConfig: {} as Record<string, number>,
  centres: {} as unknown,
  detect: (): Record<string, unknown> => ({}),
  currentSections: null as unknown,
  retiredMap: (): unknown => undefined,
  params: {} as Record<string, string>,
  rescan: null as (() => unknown) | null,
  hold: null as (() => unknown) | null,
  cutover: null as (() => boolean) | null,
  components: {} as Record<string, Slot>,
  realI18n: false,
  stubShell: false,
};

const mockInsets = { top: 0, bottom: 0, left: 0, right: 0 };

let mockScreenEdges: string[] = [];

let mockSegments: string[] = ['detection-preview'];

const NO_CHILDREN: Record<string, Slot> = {
  PreviewCentrePicker: null,
  PreviewDiffStrip: null,
  PreviewRunCost: null,
  PreviewMapView: null,
  PreviewParamPanel: null,
  PreviewSectionPopover: null,
  RetiredPairCard: null,
  RetiredRowList: null,
};

function resetEnv() {
  mockInsets.bottom = 0;
  mockEnv.currentSections = null;
  mockEnv.retiredMap = () => undefined;
  mockEnv.params = {};
  mockEnv.rescan = null;
  mockEnv.hold = null;
  mockEnv.cutover = null;
  mockEnv.components = NO_CHILDREN;
  mockEnv.realI18n = false;
  mockEnv.stubShell = false;
}

function flatten(style: unknown) {
  return Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style;
}

const BYTES = [0x01, 0x7f, 0x00, 0xff, 0x80];

function row(overrides: Partial<FfiPreviewSection> = {}): FfiPreviewSection {
  return {
    id: 's1',
    status: 'new',
    polyline: new Uint8Array(BYTES).buffer,
    visits: 3,
    distanceM: 1200,
    pinned: false,
    ...overrides,
  };
}

afterAll(settleVariants);

describe('detectionPreview', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/useBackIntercept', 0);
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/app/TopSafeAreaContext', 0);
    useVariant('react-i18next', 0);
    useVariant('react-native-iap', 0);
    useVariant('expo-router', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/routes/hooks/useDetectionHold', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/routes/hooks/usePreviewCentres', 0);
    useVariant('@/features/routes/hooks/usePreviewDetect', 0);
    useVariant('@/features/routes/hooks/usePreviewCurrentSections', 0);
    useVariant('@/features/routes/hooks/useSectionRescan', 0);
    useVariant('@/features/routes/components', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  // The binding registers a TurboModule at import time. A hook on this screen's
  // import path compares against one of its generated enums, so the stub is the
  // module here.

  // The stub navigator has no stack to hold, so the hold the screen asks for is
  // recorded and the test plays the back press.

  /**
   * What each describe below sets before its cases run. The mocks read it at
   * render time, so every describe gets the screen's surroundings it was written
   * against: its engine, its hook results, which children render for real, and
   * whether the translations and the app shell are real.
   */

  /** Every child stubbed, which is what most describes want: they are about the screen. */

  /** The surroundings each describe starts from before it sets its own. */

  /**
   * Scenario: the preview is a stack screen, and the tab bar draws only inside
   * the tabs group, so nothing covers the bottom of the panel but the system
   * inset, which the screen's safe area already takes. On a 640 dp screen every
   * dp the panel pads is a dp the parameter card loses.
   * Expected behaviour: the panel and the safe area together clear the inset
   * once, and keep a margin off the edge on a phone that reports none.
   */

  describe('detection preview bottom buffer', () => {
    beforeEach(() => {
      resetEnv();
      mockScreenEdges = ['top', 'bottom', 'left', 'right'];
      mockEnv.engine = () => ({
        sectionDetectionAwaiting: () => 0,
        subscribe: () => () => {},
        getSectionConfig: () => ({
          proximityThreshold: 50,
          minSectionLength: 500,
          maxSectionLength: 20000,
          minActivities: 3,
          divergenceThreshold: 0.2,
        }),
        setSectionConfig: jest.fn(),
        forceRedetectSections: jest.fn(),
      });
      mockEnv.unifiedConfig = {
        proximityThreshold: 50,
        minSectionLength: 500,
        maxSectionLength: 20000,
        minActivities: 3,
        divergenceThreshold: 0.2,
      };
      mockEnv.centres = { centres: [], labels: [] };
      mockEnv.detect = () => ({
        status: 'idle',
        progress: null,
        result: null,
        refusal: null,
        start: jest.fn(),
        cancel: jest.fn(),
        reset: jest.fn(),
      });
    });

    /** How far the panel's content sits from the screen edge: its padding and the safe area's. */
    async function panelPaddingBottom() {
      const tree = await render(<DetectionPreviewScreen />);
      const style = tree.getByTestId('preview-control-panel').props.style;
      const flat = Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style;
      await tree.unmount();
      return flat.paddingBottom + (mockScreenEdges.includes('bottom') ? mockInsets.bottom : 0);
    }

    afterEach(() => {
      mockInsets.bottom = 0;
      mockScreenEdges = [];
    });

    vaultIt(
      'reserves nothing for the tab bar, only a margin, when the device has no inset',
      async () => {
        mockInsets.bottom = 0;
        expect(await panelPaddingBottom()).toBe(spacing.md);
      }
    );

    vaultIt('keeps the gesture inset whole', async () => {
      mockInsets.bottom = 34;
      expect(await panelPaddingBottom()).toBe(34);
    });

    vaultIt('clears the inset once whatever its size', async () => {
      for (const bottom of [0, 16, 34, 48]) {
        mockInsets.bottom = bottom;
        expect(await panelPaddingBottom()).toBe(Math.max(bottom, spacing.md));
      }
    });
  });

  /**
   * Scenario: a preview run has finished and its diff is on the map, then the
   * athlete picks a different riding area.
   *
   * Expected behaviour: the held diff goes with the area it was about. It is
   * held across a re-run of the same area on purpose, so nothing else clears it
   * and a result from one area would otherwise be drawn over another.
   */

  describe('changing the riding area under a finished preview', () => {
    const CONFIG = {
      proximityThreshold: 50,
      minSectionLength: 500,
      maxSectionLength: 20000,
      minActivities: 3,
      divergenceThreshold: 0.2,
    };

    const CENTRES: PreviewCentre[] = [
      {
        binKey: 'a',
        lat: -33.86,
        lng: 151.2,
        visitTotal: 20,
        sectionCount: 4,
        routeCount: 0,
        name: null,
        source: 'sections',
      },
      {
        binKey: 'b',
        lat: -37.81,
        lng: 144.96,
        visitTotal: 9,
        sectionCount: 2,
        routeCount: 0,
        name: null,
        source: 'sections',
      },
    ];

    const mockReset = jest.fn();
    const mockPreviewState = {
      status: 'complete' as const,
      progress: null,
      result: {
        counts: { current: 2, proposed: 3, unchanged: 1, changed: 1, new: 1, gone: 0 },
        pool: { activities: 12, empty: 0, unreadable: 0 },
        elapsedMs: 900,
      },
      refusal: null,
      start: jest.fn(() => true),
      cancel: jest.fn(),
      reset: mockReset,
    };

    // The real picker is a horizontal list; one button per centre is enough to
    // make the selection here.
    function CentreButtons({
      centres,
      onSelect,
    }: {
      centres: PreviewCentre[];
      onSelect: (c: PreviewCentre) => void;
    }) {
      const { Pressable, Text, View } = require('react-native');
      return (
        <View>
          {centres.map((c) => (
            <Pressable key={c.binKey} testID={`centre-${c.binKey}`} onPress={() => onSelect(c)}>
              <Text>{c.binKey}</Text>
            </Pressable>
          ))}
        </View>
      );
    }

    beforeEach(() => {
      resetEnv();
      mockEnv.engine = () => ({
        sectionDetectionAwaiting: () => 0,
        subscribe: () => () => {},
        getSectionConfig: () => CONFIG,
        setSectionConfig: jest.fn(),
        forceRedetectSections: jest.fn(),
      });
      mockEnv.unifiedConfig = CONFIG;
      mockEnv.centres = { centres: CENTRES, labels: {} };
      mockEnv.detect = () => mockPreviewState;
      mockEnv.components = {
        PreviewCentrePicker: CentreButtons,
        PreviewDiffStrip: PreviewDiffStrip,
        PreviewRunCost: PreviewRunCost,
        PreviewMapView: null,
        PreviewParamPanel: PreviewParamPanel,
        PreviewSectionPopover: null,
      };
    });

    beforeEach(() => mockReset.mockClear());

    it('drops the diff that was about the previous area', async () => {
      const tree = await render(<DetectionPreviewScreen />);

      await fireEvent.press(tree.getByTestId('centre-b'));

      expect(mockReset).toHaveBeenCalledTimes(1);
    });

    it('leaves the diff alone when the same area is picked again', async () => {
      const tree = await render(<DetectionPreviewScreen />);

      await fireEvent.press(tree.getByTestId('centre-a'));

      expect(mockReset).not.toHaveBeenCalled();
    });
  });

  /**
   * Scenario: opening the detection preview screen.
   * Expected behaviour: the map carries the live catalogue for the chosen riding
   * area straight away, so the first thing on screen is what the detector holds
   * today. The Preview button then runs a proposal against it, and the proposal
   * supersedes the catalogue on the map.
   */

  describe('detection preview screen', () => {
    const CENTRE: PreviewCentre = {
      binKey: '9:27',
      lat: 47.5,
      lng: 8.7,
      visitTotal: 40,
      sectionCount: 2,
      routeCount: 0,
      name: null,
      source: 'sections',
    };

    function section(id: string): PreviewSection {
      return {
        id,
        liveId: id,
        status: 'unchanged',
        name: `Section ${id}`,
        polyline: new ArrayBuffer(0),
        visits: 7,
        distanceM: 4200,
        elevationGainM: 88,
        avgGradePercent: 2.1,
        pinned: false,
      };
    }

    const LIVE_CATALOGUE = [section('live-a'), section('live-b')];

    const RESULT: PreviewResult = {
      pool: { activities: 10, empty: 0, unreadable: 0 },
      elapsedMs: 12,
      config: {
        proximityThreshold: 50,
        minSectionLength: 500,
        maxSectionLength: 10000,
        minActivities: 3,
        divergenceThreshold: 0.2,
      },
      counts: { current: 2, proposed: 1, unchanged: 0, changed: 0, new: 1, gone: 2 },
      sections: [{ ...section('proposed-a'), liveId: null, status: 'new' }],
    };

    const mockGetPreviewCurrentSections = jest.fn((_lat: number, _lng: number) => LIVE_CATALOGUE);
    const mockStart = jest.fn();
    let mockResult: PreviewResult | null = null;

    function MapWithIds({
      currentSections,
      result,
    }: {
      currentSections: { id: string }[];
      result: { sections: { id: string }[] } | null;
    }) {
      const { Text, View } = require('react-native');
      return (
        <View testID="preview-map">
          <Text testID="preview-map-current">
            {(currentSections ?? []).map((s) => s.id).join(',')}
          </Text>
          <Text testID="preview-map-result">
            {(result?.sections ?? []).map((s) => s.id).join(',')}
          </Text>
        </View>
      );
    }

    beforeEach(() => {
      resetEnv();
      mockEnv.engine = () => ({
        sectionDetectionAwaiting: () => 0,
        subscribe: () => () => {},
        getSectionConfig: () => ({
          proximityThreshold: 50,
          minSectionLength: 500,
          maxSectionLength: 10000,
          minActivities: 3,
          divergenceThreshold: 0.2,
        }),
        getPreviewCurrentSections: (lat: number, lng: number) =>
          mockGetPreviewCurrentSections(lat, lng),
      });
      mockEnv.unifiedConfig = {
        proximityThreshold: 50,
        minSectionLength: 500,
        maxSectionLength: 10000,
        minActivities: 3,
        divergenceThreshold: 0.2,
      };
      mockEnv.centres = { centres: [CENTRE], labels: [null] };
      mockEnv.detect = () => ({
        status: 'idle',
        progress: null,
        result: mockResult,
        refusal: null,
        start: (...args: unknown[]) => mockStart(...args),
        cancel: jest.fn(),
        reset: jest.fn(),
      });
      mockEnv.components = { ...NO_CHILDREN, PreviewMapView: MapWithIds };
    });

    beforeEach(() => {
      mockGetPreviewCurrentSections.mockClear();
      mockStart.mockClear();
      mockResult = null;
    });

    it('shows the live catalogue for the chosen area without a run', async () => {
      const tree = await render(<DetectionPreviewScreen />);

      expect(mockGetPreviewCurrentSections).toHaveBeenCalledWith(CENTRE.lat, CENTRE.lng);
      expect(tree.getByTestId('preview-map-current').props.children).toBe('live-a,live-b');
      expect(mockStart).not.toHaveBeenCalled();
    });

    vaultIt('renders no Preview button, since a changed value re-runs on its own', async () => {
      const tree = await render(<DetectionPreviewScreen />);

      expect(tree.queryByTestId('preview-run-button')).toBeNull();
      expect(tree.queryByRole('button', { name: 'settings.previewRun' })).toBeNull();
    });

    vaultIt('lets a finished proposal supersede the catalogue on the map', async () => {
      mockResult = RESULT;
      const tree = await render(<DetectionPreviewScreen />);

      expect(tree.getByTestId('preview-map-result').props.children).toBe('proposed-a');
    });

    vaultIt('says so when the catalogue read fails, rather than drawing a blank map', async () => {
      mockGetPreviewCurrentSections.mockImplementationOnce(() => {
        throw new Error('engine gone');
      });

      const tree = await render(<DetectionPreviewScreen />);

      expect(tree.getByTestId('preview-current-failed').props.children).toBe(
        'settings.previewCurrentFailed'
      );
    });

    vaultIt('stays quiet when the area honestly holds nothing', async () => {
      mockGetPreviewCurrentSections.mockImplementationOnce(() => []);

      const tree = await render(<DetectionPreviewScreen />);

      expect(tree.queryByTestId('preview-current-failed')).toBeNull();
    });
  });

  /**
   * Scenario: every real detect is refused while the detector cutover is owed,
   * and the sections page says detection is paused. The preview is not on that
   * path and is not held: it loads a subset, runs the detector to show what
   * different settings produce, and touches no catalogue until the athlete
   * accepts.
   *
   * Expected behaviour: it keeps running during the hold and says the library is
   * still migrating. A notice, not a door.
   */

  describe('the preview during the detector cutover', () => {
    const mockCutover = jest.fn<boolean, []>(() => false);

    beforeEach(() => {
      resetEnv();
      mockEnv.realI18n = true;
      mockEnv.stubShell = true;
      mockEnv.cutover = () => mockCutover();
      mockEnv.engine = () => ({
        sectionDetectionAwaiting: () => 0,
        getSectionConfig: () => null,
        subscribe: () => () => {},
      });
      mockEnv.unifiedConfig = {
        proximityThreshold: 200,
        minSectionLength: 150,
        maxSectionLength: 200000,
        minActivities: 2,
        divergenceThreshold: 0.15,
      };
      mockEnv.centres = { centres: [], labels: {} };
      mockEnv.currentSections = { sections: [], failed: false };
      mockEnv.rescan = () => ({ forceRescan: jest.fn() });
      mockEnv.detect = () => ({
        status: 'idle',
        progress: null,
        result: null,
        refusal: null,
        start: jest.fn(),
        cancel: jest.fn(),
      });
    });

    beforeEach(() => {
      mockCutover.mockReturnValue(false);
    });

    vaultIt('says the library is still migrating while the cutover is owed', async () => {
      mockCutover.mockReturnValue(true);
      const { getByTestId } = await render(<DetectionPreviewScreen />);

      expect(getByTestId('preview-migrating')).toBeTruthy();
    });

    vaultIt('says nothing on a database that owes no cutover', async () => {
      const { queryByTestId } = await render(<DetectionPreviewScreen />);

      expect(queryByTestId('preview-migrating')).toBeNull();
    });

    /// The upgrade path owes the cutover and the elevation queue together, and
    /// the hold the hook ranks first is the backfill's. The notice follows the
    /// cutover, not that ranking.
    vaultIt('says the library is migrating while elevation is also owed', async () => {
      mockEnv.hold = () => 'elevation-waiting';
      mockCutover.mockReturnValue(true);
      const { getByTestId } = await render(<DetectionPreviewScreen />);

      expect(getByTestId('preview-migrating')).toBeTruthy();
    });

    vaultIt('says nothing when only the elevation backfill is owed', async () => {
      mockEnv.hold = () => 'elevation-waiting';
      const { queryByTestId } = await render(<DetectionPreviewScreen />);

      expect(queryByTestId('preview-migrating')).toBeNull();
    });

    /// Scenario: the start's refusal is the engine's own answer, and each one
    /// ends differently, so each reads as its own line.
    /// Expected behaviour: the elevation line shows only under an elevation hold.
    describe('a refused start', () => {
      function refusedWith(refusal: FfiStartOutcome | null, hold: string | null) {
        mockEnv.hold = () => hold;
        mockEnv.detect = () => ({
          status: 'idle',
          progress: null,
          result: null,
          refusal,
          start: jest.fn(),
          cancel: jest.fn(),
        });
        return render(<DetectionPreviewScreen />);
      }

      vaultIt.each([
        [FfiStartOutcome.Busy, null, 'settings.previewRefusedBusy'],
        [FfiStartOutcome.Held, 'elevation-running', 'settings.previewSuspended'],
        [FfiStartOutcome.Held, null, 'settings.previewRefusedRecentFailure'],
        [FfiStartOutcome.NotReady, null, 'sections.rescanRefusedNotReady'],
        [FfiStartOutcome.NotOwed, null, 'settings.previewRefusedNothingCovers'],
        [FfiStartOutcome.Failed, null, 'settings.previewRefusedFailed'],
      ])('gives %s under hold %s its own line', async (outcome, hold, key) => {
        const { getByTestId } = await refusedWith(outcome, hold);

        expect(getByTestId('preview-refusal').props.children).toBe(key);
      });

      vaultIt('shows nothing when the start was not refused', async () => {
        const { queryByTestId } = await refusedWith(null, 'elevation-running');

        expect(queryByTestId('preview-refusal')).toBeNull();
      });
    });
  });

  /**
   * Scenario: a config change clears the processed set and the re-detect that
   * follows lands after the screen has mounted. The count of activities the
   * catalogue has not seen was read once, keyed on a handle that never changes,
   * so the notice kept saying the catalogue was current, or kept saying it was
   * behind after detection caught up.
   * Expected behaviour: the count is read again when the engine announces that
   * the sections or the activities moved.
   */

  describe('the stale catalogue notice', () => {
    const listeners = new Map<string, Set<() => void>>();
    let awaiting = 0;
    const engine = {
      sectionDetectionAwaiting: () => awaiting,
      getSectionConfig: () => null,
      subscribe: (event: string, callback: () => void) => {
        const forEvent = listeners.get(event) ?? new Set<() => void>();
        forEvent.add(callback);
        listeners.set(event, forEvent);
        return () => forEvent.delete(callback);
      },
    };

    async function fire(event: string) {
      await act(() => {
        listeners.get(event)?.forEach((listener) => listener());
      });
    }

    beforeEach(() => {
      resetEnv();
      mockEnv.stubShell = true;
      listeners.clear();
      awaiting = 0;
      mockEnv.engine = () => engine;
      mockEnv.unifiedConfig = {
        proximityThreshold: 200,
        minSectionLength: 150,
        maxSectionLength: 200000,
        minActivities: 2,
        divergenceThreshold: 0.15,
      };
      mockEnv.centres = { centres: [], labels: {} };
      mockEnv.currentSections = { sections: [], failed: false };
      mockEnv.rescan = () => ({ forceRescan: jest.fn() });
      mockEnv.detect = () => ({
        status: 'idle',
        progress: null,
        result: null,
        refusal: null,
        start: jest.fn(),
        cancel: jest.fn(),
      });
    });

    it.each(['activities', 'sections', 'detectionApplied'])(
      'shows the notice once %s announces activities the catalogue has not seen',
      async (event) => {
        const { queryByTestId } = await render(<DetectionPreviewScreen />);
        expect(queryByTestId('preview-stale-catalogue')).toBeNull();

        awaiting = 3;
        await fire(event);

        expect(queryByTestId('preview-stale-catalogue')).toBeTruthy();
      }
    );

    it('drops the notice once detection has caught up', async () => {
      awaiting = 3;
      const { queryByTestId } = await render(<DetectionPreviewScreen />);
      expect(queryByTestId('preview-stale-catalogue')).toBeTruthy();

      awaiting = 0;
      await fire('detectionApplied');

      expect(queryByTestId('preview-stale-catalogue')).toBeNull();
    });
  });

  /**
   * Scenario: Keep persists the config and starts a whole-library re-cut, then
   * leaves the screen.
   * Expected behaviour: the re-cut goes through the shared rescan hook, so the
   * poll that feeds every progress indicator starts with the run. Calling the
   * engine client directly leaves the recompute invisible.
   */

  describe('keeping a preview starts an observable re-cut', () => {
    const mockBack = router.back as jest.Mock;
    const mockSetSectionConfig = jest.fn();
    const mockClientForceRedetect = jest.fn(() => FfiStartOutcome.Started);
    const mockForceRescan = jest.fn(() => FfiStartOutcome.Started);

    async function pressKeepAndConfirm() {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
        buttons?.find((b) => b.style !== 'cancel')?.onPress?.();
      });
      const tree = await render(<DetectionPreviewScreen />);
      await fireEvent.press(tree.getByTestId('preview-keep-button'));
      alert.mockRestore();
      return tree;
    }

    beforeEach(() => {
      resetEnv();
      mockEnv.engine = () => ({
        sectionDetectionAwaiting: () => 0,
        subscribe: () => () => {},
        getSectionConfig: () => ({
          proximityThreshold: 50,
          minSectionLength: 500,
          maxSectionLength: 20000,
          minActivities: 3,
          divergenceThreshold: 0.2,
        }),
        setSectionConfig: mockSetSectionConfig,
        forceRedetectSections: mockClientForceRedetect,
      });
      mockEnv.unifiedConfig = {
        proximityThreshold: 50,
        minSectionLength: 500,
        maxSectionLength: 20000,
        minActivities: 3,
        divergenceThreshold: 0.2,
      };
      mockEnv.rescan = () => ({
        isScanning: false,
        progress: null,
        result: null,
        failed: false,
        rescan: jest.fn(),
        forceRescan: mockForceRescan,
        clearResult: jest.fn(),
      });
      mockEnv.centres = {
        centres: [{ binKey: 'b1', lat: 1, lng: 2, visitTotal: 10 }],
        labels: ['Home'],
      };
      mockEnv.currentSections = { sections: [], failed: false };
      mockEnv.detect = () => ({
        status: 'idle',
        progress: null,
        result: {
          sections: [],
          counts: { kept: 1, added: 0, removed: 0 },
          config: {
            proximityThreshold: 50,
            minSectionLength: 500,
            maxSectionLength: 20000,
            minActivities: 3,
            divergenceThreshold: 0.2,
          },
        },
        refusal: null,
        start: jest.fn(),
        cancel: jest.fn(),
        reset: jest.fn(),
      });
    });

    beforeEach(() => {
      jest.clearAllMocks();
      mockForceRescan.mockReturnValue(FfiStartOutcome.Started);
      mockClientForceRedetect.mockReturnValue(FfiStartOutcome.Started);
    });

    it('starts the re-cut through the rescan hook, not the raw client', async () => {
      await pressKeepAndConfirm();

      expect(mockSetSectionConfig).toHaveBeenCalledTimes(1);
      expect(mockForceRescan).toHaveBeenCalledTimes(1);
      expect(mockClientForceRedetect).not.toHaveBeenCalled();
    });

    it('leaves the screen once the re-cut is running', async () => {
      await pressKeepAndConfirm();

      expect(mockBack).toHaveBeenCalledTimes(1);
    });

    it('stays on the screen when the engine refuses the re-cut', async () => {
      mockForceRescan.mockReturnValue(FfiStartOutcome.Held);

      await pressKeepAndConfirm();

      expect(mockBack).not.toHaveBeenCalled();
    });

    /// Scenario: the cutover is owed, so the flip would reset whatever Keep wrote.
    /// Expected behaviour: Keep is disabled with a notice and writes nothing.
    describe('while the cutover is owed', () => {
      beforeEach(() => {
        mockEnv.cutover = () => true;
      });
      afterEach(() => {
        mockEnv.cutover = () => false;
      });

      vaultIt('disables Keep and says it can be kept once the upgrade finishes', async () => {
        const tree = await render(<DetectionPreviewScreen />);

        expect(tree.getByTestId('preview-keep-button').props.accessibilityState?.disabled).toBe(
          true
        );
        expect(tree.getByTestId('preview-migrating').props.children).toBe(
          'settings.previewKeepAfterUpgrade'
        );
        expect(tree.queryAllByText('settings.previewMigrating')).toHaveLength(0);
      });

      it('writes no config when Keep is pressed', async () => {
        await pressKeepAndConfirm();

        expect(mockSetSectionConfig).not.toHaveBeenCalled();
        expect(mockForceRescan).not.toHaveBeenCalled();
      });
    });

    vaultIt('shows no upgrade notice and an enabled Keep once the cutover has run', async () => {
      const tree = await render(<DetectionPreviewScreen />);

      expect(tree.queryByTestId('preview-migrating')).toBeNull();
      expect(
        tree.getByTestId('preview-keep-button').props.accessibilityState?.disabled
      ).toBeFalsy();
    });

    vaultIt('exposes discard and keep as named buttons beside their test ids', async () => {
      const tree = await render(<DetectionPreviewScreen />);

      expect(tree.getByRole('button', { name: 'settings.previewDiscard' })).toBe(
        tree.getByTestId('preview-discard-button')
      );
      expect(tree.getByRole('button', { name: 'settings.previewKeep' })).toBe(
        tree.getByTestId('preview-keep-button')
      );
    });

    it('starts nothing when the preview is discarded', async () => {
      const tree = await render(<DetectionPreviewScreen />);

      await fireEvent.press(tree.getByTestId('preview-discard-button'));

      expect(mockSetSectionConfig).not.toHaveBeenCalled();
      expect(mockForceRescan).not.toHaveBeenCalled();
      expect(mockBack).toHaveBeenCalledTimes(1);
    });
  });

  /**
   * Scenario: the preview screen puts the picker, the five sliders and the
   * decision row in a vertical ScrollView under the map, so tuning a slider
   * scrolls the map off screen, which is the one thing the screen is for.
   * Expected behaviour: the column does not scroll. The map and every control
   * share one fixed layout, and the diff strip and decision row arrive without
   * pushing either out of the tree. The slider card is the sole exception and
   * scrolls within itself, which is what B179 traded for a floor under each row.
   */

  describe('preview screen layout', () => {
    const mockResult: { value: unknown } = { value: null };

    const RESULT_WITH_COUNTS = {
      counts: { unchanged: 3, changed: 1, new: 2, gone: 1 },
      sections: [],
      pool: { activities: 214, empty: 0, unreadable: 0 },
      elapsedMs: 3210,
    };

    // The testID alone, because a failed match on the node prints the whole fiber.
    // Identity rather than a count, so a later regression that scrolls the whole
    // column fails here instead of passing on the card's own ScrollView.
    function onlyVerticalScrollView(tree: Awaited<ReturnType<typeof render>>) {
      const found = tree.UNSAFE_queryAllByType(ScrollView).filter((node) => !node.props.horizontal);
      return found.map((node) => String(node.props.testID));
    }

    beforeEach(() => {
      resetEnv();
      mockEnv.engine = () => ({
        sectionDetectionAwaiting: () => 0,
        subscribe: () => () => {},
        getSectionConfig: () => ({
          proximityThreshold: 200,
          minSectionLength: 150,
          maxSectionLength: 200000,
          minActivities: 2,
          divergenceThreshold: 0.15,
        }),
        setSectionConfig: jest.fn(),
        forceRedetectSections: jest.fn(() => true),
        pollSectionDetection: jest.fn(() => 'idle'),
      });
      mockEnv.unifiedConfig = {
        proximityThreshold: 200,
        minSectionLength: 150,
        maxSectionLength: 200000,
        minActivities: 2,
        divergenceThreshold: 0.15,
      };
      mockEnv.centres = {
        centres: [
          {
            binKey: 'b1',
            lat: 1,
            lng: 2,
            visitTotal: 10,
            sectionCount: 3,
            routeCount: 0,
            name: null,
            source: 'visits',
          },
          {
            binKey: 'b2',
            lat: 3,
            lng: 4,
            visitTotal: 6,
            sectionCount: 1,
            routeCount: 0,
            name: null,
            source: 'sections',
          },
        ],
        labels: [
          { label: 'Home', fallbackLetter: 'A' },
          { label: 'Coast', fallbackLetter: 'B' },
        ],
      };
      mockEnv.currentSections = { sections: [], failed: false };
      mockEnv.rescan = () => ({ forceRescan: jest.fn(() => true) });
      mockEnv.detect = () => ({
        status: 'idle',
        progress: null,
        result: mockResult.value,
        refusal: null,
        start: jest.fn(),
        cancel: jest.fn(),
        reset: jest.fn(),
      });
      // The picker, the sliders, the diff strip and the run cost are the things
      // that have to fit, so they render for real and only the map surface is
      // stubbed.
      mockEnv.components = {
        PreviewCentrePicker: PreviewCentrePicker,
        PreviewParamPanel: PreviewParamPanel,
        PreviewDiffStrip: PreviewDiffStrip,
        PreviewRunCost: PreviewRunCost,
        PreviewMapView: null,
        PreviewSectionPopover: null,
      };
    });

    afterEach(() => {
      mockResult.value = null;
    });

    vaultIt(
      'scrolls the slider card and nothing else, so the map cannot leave the screen',
      async () => {
        const tree = await render(<DetectionPreviewScreen />);
        await fireEvent.press(tree.getByTestId('preview-control-panel-handle'));

        expect(onlyVerticalScrollView(tree)).toEqual(['preview-param-panel']);
      }
    );

    vaultIt('keeps the area picker horizontal rather than making the column scroll', async () => {
      const tree = await render(<DetectionPreviewScreen />);

      expect(tree.getByTestId('preview-centre-picker').props.horizontal).toBe(true);
    });

    vaultIt('holds the map and all five sliders in the tree at once', async () => {
      const tree = await render(<DetectionPreviewScreen />);

      expect(tree.getByTestId('preview-map')).toBeTruthy();
      const panel = tree.getByTestId('preview-param-panel');
      expect(panel.findAllByType(Slider)).toHaveLength(5);
      // The card is itself the sole vertical ScrollView, pinned above, so
      // nothing under it scrolls on its own.
      expect(panel.findAllByType(ScrollView)).toHaveLength(0);
    });

    vaultIt(
      'lets the slider card absorb the leftover height rather than fixing its own',
      async () => {
        const tree = await render(<DetectionPreviewScreen />);

        const panel = tree
          .UNSAFE_getAllByType(ScrollView)
          .filter((node) => node.props.testID === 'preview-param-panel')[0];
        // The card around the scroll view takes the leftover height; the scroll view fills it.
        let card: ReactTestInstance | null = panel.parent;
        while (card && flatten(card.props.style)?.flex === undefined) card = card.parent;
        const flat = flatten(card?.props.style);
        expect(flat.flex).toBe(1);
        expect(flat.height).toBeUndefined();
        // Without flexGrow on the content the rows cannot expand past the viewport
        // box, and the row floor below does nothing.
        expect(flatten(panel.props.contentContainerStyle).flexGrow).toBe(1);
        for (const slider of panel.findAllByType(Slider)) {
          expect(flatten(slider.parent?.props.style).minHeight).toBe(layout.minTapTarget);
        }
      }
    );

    vaultIt('shows no Preview button once a result has arrived', async () => {
      mockResult.value = RESULT_WITH_COUNTS;
      const tree = await render(<DetectionPreviewScreen />);

      expect(tree.queryByTestId('preview-run-button')).toBeNull();
    });

    vaultIt(
      'seats the sliders, the diff and the decision inside the sheet over the map',
      async () => {
        mockResult.value = RESULT_WITH_COUNTS;
        const tree = await render(<DetectionPreviewScreen />);
        const sheet = tree.getByTestId('preview-control-panel');
        await fireEvent.press(tree.getByTestId('preview-control-panel-handle'));

        expect(within(sheet).getByTestId('preview-param-panel')).toBeTruthy();
        expect(within(sheet).getByTestId('preview-keep-button')).toBeTruthy();
        expect(within(sheet).getByTestId('preview-discard-button')).toBeTruthy();
        expect(
          within(tree.getByTestId('preview-map')).queryByTestId('preview-keep-button')
        ).toBeNull();
      }
    );

    it('shows the sliders on the first render while no result exists', async () => {
      const tree = await render(<DetectionPreviewScreen />);
      expect(tree.getByTestId('preview-param-panel')).toBeTruthy();
    });

    vaultIt('keeps Keep and Discard in view while the sheet is collapsed', async () => {
      mockResult.value = RESULT_WITH_COUNTS;
      const tree = await render(<DetectionPreviewScreen />);

      expect(tree.getByTestId('preview-keep-button')).toBeTruthy();
      expect(tree.queryByTestId('preview-param-panel')).toBeNull();
    });

    vaultIt(
      'adds the diff strip and the decision row without displacing the map or the sliders',
      async () => {
        mockResult.value = RESULT_WITH_COUNTS;
        const tree = await render(<DetectionPreviewScreen />);
        await fireEvent.press(tree.getByTestId('preview-control-panel-handle'));

        expect(tree.getByTestId('preview-keep-button')).toBeTruthy();
        expect(tree.getByTestId('preview-discard-button')).toBeTruthy();
        expect(tree.getByTestId('preview-map')).toBeTruthy();
        expect(tree.getByTestId('preview-param-panel')).toBeTruthy();
        expect(onlyVerticalScrollView(tree)).toEqual(['preview-param-panel']);
      }
    );
  });

  /**
   * Scenario: the detection preview is the only place the detector's sensitivity
   * can be changed.
   * Expected behaviour: the sliders seed from the persisted config, moving them
   * writes nothing, and only Keep commits the staged values to the engine.
   */

  describe('detection preview sensitivity controls', () => {
    const mockSetSectionConfig = jest.fn();
    const mockForceRedetect = jest.fn(() => FfiStartOutcome.Started);
    const mockGetSectionConfig = jest.fn(() => ({
      proximityThreshold: 50,
      minSectionLength: 500,
      maxSectionLength: 50000,
      minActivities: 3,
      divergenceThreshold: 0.2,
    }));

    const mockStart = jest.fn();
    const previewedConfig = {
      proximityThreshold: 50,
      minSectionLength: 500,
      maxSectionLength: 50000,
      minActivities: 3,
      divergenceThreshold: 0.2,
    };
    const previewResult = {
      counts: { current: 4, proposed: 6, kept: 3 },
      sections: [],
      config: previewedConfig,
    };
    let mockResult: typeof previewResult | null = previewResult;

    function sliders(tree: Awaited<ReturnType<typeof render>>) {
      return tree.UNSAFE_getAllByType(require('@react-native-community/slider').default);
    }

    function confirmNextAlert() {
      return jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
        buttons?.find((b) => b.style !== 'cancel')?.onPress?.();
      });
    }

    beforeEach(() => {
      resetEnv();
      mockEnv.engine = () => ({
        sectionDetectionAwaiting: () => 0,
        subscribe: () => () => {},
        getSectionConfig: mockGetSectionConfig,
        setSectionConfig: mockSetSectionConfig,
        forceRedetectSections: mockForceRedetect,
      });
      mockEnv.unifiedConfig = {
        proximityThreshold: 25,
        minSectionLength: 50,
        maxSectionLength: 2000,
        minActivities: 2,
        divergenceThreshold: 0.05,
      };
      mockEnv.detect = () => ({
        status: 'done',
        progress: null,
        result: mockResult,
        refusal: null,
        start: mockStart,
        cancel: jest.fn(),
      });
      mockEnv.centres = {
        centres: [{ binKey: 'home', lat: -37.8, lng: 144.9, count: 12 }],
        labels: { home: 'Home' },
      };
      mockEnv.components = { ...NO_CHILDREN, PreviewParamPanel: PreviewParamPanel };
    });

    beforeEach(() => {
      mockSetSectionConfig.mockClear();
      mockForceRedetect.mockClear();
      mockForceRedetect.mockReturnValue(FfiStartOutcome.Started);
      (router.back as jest.Mock).mockClear();
      mockStart.mockClear();
      mockResult = previewResult;
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('seeds every slider from the persisted config', async () => {
      const tree = await render(<DetectionPreviewScreen />);
      expect(sliders(tree).map((s) => s.props.value)).toEqual([50, 500, 50000, 3, 0.2]);
    });

    it('falls back to the validated defaults when the engine has no config', async () => {
      mockGetSectionConfig.mockReturnValueOnce(null as never);
      const tree = await render(<DetectionPreviewScreen />);
      expect(sliders(tree).map((s) => s.props.value)).toEqual([25, 50, 2000, 2, 0.05]);
    });

    it('writes nothing to the engine while a slider moves', async () => {
      const tree = await render(<DetectionPreviewScreen />);
      await fireEvent(sliders(tree)[0], 'valueChange', 150);
      await fireEvent(sliders(tree)[1], 'valueChange', 900);
      expect(mockSetSectionConfig).not.toHaveBeenCalled();
      expect(mockForceRedetect).not.toHaveBeenCalled();
    });

    it('commits the previewed values only when Keep is confirmed', async () => {
      confirmNextAlert();
      mockResult = {
        ...previewResult,
        config: { ...previewedConfig, proximityThreshold: 150, minActivities: 5 },
      };
      const tree = await render(<DetectionPreviewScreen />);
      await fireEvent(sliders(tree)[0], 'valueChange', 150);
      await fireEvent(sliders(tree)[3], 'valueChange', 5);
      await fireEvent.press(tree.getByTestId('preview-keep-button'));
      expect(mockSetSectionConfig).toHaveBeenCalledTimes(1);
      expect(mockSetSectionConfig).toHaveBeenCalledWith(
        expect.objectContaining({ proximityThreshold: 150, minActivities: 5 })
      );
      expect(mockForceRedetect).toHaveBeenCalledTimes(1);
    });

    it('disables Keep once a slider moves away from the previewed config', async () => {
      confirmNextAlert();
      const tree = await render(<DetectionPreviewScreen />);
      expect(
        tree.getByTestId('preview-keep-button').props.accessibilityState?.disabled
      ).toBeFalsy();
      await fireEvent(sliders(tree)[0], 'valueChange', 400);
      expect(tree.getByTestId('preview-keep-button').props.accessibilityState?.disabled).toBe(true);
      await fireEvent.press(tree.getByTestId('preview-keep-button'));
      expect(mockSetSectionConfig).not.toHaveBeenCalled();
    });

    it('enables Keep again when the slider returns to the previewed value', async () => {
      const tree = await render(<DetectionPreviewScreen />);
      await fireEvent(sliders(tree)[0], 'valueChange', 400);
      await fireEvent(sliders(tree)[0], 'valueChange', 50);
      expect(
        tree.getByTestId('preview-keep-button').props.accessibilityState?.disabled
      ).toBeFalsy();
    });

    it('leaves the config alone when Keep is cancelled', async () => {
      jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
        buttons?.find((b) => b.style === 'cancel')?.onPress?.();
      });
      const tree = await render(<DetectionPreviewScreen />);
      await fireEvent(sliders(tree)[0], 'valueChange', 150);
      await fireEvent(tree.getByTestId('preview-keep-button'), 'press');
      expect(mockSetSectionConfig).not.toHaveBeenCalled();
      expect(mockForceRedetect).not.toHaveBeenCalled();
    });

    it('closes the screen once the re-cut has actually started', async () => {
      confirmNextAlert();
      const tree = await render(<DetectionPreviewScreen />);
      await fireEvent(tree.getByTestId('preview-keep-button'), 'press');
      expect(mockForceRedetect).toHaveBeenCalledTimes(1);
      expect(router.back).toHaveBeenCalledTimes(1);
    });

    it('stays on the screen when the engine refuses the re-cut', async () => {
      // A refusal lands after the config is already persisted and the evidence
      // cache cleared, so closing here would report a change that never ran.
      mockForceRedetect.mockReturnValue(FfiStartOutcome.Held);
      confirmNextAlert();
      const tree = await render(<DetectionPreviewScreen />);
      await fireEvent(tree.getByTestId('preview-keep-button'), 'press');
      expect(router.back).not.toHaveBeenCalled();
    });

    vaultIt('states why the re-cut did not start', async () => {
      mockEnv.realI18n = true;
      await initialiseI18n('en-GB');
      mockForceRedetect.mockReturnValue(FfiStartOutcome.Held);
      const alert = confirmNextAlert();
      const tree = await render(<DetectionPreviewScreen />);
      await fireEvent(tree.getByTestId('preview-keep-button'), 'press');
      const [title, message] = alert.mock.calls[alert.mock.calls.length - 1];
      expect(title).toBe(i18n.t('settings.previewKeepRefusedTitle'));
      expect(message).toBe(
        i18n.t('common.sentencePair', {
          first: i18n.t('settings.previewKeepRefused'),
          second: i18n.t('sections.rescanRefusedHeld'),
        })
      );
      expect(message).toContain(i18n.t('settings.previewKeepRefused'));
      expect(message).toContain(i18n.t('sections.rescanRefusedHeld'));
    });

    vaultIt.each([
      [FfiStartOutcome.Busy, 'sections.rescanRefusedBusy'],
      [FfiStartOutcome.Held, 'sections.rescanRefusedHeld'],
      [FfiStartOutcome.NotReady, 'sections.rescanRefusedNotReady'],
      [FfiStartOutcome.NotConfigured, 'sections.rescanRefusedOff'],
    ])('gives each refusal its own reason (%s)', async (outcome, key) => {
      mockEnv.realI18n = true;
      await initialiseI18n('en-GB');
      mockForceRedetect.mockReturnValue(outcome);
      const alert = confirmNextAlert();
      const tree = await render(<DetectionPreviewScreen />);
      await fireEvent(tree.getByTestId('preview-keep-button'), 'press');
      const [, message] = alert.mock.calls[alert.mock.calls.length - 1];
      expect(message).toContain(i18n.t(key as never));
    });

    it('lets a refused accept be retried without leaving the screen', async () => {
      mockForceRedetect.mockReturnValue(FfiStartOutcome.Held);
      confirmNextAlert();
      const tree = await render(<DetectionPreviewScreen />);
      await fireEvent(tree.getByTestId('preview-keep-button'), 'press');
      mockForceRedetect.mockReturnValue(FfiStartOutcome.Started);
      await fireEvent(tree.getByTestId('preview-keep-button'), 'press');
      expect(mockForceRedetect).toHaveBeenCalledTimes(2);
      expect(router.back).toHaveBeenCalledTimes(1);
    });

    it('informs and starts no re-cut when the config write throws', async () => {
      mockSetSectionConfig.mockImplementationOnce(() => {
        throw new Error('Busy');
      });
      const alert = confirmNextAlert();
      const tree = await render(<DetectionPreviewScreen />);
      await fireEvent(tree.getByTestId('preview-keep-button'), 'press');
      expect(mockForceRedetect).not.toHaveBeenCalled();
      expect(router.back).not.toHaveBeenCalled();
      expect(alert.mock.calls.length).toBeGreaterThan(1);
    });

    it('does not offer to discard values that are already stored after a refused re-cut', async () => {
      mockForceRedetect.mockReturnValue(FfiStartOutcome.Held);
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      const tree = await render(<DetectionPreviewScreen />);
      await fireEvent(sliders(tree)[0], 'valueChange', 150);
      expect(mockBackHold.active).toBe(true);
      act(() => mockBackHold.onBack(jest.fn()));
      const buttons = alert.mock.calls[alert.mock.calls.length - 1][2] as {
        text: string;
        onPress?: () => void;
      }[];
      act(() => buttons.find((x) => x.text === 'common.save')!.onPress?.());
      expect(mockSetSectionConfig).toHaveBeenCalledTimes(1);
      expect(mockBackHold.active).toBe(false);
    });

    describe('leaving with changed values', () => {
      function leave() {
        const carryOut = jest.fn();
        act(() => mockBackHold.onBack(carryOut));
        return carryOut;
      }
      function alertButtons(alert: jest.SpyInstance) {
        const buttons = alert.mock.calls[alert.mock.calls.length - 1][2] as {
          text: string;
          style?: string;
          onPress?: () => void;
        }[];
        return (text: string) => buttons.find((b) => b.text === text)!;
      }

      beforeEach(() => {
        mockBackHold.active = false;
        mockForceRedetect.mockReturnValue(FfiStartOutcome.Started);
      });

      it('does not hold back while the values match the saved ones', async () => {
        await render(<DetectionPreviewScreen />);

        expect(mockBackHold.active).toBe(false);
      });

      it('holds back once a value differs, and releases it when the value returns', async () => {
        const tree = await render(<DetectionPreviewScreen />);

        await fireEvent(sliders(tree)[0], 'valueChange', 150);
        expect(mockBackHold.active).toBe(true);

        await fireEvent(sliders(tree)[0], 'valueChange', 50);
        expect(mockBackHold.active).toBe(false);
      });

      vaultIt('offers Save, Discard and Keep editing', async () => {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const tree = await render(<DetectionPreviewScreen />);
        await fireEvent(sliders(tree)[0], 'valueChange', 150);

        leave();

        const button = alertButtons(alert);
        expect(button('common.save')).toBeTruthy();
        expect(button('common.discard')).toBeTruthy();
        expect(button('common.keepEditing').style).toBe('cancel');
      });

      it('Save applies the changed values and then leaves', async () => {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const tree = await render(<DetectionPreviewScreen />);
        await fireEvent(sliders(tree)[0], 'valueChange', 150);
        const carryOut = leave();

        alertButtons(alert)('common.save').onPress?.();

        expect(mockSetSectionConfig).toHaveBeenCalledWith(
          expect.objectContaining({ proximityThreshold: 150, minSectionLength: 500 })
        );
        expect(mockForceRedetect).toHaveBeenCalledTimes(1);
        expect(carryOut).toHaveBeenCalledTimes(1);
      });

      it('Save stays when the engine refuses the re-cut', async () => {
        mockForceRedetect.mockReturnValue(FfiStartOutcome.Held);
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const tree = await render(<DetectionPreviewScreen />);
        await fireEvent(sliders(tree)[0], 'valueChange', 150);
        const carryOut = leave();

        alertButtons(alert)('common.save').onPress?.();

        expect(carryOut).not.toHaveBeenCalled();
      });

      it('Discard leaves and writes nothing', async () => {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const tree = await render(<DetectionPreviewScreen />);
        await fireEvent(sliders(tree)[0], 'valueChange', 150);
        const carryOut = leave();

        alertButtons(alert)('common.discard').onPress?.();

        expect(carryOut).toHaveBeenCalledTimes(1);
        expect(mockSetSectionConfig).not.toHaveBeenCalled();
      });

      it('Keep editing stays on the screen', async () => {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const tree = await render(<DetectionPreviewScreen />);
        await fireEvent(sliders(tree)[0], 'valueChange', 150);
        const carryOut = leave();

        alertButtons(alert)('common.keepEditing').onPress?.();

        expect(carryOut).not.toHaveBeenCalled();
        expect(mockSetSectionConfig).not.toHaveBeenCalled();
      });

      it('offers no Save while the library is migrating', async () => {
        mockEnv.cutover = () => true;
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const tree = await render(<DetectionPreviewScreen />);
        await fireEvent(sliders(tree)[0], 'valueChange', 150);

        leave();

        const buttons = alert.mock.calls[0][2] as { text: string }[];
        expect(buttons.map((b) => b.text)).not.toContain('common.save');
      });

      it('does not ask again after the Discard button has already decided', async () => {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const tree = await render(<DetectionPreviewScreen />);
        await fireEvent(sliders(tree)[0], 'valueChange', 150);
        await fireEvent.press(tree.getByTestId('preview-discard-button'));

        const carryOut = leave();

        expect(alert).not.toHaveBeenCalled();
        expect(carryOut).toHaveBeenCalledTimes(1);
      });

      it('does not ask again after Keep has applied the values', async () => {
        confirmNextAlert();
        const tree = await render(<DetectionPreviewScreen />);
        await fireEvent.press(tree.getByTestId('preview-keep-button'));
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        alert.mockClear();

        const carryOut = leave();

        expect(alert).not.toHaveBeenCalled();
        expect(carryOut).toHaveBeenCalledTimes(1);
      });
    });

    vaultIt('offers no Keep until a run has produced a result', async () => {
      mockResult = null;
      const tree = await render(<DetectionPreviewScreen />);
      expect(tree.queryByTestId('preview-keep-button')).toBeNull();
      expect(tree.getByTestId('preview-param-panel')).toBeTruthy();
    });

    describe('regenerating when a slider is released', () => {
      const mockRequest = jest.fn();
      let mockStatus = 'done';

      beforeEach(() => {
        mockRequest.mockClear();
        mockStatus = 'done';
        mockEnv.detect = () => ({
          status: mockStatus,
          progress: null,
          result: mockResult,
          refusal: null,
          start: mockStart,
          request: mockRequest,
          cancel: jest.fn(),
          reset: jest.fn(),
        });
      });

      it('asks for a run nowhere but on the release', async () => {
        const tree = await render(<DetectionPreviewScreen />);
        await fireEvent(sliders(tree)[0], 'valueChange', 120);
        await fireEvent(sliders(tree)[0], 'valueChange', 150);
        expect(mockRequest).not.toHaveBeenCalled();

        await fireEvent(sliders(tree)[0], 'slidingComplete', 150);
        expect(mockRequest).toHaveBeenCalledTimes(1);
        expect(mockRequest).toHaveBeenCalledWith(-37.8, 144.9, {
          ...previewedConfig,
          proximityThreshold: 150,
        });
        expect(mockStart).not.toHaveBeenCalled();
      });

      it('carries the values already moved on other sliders', async () => {
        const tree = await render(<DetectionPreviewScreen />);
        await fireEvent(sliders(tree)[0], 'valueChange', 150);
        await fireEvent(sliders(tree)[0], 'slidingComplete', 150);
        await fireEvent(sliders(tree)[3], 'valueChange', 6);
        await fireEvent(sliders(tree)[3], 'slidingComplete', 6);
        expect(mockRequest).toHaveBeenLastCalledWith(-37.8, 144.9, {
          ...previewedConfig,
          proximityThreshold: 150,
          minActivities: 6,
        });
      });

      it('asks for a run when a preset is chosen', async () => {
        const tree = await render(<DetectionPreviewScreen />);
        await fireEvent.press(tree.getByTestId('preview-control-panel-handle'));
        await fireEvent.press(tree.getByTestId('preset-strict'));
        expect(mockRequest).toHaveBeenCalledTimes(1);
      });

      it('leaves the sliders live during a run, so a release can supersede it', async () => {
        mockStatus = 'running';
        const tree = await render(<DetectionPreviewScreen />);
        for (const slider of sliders(tree)) expect(slider.props.disabled).toBeFalsy();
        await fireEvent(sliders(tree)[1], 'slidingComplete', 900);
        expect(mockRequest).toHaveBeenCalledWith(
          -37.8,
          144.9,
          expect.objectContaining({ minSectionLength: 900 })
        );
      });

      it('asks for nothing with no area to run against', async () => {
        mockEnv.centres = { centres: [], labels: {} };
        const tree = await render(<DetectionPreviewScreen />);
        await fireEvent(sliders(tree)[0], 'slidingComplete', 150);
        expect(mockRequest).not.toHaveBeenCalled();
      });
    });
  });

  /**
   * Scenario: a preview run reports a percentage the screen throws away, so the
   * athlete watches an indeterminate spinner over a bounded job.
   * Expected behaviour: the run renders a 0-100 bar tracking that percentage,
   * and falls back to the spinner alone when no percentage has arrived yet.
   */

  describe('preview run progress', () => {
    const mockProgress: { value: unknown } = { value: null };
    const mockStatus = { value: 'idle' };
    const mockLapsed = { value: false };

    function barWidth(tree: Awaited<ReturnType<typeof render>>) {
      const fill = tree.queryByTestId('preview-progress-fill');
      if (!fill) return null;
      const style = fill.props.style;
      const flat = Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style;
      return flat.width;
    }

    beforeEach(() => {
      resetEnv();
      mockEnv.engine = () => ({
        sectionDetectionAwaiting: () => 0,
        subscribe: () => () => {},
        getSectionConfig: () => ({
          proximityThreshold: 200,
          minSectionLength: 150,
          maxSectionLength: 200000,
          minActivities: 2,
          divergenceThreshold: 0.15,
        }),
        setSectionConfig: jest.fn(),
        forceRedetectSections: jest.fn(() => true),
        pollSectionDetection: jest.fn(() => 'idle'),
      });
      mockEnv.unifiedConfig = {
        proximityThreshold: 200,
        minSectionLength: 150,
        maxSectionLength: 200000,
        minActivities: 2,
        divergenceThreshold: 0.15,
      };
      mockEnv.centres = {
        centres: [{ binKey: 'b1', lat: 1, lng: 2, visitTotal: 10 }],
        labels: ['Home'],
      };
      mockEnv.currentSections = { sections: [], failed: false };
      mockEnv.detect = () => ({
        status: mockStatus.value,
        progress: mockProgress.value,
        result: null,
        refusal: null,
        lapsed: mockLapsed.value,
        start: jest.fn(),
        cancel: jest.fn(),
        reset: jest.fn(),
      });
    });

    afterEach(() => {
      mockProgress.value = null;
      mockStatus.value = 'idle';
      mockLapsed.value = false;
    });

    vaultIt('draws one progress mark for a run, not a button-shaped box and a bar', async () => {
      mockStatus.value = 'running';
      mockProgress.value = {
        phase: 'analyzing',
        displayName: 'Analysing',
        completed: 4,
        total: 10,
        percent: 40,
      };

      const tree = await render(<DetectionPreviewScreen />);
      expect(tree.getAllByRole('progressbar')).toHaveLength(1);
      expect(tree.queryByTestId('preview-run-box')).toBeNull();
      expect(tree.queryAllByText('settings.previewRun')).toHaveLength(0);
    });

    vaultIt('draws a bar at the reported percentage', async () => {
      mockStatus.value = 'running';
      mockProgress.value = {
        phase: 'analyzing',
        displayName: 'Analysing',
        completed: 4,
        total: 10,
        percent: 40,
      };

      expect(barWidth(await render(<DetectionPreviewScreen />))).toBe('40%');
    });

    vaultIt('exposes the run as a progress bar valued in per cent', async () => {
      mockStatus.value = 'running';
      mockProgress.value = {
        phase: 'analyzing',
        displayName: 'Analysing',
        completed: 4,
        total: 10,
        percent: 40,
      };

      const tree = await render(<DetectionPreviewScreen />);
      const bar = tree.getByTestId('preview-progress');
      expect(bar.props.accessibilityRole).toBe('progressbar');
      expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 40 });
    });

    vaultIt('clamps a percentage outside 0 to 100', async () => {
      mockStatus.value = 'running';
      mockProgress.value = {
        phase: 'analyzing',
        displayName: 'Analysing',
        completed: 0,
        total: 0,
        percent: 140,
      };

      expect(barWidth(await render(<DetectionPreviewScreen />))).toBe('100%');
    });

    vaultIt('starts the bar at zero before any percentage arrives', async () => {
      mockStatus.value = 'running';
      mockProgress.value = null;

      expect(barWidth(await render(<DetectionPreviewScreen />))).toBe('0%');
    });

    vaultIt('says nothing about a slow run until the run has lapsed', async () => {
      mockStatus.value = 'running';

      expect(
        await (await render(<DetectionPreviewScreen />)).queryByTestId('preview-slow')
      ).toBeNull();
    });

    vaultIt('tells the athlete a lapsed run is still going', async () => {
      mockStatus.value = 'running';
      mockLapsed.value = true;

      expect(
        await (await render(<DetectionPreviewScreen />)).getByTestId('preview-slow')
      ).toBeTruthy();
    });

    vaultIt('draws no bar when no run is in flight', async () => {
      mockStatus.value = 'idle';

      expect(barWidth(await render(<DetectionPreviewScreen />))).toBeNull();
    });
  });

  /**
   * Scenario: a config change clears the processed set so the whole library is
   * re-detected, and that re-detect is asynchronous. Between the write and its
   * completion the sliders read as untouched, because they show the new config,
   * and the proposal is cut with it. The live side is still the previous
   * config's cut, so every section that moved is reported once as gone and once
   * as new.
   *
   * Expected behaviour: the screen says the live catalogue has not caught up,
   * with the count, so the athlete can tell that apart from a detector
   * regression. It was 89 gone of 118 on the device with no detector fault at
   * all, and nothing on screen said why.
   */

  describe('the preview against a catalogue that has not caught up', () => {
    const mockAwaiting = jest.fn<number | null, []>(() => 0);

    beforeEach(() => {
      resetEnv();
      mockEnv.realI18n = true;
      mockEnv.stubShell = true;
      mockEnv.hold = () => null;
      mockEnv.engine = () => ({
        getSectionConfig: () => null,
        sectionDetectionAwaiting: () => mockAwaiting(),
        subscribe: () => () => {},
      });
      mockEnv.unifiedConfig = {
        proximityThreshold: 200,
        minSectionLength: 150,
        maxSectionLength: 200000,
        minActivities: 2,
        divergenceThreshold: 0.15,
      };
      mockEnv.detect = () => ({
        status: 'idle',
        progress: null,
        result: null,
        refusal: null,
        start: jest.fn(),
        cancel: jest.fn(),
      });
      mockEnv.centres = { centres: [], labels: {} };
      mockEnv.currentSections = { sections: [], failed: false };
      mockEnv.rescan = () => ({ forceRescan: jest.fn() });
    });

    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    beforeEach(async () => {
      await changeLanguage('en-AU');
      mockAwaiting.mockReturnValue(0);
    });

    vaultIt(
      'says the catalogue is behind when the config change cleared the whole set',
      async () => {
        mockAwaiting.mockReturnValue(118);
        const { getByTestId } = await render(<DetectionPreviewScreen />);

        expect(getByTestId('preview-stale-catalogue')).toBeTruthy();
      }
    );

    /// The count is in the sentence rather than a fixed warning, because it is
    /// what separates "three new rides" from "the whole library". Asserted
    /// against the rendered sentence, so a regression to a countless string
    /// fails here rather than passing on a key that still resolves.
    it('names how many activities the live catalogue has never seen', async () => {
      mockAwaiting.mockReturnValue(118);
      const { getByTestId } = await render(<DetectionPreviewScreen />);

      expect(getByTestId('preview-stale-catalogue')).toHaveTextContent(
        /118 activities are not analysed yet/
      );
    });

    vaultIt('says nothing when the catalogue has seen every activity', async () => {
      const { queryByTestId } = await render(<DetectionPreviewScreen />);

      expect(queryByTestId('preview-stale-catalogue')).toBeNull();
    });

    /// An engine that cannot answer must not read as "everything is fine", but
    /// it must not invent a staleness either. Silence is the honest answer, and
    /// it is what the count returning null means.
    it('says nothing when the engine cannot answer', async () => {
      mockAwaiting.mockReturnValue(null);
      const { queryByTestId } = await render(<DetectionPreviewScreen />);

      expect(queryByTestId('preview-stale-catalogue')).toBeNull();
    });
  });

  /**
   * Scenario: the retired rows and the re-cut card open the preview with the retired layer on.
   *
   * Expected behaviour: the screen opens on the riding area holding the most retired lines, hands the
   * map the layer drawn, and a tap on a retired line names the sections paired with it. Opened with
   * no layer, the layer is offered and off, and an engine that cannot answer draws no layer.
   */

  describe('the retired layer on the detection preview', () => {
    const { encodeTrack } = require('../__shared__/trackBytes');
    const { FfiRetiredPairLink } = require('../__shared__/veloqrsStub');
    const { RetiredPairCard } = jest.requireActual(
      '@/features/routes/components/preview/RetiredPairCard'
    );
    const { RetiredRowList } = jest.requireActual(
      '@/features/routes/components/preview/RetiredRowList'
    );

    const line = (lat: number, lng: number) =>
      encodeTrack([
        { latitude: lat, longitude: lng },
        { latitude: lat + 0.005, longitude: lng + 0.005 },
      ]);

    // floor(47.5 / 0.045) = 1055 and floor(8.7 / 0.045) = 193; floor(46.95 / 0.045) = 1043 and
    // floor(7.44 / 0.045) = 165.
    const FIRST: PreviewCentre = {
      binKey: '1055:193',
      lat: 47.5,
      lng: 8.7,
      visitTotal: 40,
      sectionCount: 2,
      routeCount: 0,
      name: null,
      source: 'sections',
    };
    const BUSIEST: PreviewCentre = {
      binKey: '1043:165',
      lat: 46.95,
      lng: 7.44,
      visitTotal: 30,
      sectionCount: 2,
      routeCount: 0,
      name: null,
      source: 'sections',
    };

    const RETIRED_MAP = {
      retired: [
        {
          section: { sectionId: 'old-1', kind: 'dissolved', name: 'Old Lake Loop' },
          encodedPolyline: line(46.95, 7.44),
        },
        {
          section: { sectionId: 'old-2', kind: 'dissolved', name: 'Old Hill' },
          encodedPolyline: line(46.96, 7.45),
        },
        {
          section: { sectionId: 'old-far', kind: 'dissolved', name: 'Old Far' },
          encodedPolyline: line(47.5, 8.7),
        },
      ],
      current: [
        {
          id: 'new-1',
          name: 'Lake Loop',
          isUserDefined: false,
          pinned: false,
          hidden: false,
          encodedPolyline: line(46.95, 7.44),
        },
      ],
      pairs: [
        { retiredId: 'old-1', currentId: 'new-1', link: FfiRetiredPairLink.Ground, overlap: 0.8 },
      ],
    };

    interface CapturedMapProps {
      centre?: PreviewCentre;
      retiredLayer: null | {
        show: boolean;
        lines: { retired: GeoJSON.FeatureCollection; selection: GeoJSON.FeatureCollection };
        onSelect: (id: string) => void;
      };
    }
    let mapProps = {} as CapturedMapProps;
    function layerOf() {
      if (!mapProps.retiredLayer) throw new Error('the map was given no retired layer');
      return mapProps.retiredLayer;
    }
    function CapturingMap(props: Record<string, unknown>) {
      mapProps = props as unknown as CapturedMapProps;
      return null;
    }

    beforeEach(() => {
      resetEnv();
      mapProps = {} as CapturedMapProps;
      mockEnv.engine = () => ({
        sectionDetectionAwaiting: () => 0,
        subscribe: () => () => {},
        getSectionConfig: () => ({
          proximityThreshold: 50,
          minSectionLength: 500,
          maxSectionLength: 10000,
          minActivities: 3,
          divergenceThreshold: 0.2,
        }),
      });
      mockEnv.centres = { centres: [FIRST, BUSIEST], labels: [null, null] };
      mockEnv.currentSections = { sections: [], failed: false };
      mockEnv.detect = () => ({
        status: 'idle',
        progress: null,
        result: null,
        refusal: null,
        start: jest.fn(),
        cancel: jest.fn(),
        reset: jest.fn(),
      });
      mockEnv.components = {
        ...NO_CHILDREN,
        PreviewMapView: CapturingMap,
        RetiredPairCard,
        RetiredRowList,
      };
      mockEnv.retiredMap = () => RETIRED_MAP;
    });

    it('opens on the area holding the most retired lines with the layer on', async () => {
      mockEnv.params = { layer: 'retired' };
      await render(<DetectionPreviewScreen />);

      expect(mapProps.centre).toBe(BUSIEST);
      expect(layerOf().show).toBe(true);
      expect(
        layerOf().lines.retired.features.map((f: GeoJSON.Feature) => f.properties?.id)
      ).toEqual(['old-1', 'old-2']);
    });

    it('offers the layer off when opened without it', async () => {
      await render(<DetectionPreviewScreen />);

      expect(mapProps.centre).toBe(FIRST);
      expect(layerOf().show).toBe(false);
    });

    it('draws no layer when the library has no retired section or the engine cannot answer', async () => {
      mockEnv.retiredMap = () => ({ retired: [], current: [], pairs: [] });
      await render(<DetectionPreviewScreen />);
      expect(mapProps.retiredLayer).toBeNull();

      mockEnv.retiredMap = () => undefined;
      await render(<DetectionPreviewScreen />);
      expect(mapProps.retiredLayer).toBeNull();
    });

    it('names the section paired with a tapped retired line and follows the pair', async () => {
      mockEnv.params = { layer: 'retired' };
      const tree = await render(<DetectionPreviewScreen />);

      await act(async () => layerOf().onSelect('old-1'));

      expect(tree.getByTestId('retired-pair-card')).toBeTruthy();
      expect(tree.getByTestId('retired-pair-new-1')).toBeTruthy();
      expect(
        layerOf().lines.selection.features.map((f: GeoJSON.Feature) => f.properties?.id)
      ).toEqual(['old-1', 'new-1']);

      await fireEvent.press(tree.getByTestId('retired-pair-new-1'));

      expect(tree.getByTestId('retired-pair-old-1')).toBeTruthy();
    });

    vaultIt(
      'gives the map the screen and seats the comparison card below it, not over it',
      async () => {
        mockEnv.params = { layer: 'retired' };
        const tree = await render(<DetectionPreviewScreen />);
        await act(async () => layerOf().onSelect('old-1'));

        const map = tree.getByTestId('preview-map');
        const style = StyleSheet.flatten(map.props.style);
        expect(style.height).toBeUndefined();
        expect(style.flex).toBe(1);
        expect(within(map).queryByTestId('retired-pair-card')).toBeNull();
        expect(tree.getByTestId('retired-pair-card')).toBeTruthy();
      }
    );

    vaultIt(
      'fills the screen with the settings preview map, behind the sheet, when opened without the layer',
      async () => {
        const tree = await render(<DetectionPreviewScreen />);

        const style = StyleSheet.flatten(tree.getByTestId('preview-map').props.style);
        expect(style).toMatchObject({ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 });
        expect(tree.getByTestId('preview-control-panel')).toBeTruthy();
      }
    );

    it('says so when a tapped retired line shares its ground with nothing', async () => {
      mockEnv.params = { layer: 'retired' };
      const tree = await render(<DetectionPreviewScreen />);

      await act(async () => layerOf().onSelect('old-2'));

      expect(tree.getByTestId('retired-pair-none')).toBeTruthy();
    });

    vaultIt(
      'opened from the re-cut card shows the retired layer only, with what retired means',
      async () => {
        mockEnv.params = { layer: 'retired' };
        const tree = await render(<DetectionPreviewScreen />);

        expect((mapProps as { retiredOnly?: boolean }).retiredOnly).toBe(true);
        expect(tree.getByTestId('preview-retired-explainer').props.children).toBe(
          'sectionHistory.retiredIntro'
        );
        expect(tree.queryByTestId('preview-run-button')).toBeNull();
        expect(tree.queryByTestId('preview-keep-button')).toBeNull();
        expect(tree.queryByTestId('preview-param-panel')).toBeNull();
      }
    );

    vaultIt('keeps the settings preview whole when opened without the layer', async () => {
      const tree = await render(<DetectionPreviewScreen />);

      expect((mapProps as { retiredOnly?: boolean }).retiredOnly).toBeFalsy();
      expect(tree.queryByTestId('preview-retired-explainer')).toBeNull();
    });

    it('opens on the named retired section: its area, selected, with its pair', async () => {
      mockEnv.params = { layer: 'retired', retired: 'old-far' };
      const tree = await render(<DetectionPreviewScreen />);

      expect(mapProps.centre).toBe(FIRST);
      expect((mapProps.retiredLayer as { frameId?: string }).frameId).toBe('old-far');
      expect(
        layerOf().lines.selection.features.map((f: GeoJSON.Feature) => f.properties?.id)
      ).toEqual(['old-far']);
      expect(tree.getByTestId('retired-pair-card')).toBeTruthy();
    });

    it('re-points at the section the list returns with, without a second screen', async () => {
      mockEnv.params = { layer: 'retired', retired: 'old-far' };
      const tree = await render(<DetectionPreviewScreen />);

      mockEnv.params = { layer: 'retired', retired: 'old-1' };
      await tree.rerender(<DetectionPreviewScreen />);

      expect(
        layerOf().lines.selection.features.map((f: GeoJSON.Feature) => f.properties?.id)
      ).toEqual(['old-1', 'new-1']);
      expect(router.push).not.toHaveBeenCalled();
    });

    it('lists every retired section in the sheet and a row selects it with its pair', async () => {
      mockEnv.params = { layer: 'retired' };
      const tree = await render(<DetectionPreviewScreen />);

      expect(tree.getByTestId('retired-row-old-1')).toBeTruthy();
      expect(tree.getByTestId('retired-row-old-2')).toBeTruthy();
      expect(tree.getByTestId('retired-row-old-far')).toBeTruthy();
      expect(tree.queryByTestId('retired-pair-card')).toBeNull();

      await fireEvent.press(tree.getByTestId('retired-row-old-1'));

      expect(
        layerOf().lines.selection.features.map((f: GeoJSON.Feature) => f.properties?.id)
      ).toEqual(['old-1', 'new-1']);
      expect(tree.getByTestId('retired-pair-card')).toBeTruthy();
      expect(router.push).not.toHaveBeenCalled();
    });

    it('lists a retired section that has no line to draw, and selects it', async () => {
      mockEnv.retiredMap = () => ({
        ...RETIRED_MAP,
        retired: [
          ...RETIRED_MAP.retired,
          { section: { sectionId: 'old-bare', kind: 'dissolved', name: 'Old Bare' } },
        ],
      });
      mockEnv.params = { layer: 'retired' };
      const tree = await render(<DetectionPreviewScreen />);

      await fireEvent.press(tree.getByTestId('retired-row-old-bare'));

      expect(tree.getByTestId('retired-pair-card')).toBeTruthy();
    });

    it('offers Restore only on a row the engine can restore', async () => {
      mockEnv.retiredMap = () => ({
        ...RETIRED_MAP,
        retired: RETIRED_MAP.retired.map((r) =>
          r.section.sectionId === 'old-1'
            ? { ...r, section: { ...r.section, restorableVersion: 3 } }
            : r
        ),
      });
      mockEnv.params = { layer: 'retired' };
      const tree = await render(<DetectionPreviewScreen />);

      expect(tree.getByTestId('retired-row-restore-old-1')).toBeTruthy();
      expect(tree.queryByTestId('retired-row-restore-old-2')).toBeNull();
    });
  });
});

describe('previewPolylineBytes', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/app/useBackIntercept', 1);
    useVariant('react-native-safe-area-context', 1);
    useVariant('@/shared/app/TopSafeAreaContext', 1);
    useVariant('react-i18next', 1);
    useVariant('react-native-iap', 1);
    useVariant('expo-router', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/features/routes/hooks/useDetectionHold', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/features/routes/hooks/usePreviewCentres', 1);
    useVariant('@/features/routes/hooks/usePreviewDetect', 1);
    useVariant('@/features/routes/hooks/usePreviewCurrentSections', 1);
    useVariant('@/features/routes/hooks/useSectionRescan', 1);
    useVariant('@/features/routes/components', 1);
  });

  /**
   * Scenario: a previewed section's polyline used to cross as base64 inside a
   * JSON payload, because JSON has no bytes, and this side ran its own `atob`
   * and byte loop to get them back. The payload is a record now, so the
   * bytes cross as bytes.
   *
   * Expected behaviour: the delegate hands the map the record's own buffer
   * untouched, and narrows the two things a record cannot express: the four-word
   * status the engine writes as an open string, and the optionals the screen
   * reads as `null`.
   */

  describe('a previewed section crosses with its polyline as bytes', () => {
    vaultIt('hands the map the engine’s own buffer', () => {
      const section = toPreviewSection(row());

      expect(Array.from(new Uint8Array(section.polyline))).toEqual(BYTES);
    });

    vaultIt('carries an empty buffer for a section with no polyline', () => {
      const section = toPreviewSection(row({ polyline: new ArrayBuffer(0) }));

      expect(section.polyline.byteLength).toBe(0);
    });

    vaultIt('reads the absent fields as null, which is what the screen checks', () => {
      const section = toPreviewSection(row());

      expect(section.liveId).toBeNull();
      expect(section.name).toBeNull();
      expect(section.elevationGainM).toBeNull();
      expect(section.avgGradePercent).toBeNull();
    });

    it('keeps the four statuses and refuses a fifth', () => {
      for (const status of ['unchanged', 'changed', 'new', 'gone']) {
        expect(toPreviewSection(row({ status })).status).toBe(status);
      }
      // An engine that grew a fifth word must not put an unknown string into a
      // union the screen switches on.
      expect(toPreviewSection(row({ status: 'superseded' })).status).toBe('unchanged');
    });
  });
});
