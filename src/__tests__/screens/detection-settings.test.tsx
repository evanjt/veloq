import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react-native';
import DetectionSettingsScreen from '@/app/detection-settings';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('@/features/routes/hooks/useSectionRescan', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/hooks/useSectionRescan', [
    () => ({
      useSectionRescan: () => ({
        rescan: jest.fn(),
        forceRescan: jest.fn(),
        cancelScan: mockCancelSectionDetection,
        refusal: null,
        isScanning: mockScanning,
        progress: null,
        result: null,
        failed: false,
        clearResult: jest.fn(),
      }),
    }),
    () => ({
      useSectionRescan: () => {
        const { useState } = require('react');
        const [result, setResult] = useState(mockRescan.result);
        return {
          forceRescan: jest.fn(),
          isScanning: mockRescan.isScanning,
          stillRunning: mockRescan.stillRunning,
          result,
          failed: mockRescan.failed,
          refusal: null,
          clearResult: () => setResult(null),
        };
      },
    }),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        getSectionConfig: () => ({
          proximityThreshold: 50,
          minSectionLength: 500,
          minActivities: 3,
          divergenceThreshold: 0.2,
        }),
        setSectionConfig: jest.fn(),
        subscribe: () => () => {},
      }),
      UNIFIED_CONFIG: {
        proximityThreshold: 50,
        minSectionLength: 500,
        minActivities: 3,
        divergenceThreshold: 0.2,
      },
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        getSectionConfig: mockGetSectionConfig,
        setSectionConfig: mockSetSectionConfig,
        subscribe: () => () => {},
      }),
      UNIFIED_CONFIG: {
        proximityThreshold: 50,
        minSectionLength: 500,
        minActivities: 3,
        divergenceThreshold: 0.2,
      },
    }),
  ])
);

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants('react-i18next', [
    () => require('../__shared__/i18nMock').keysOnly(),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, arg?: unknown) =>
          arg !== null && typeof arg === 'object' ? `${key}:${JSON.stringify(arg)}` : key,
      }),
    }),
  ])
);

jest.mock('@/features/settings/components', () =>
  require('../__shared__/moduleVariants').variants('@/features/settings/components', [
    () => ({
      ...jest.requireActual('@/features/settings/components'),
      BackgroundJobsActivityBar: () => null,
    }),
    () => ({
      ...jest.requireActual('@/features/settings/components'),
      BackgroundJobsActivityBar: mockActivityBar,
    }),
  ])
);

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

jest.mock('@/features/settings/hooks/useBackgroundJobs', () =>
  require('../__shared__/moduleVariants').variants('@/features/settings/hooks/useBackgroundJobs', [
    () => jest.requireActual('@/features/settings/hooks/useBackgroundJobs'),
    () => ({
      useJobsList: () => ({ rows: [], history: [] }),
    }),
  ])
);

const mockCancelSectionDetection = jest.fn(() => true);

let mockScanning = false;

const mockSetSectionConfig = jest.fn();

const mockGetSectionConfig = jest.fn(() => ({
  proximityThreshold: 50,
  minSectionLength: 500,
  minActivities: 3,
  divergenceThreshold: 0.2,
}));

const mockRescan: {
  isScanning: boolean;
  stillRunning: boolean;
  failed: boolean;
  result: { before: number; after: number } | null;
} = { isScanning: false, stillRunning: false, failed: false, result: null };

function mockActivityBar() {
  const { BackgroundJobsActivityBar } = jest.requireActual(
    '@/features/settings/components/BackgroundJobsActivityBar'
  );
  return React.createElement(BackgroundJobsActivityBar);
}

afterAll(settleVariants);

describe('detectionRescanCancel', () => {
  beforeAll(() => {
    useVariant('@/features/routes/hooks/useSectionRescan', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('react-i18next', 0);
    useVariant('@/features/settings/components', 0);
    useVariant('@/features/settings/hooks/useBackgroundJobs', 0);
  });

  /**
   * Scenario: a rescan started from this screen ran to its end whatever the
   * athlete did. The button went disabled with a spinner and there was nothing
   * to press, because `DetectionManager` exposed no cancel at all.
   *
   * Expected behaviour: the button becomes a Cancel while a scan is running, and
   * pressing it asks the run to stop. It stays pressable, since a disabled
   * control is the shape that left the athlete with no way out.
   */

  beforeEach(() => {
    mockCancelSectionDetection.mockClear();
    mockScanning = false;
  });

  it('asks the run to stop when the button is pressed mid-scan', async () => {
    mockScanning = true;
    await render(<DetectionSettingsScreen />);

    await fireEvent.press(screen.getByTestId('detection-rescan-button'));

    expect(mockCancelSectionDetection).toHaveBeenCalledTimes(1);
  });
});

describe('detectionSettings', () => {
  beforeAll(() => {
    useVariant('@/features/routes/hooks/useSectionRescan', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('react-i18next', 1);
    useVariant('@/features/settings/components', 1);
    useVariant('@/features/settings/hooks/useBackgroundJobs', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  // The binding registers a TurboModule at import time. A hook on this screen's
  // import path compares against one of its generated enums, so the stub is the
  // module here.

  /**
   * Scenario: sensitivity is edited in the preview, which shows the consequence
   * of a change before it is applied.
   * Expected behaviour: this screen carries Route Matching, the illustration,
   * Reanalyse sections and the link into the preview, and no sensitivity control
   * of its own.
   */

  // The key alone, or the key with its interpolation values when they are an
  // object, so a count reaches the rendered text and a string default does not.

  // Holds the result in state, as the hook does, so a screen that clears it is
  // seen to clear it.

  // Hoisted past the mock factory as a declaration, so the factory can reach it.

  // The barrel no longer exports `DetectionIllustration`, so a screen that went
  // back to rendering it would render `undefined` and every test here would fail.

  describe('detection settings screen', () => {
    beforeEach(() => {
      mockSetSectionConfig.mockClear();
      mockGetSectionConfig.mockClear();
    });

    it('never writes the detector config from this screen', async () => {
      await render(<DetectionSettingsScreen />);
      expect(mockSetSectionConfig).not.toHaveBeenCalled();
    });
  });

  /**
   * Scenario: the follow stops at its budget while Rust is still detecting, which
   * the screen used to paint in danger as a rescan that could not finish.
   *
   * Expected behaviour: the athlete is told the run is still going and can leave,
   * and nothing calls it a failure unless the engine did.
   */

  describe('a rescan the screen stops watching', () => {
    afterEach(() => {
      mockRescan.isScanning = false;
      mockRescan.stillRunning = false;
      mockRescan.failed = false;
    });

    it('tells the athlete the run is still going and the screen can be left', async () => {
      mockRescan.stillRunning = true;

      const tree = await render(<DetectionSettingsScreen />);
      expect(tree.getByTestId('detection-rescan-still-running')).toBeTruthy();
      expect(tree.queryByText('settings.rescanFailed')).toBeNull();
    });

    it('keeps the failure wording for a failure the engine reported', async () => {
      mockRescan.failed = true;

      const tree = await render(<DetectionSettingsScreen />);
      expect(tree.getByText('settings.rescanFailed')).toBeTruthy();
      expect(tree.queryByTestId('detection-rescan-still-running')).toBeNull();
    });
  });
});
