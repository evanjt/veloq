import { Alert } from 'react-native';
import { fireEvent, render, act } from '@testing-library/react-native';
import NamedCorridorsScreen from '@/app/named-corridors';
import { useNamedCorridors } from '@/features/routes/hooks/useNamedCorridors';
import { FfiInitOutcome } from 'veloqrs';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () => require('../__shared__/veloqrsStub').withOverrides(),
    () =>
      require('../__shared__/veloqrsStub').withOverrides({
        sections: {
          getNamedCorridors: () => (mockEngine.open ? mockEngine.corridors : []),
          removeNamedCorridor: () => false,
        },
      }),
    () =>
      require('../__shared__/veloqrsStub').withOverrides({
        sections: {
          getRetiredMapData: () => ({
            retired: mockRetired.map((section) => ({ section })),
            current: [],
            pairs: [],
          }),
        },
      }),
  ])
);

jest.mock('@/features/routes/hooks/useNamedCorridors', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/hooks/useNamedCorridors', [
    () => ({
      useNamedCorridors: jest.fn(),
    }),
    () => jest.requireActual('@/features/routes/hooks/useNamedCorridors'),
    () => ({
      useNamedCorridors: () => ({
        state: 'ready',
        remove: () => true,
        corridors: [
          {
            intentId: 'intent-1',
            name: 'The river climb',
            footprint: [
              { latitude: 46.5, longitude: 7.1 },
              { latitude: 46.6, longitude: 7.2 },
            ],
            sportType: 'Ride',
            createdAt: '2026-08-01 09:00:00',
            sectionId: 'sec-1',
            coverage: 0.82,
            primary: true,
            dormant: false,
          },
        ],
      }),
    }),
  ])
);

jest.mock('@/features/routes/hooks/useSectionDisplayNames', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useSectionDisplayNames',
    [
      () => ({
        useSectionDisplayNames: () => ({ 'sec-1': 'Section 4' }),
      }),
      () => ({
        useSectionDisplayNames: () => ({}),
      }),
    ]
  )
);

jest.mock('expo-router', () =>
  require('../__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      router: { push: (...args: unknown[]) => mockPush(...args), back: jest.fn() },
    }),
    () => jest.requireActual('expo-router'),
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

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

jest.mock('@expo/vector-icons', () =>
  require('../__shared__/moduleVariants').variants(
    '@expo/vector-icons',
    [
      () => {
        const { createElement } = require('react');
        return {
          MaterialCommunityIcons: (props: Record<string, unknown>) => createElement('Icon', props),
        };
      },
      () => ({ MaterialCommunityIcons: () => null }),
      () => {
        const { createElement } = require('react');
        return {
          MaterialCommunityIcons: (props: Record<string, unknown>) => createElement('Icon', props),
        };
      },
    ],
    1
  )
);

jest.mock('@/features/routes/lib/sectionDisplayNames', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/lib/sectionDisplayNames',
    [
      () => jest.requireActual('@/features/routes/lib/sectionDisplayNames'),
      () => ({
        getAllSectionDisplayNames: () => ({}),
      }),
      () => ({
        getAllSectionDisplayNames: () => ({ 'sec-2': 'Church Hill' }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/engine', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/native/engine',
    [
      () => jest.requireActual('@/shared/native/engine'),
      () => {
        const handle = {
          get ready() {
            return mockEngine.open;
          },
          subscribe: () => () => {},
        };
        return {
          getEngine: () => handle,
          isEngineReady: () => mockEngine.open,
        };
      },
      () => ({
        getEngine: () => ({ subscribe: () => () => undefined }),
        isEngineReady: () => true,
      }),
      () => ({
        getEngine: () => ({
          subscribe: () => () => undefined,
        }),
        isEngineReady: () => true,
      }),
    ],
    1
  )
);

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app',
    [
      () => jest.requireActual('@/shared/app'),
      () => ({
        ...jest.requireActual('@/shared/app'),
        useTheme: () => ({ isDark: mockIsDark }),
        useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
        useScreenSafeAreaEdges: () => [],
      }),
      () => ({
        ...jest.requireActual('@/shared/app'),
        useTheme: () => ({ isDark: true, colors: { text: '#fff', textSecondary: '#aaa' } }),
        useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
        useScreenSafeAreaEdges: () => [],
      }),
    ],
    1
  )
);

const mockPush = jest.fn();

const remove = jest.fn(() => true);

function withCorridors(corridors: unknown[]) {
  (useNamedCorridors as jest.Mock).mockReturnValue({ corridors, state: 'ready', remove });
}

const RESOLVED = {
  intentId: 'intent-1',
  name: 'The river climb',
  footprint: [
    { latitude: 46.5, longitude: 7.1 },
    { latitude: 46.6, longitude: 7.2 },
  ],
  sportType: 'Ride',
  createdAt: '2026-08-01 09:00:00',
  sectionId: 'sec-1',
  coverage: 0.82,
  primary: true,
  dormant: false,
};

const DORMANT = {
  ...RESOLVED,
  intentId: 'intent-2',
  name: 'Back lane',
  sectionId: undefined,
  coverage: 0,
  primary: false,
  dormant: true,
};

const mockEngine = {
  open: false,
  corridors: [] as unknown[],
};

const CORRIDOR = {
  intentId: 'intent-1',
  name: 'Quarry lane',
  encodedFootprint: new Uint8Array(),
  sportType: 'Ride',
  createdAt: '2026-08-01 09:00:00',
  sectionId: null,
  coverage: 0,
  primary: true,
};

function failEngine(reason: FfiInitOutcome) {
  useEngineStatus.setState({ initFailed: true, initFailureReason: reason });
}

function openEngine() {
  act(() => {
    mockEngine.open = true;
    useEngineStatus.getState().setInitFailed(false);
    useEngineStatus.getState().setInitFailureReason(null);
    useEngineStatus.getState().markEngineOpened();
  });
}

const SCREENS = [
  {
    name: 'Names',
    Screen: NamedCorridorsScreen,
    emptyKey: 'namedCorridors.empty',
    rowTestId: 'named-corridor-intent-1',
    clearRows: () => {
      mockEngine.corridors = [];
    },
  },
];

let mockIsDark = false;

const mockRetired = [
  {
    sectionId: 'sec-2',
    kind: 'merged',
    at: '2026-08-01 10:00:00',
    versions: [],
    into: 'sec-3',
  },
  { sectionId: 'sec-4', kind: 'dropped', at: '2026-08-02 10:00:00', versions: [] },
];

afterAll(settleVariants);

describe('namedCorridors', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/features/routes/hooks/useNamedCorridors', 0);
    useVariant('@/features/routes/hooks/useSectionDisplayNames', 0);
    useVariant('expo-router', 0);
    useVariant('react-native-iap', 0);
    useVariant('@expo/vector-icons', 0);
    useVariant('@/features/routes/lib/sectionDisplayNames', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/app', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: managing the names a user typed onto sections.
   * Expected behaviour: every name is listed, a dormant one says so, and a name
   * only goes away after the user confirms.
   */

  // The binding registers a TurboModule at import time. A hook on this screen's
  // import path compares against one of its generated enums, so the stub is the
  // module here.

  describe('NamedCorridorsScreen', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      remove.mockReturnValue(true);
    });

    it('asks before deleting and does nothing when the user cancels', async () => {
      withCorridors([RESOLVED]);
      const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      const { getByTestId } = await render(<NamedCorridorsScreen />);
      await fireEvent.press(getByTestId('named-corridor-intent-1-delete'));

      const buttons = spy.mock.calls[0][2] as { style?: string; onPress?: () => void }[];
      buttons.find((b) => b.style === 'cancel')?.onPress?.();
      expect(remove).not.toHaveBeenCalled();

      buttons.find((b) => b.style === 'destructive')?.onPress?.();
      expect(remove).toHaveBeenCalledWith('intent-1');
      spy.mockRestore();
    });

    it('confirms a second delete on its own, not off the first', async () => {
      withCorridors([RESOLVED, DORMANT]);
      const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      const { getByTestId } = await render(<NamedCorridorsScreen />);

      await fireEvent.press(getByTestId('named-corridor-intent-1-delete'));
      (spy.mock.calls[0][2] as { style?: string; onPress?: () => void }[])
        .find((b) => b.style === 'destructive')
        ?.onPress?.();
      await fireEvent.press(getByTestId('named-corridor-intent-2-delete'));
      (spy.mock.calls[1][2] as { style?: string; onPress?: () => void }[])
        .find((b) => b.style === 'destructive')
        ?.onPress?.();

      expect(remove.mock.calls).toEqual([['intent-1'], ['intent-2']]);
      spy.mockRestore();
    });
  });
});

describe('engineUnavailableLists', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/features/routes/hooks/useNamedCorridors', 1);
    useVariant('@/features/routes/hooks/useSectionDisplayNames', 1);
    useVariant('expo-router', 1);
    useVariant('react-native-iap', 1);
    useVariant('@expo/vector-icons', 1);
    useVariant('@/features/routes/lib/sectionDisplayNames', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: the Names screen opens while the engine is still
   * opening, or after it gave up opening. A handle that is not open answers every
   * read with its empty default, so the list reads as having nothing in it.
   *
   * Expected behaviour: an engine still opening draws a placeholder, one that
   * failed draws why with a Retry that re-runs the open, and the empty copy is
   * kept for an open engine that has no rows. Once the engine opens, the rows
   * appear without leaving the screen.
   */

  // The client's own shape: a handle exists from the first require, and until
  // it opens every read answers its empty default.

  beforeEach(() => {
    mockEngine.open = false;
    mockEngine.corridors = [CORRIDOR];
    useEngineStatus.setState({ initFailed: false, initFailureReason: null, retryNonce: 0 });
  });

  describe.each(SCREENS)('$name with an engine that is not open', (s) => {
    it('draws a placeholder while the engine is opening, never the empty copy', () => {
      const screen = render(<s.Screen />);
      expect(screen.queryByText(s.emptyKey)).toBeNull();
      expect(screen.getByTestId('engine-read-placeholder')).toBeTruthy();
    });

    it('says why the engine failed and offers a Retry that re-runs the open', () => {
      failEngine(FfiInitOutcome.Busy);
      const screen = render(<s.Screen />);
      expect(screen.queryByText(s.emptyKey)).toBeNull();
      expect(screen.queryByTestId('engine-read-placeholder')).toBeNull();
      expect(screen.getByText('engine.initReason.busy')).toBeTruthy();

      fireEvent.press(screen.getByText('common.retry'));
      expect(useEngineStatus.getState().retryNonce).toBe(1);
    });

    it('shows the rows once a retry opens the engine', () => {
      failEngine(FfiInitOutcome.Busy);
      const screen = render(<s.Screen />);
      expect(screen.queryByTestId(s.rowTestId)).toBeNull();

      openEngine();

      expect(screen.queryByText('engine.initReason.busy')).toBeNull();
      expect(screen.getByTestId(s.rowTestId)).toBeTruthy();
    });

    it('keeps the empty copy for an open engine that has no rows', () => {
      mockEngine.open = true;
      s.clearRows();
      const screen = render(<s.Screen />);
      expect(screen.getByText(s.emptyKey)).toBeTruthy();
      expect(screen.queryByTestId('engine-read-placeholder')).toBeNull();
    });
  });
});
