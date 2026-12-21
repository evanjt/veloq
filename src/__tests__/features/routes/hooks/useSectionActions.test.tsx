import { useEffect } from 'react';
import { Alert, Text } from 'react-native';
import { act, render, renderHook } from '@testing-library/react-native';
import { useSectionActions } from '@/features/routes/hooks/useSectionActions';
import { SectionRenameError } from '@/features/routes/lib/sectionRenameFailure';
import { getEngine } from '@/shared/native/engine';
import { goBack } from '@/shared/app/navigation';
import * as haptics from '@/shared/ui/haptics';
import type { FrequentSection } from '@/types';
import { NOTICE_LONG_MS, showNotice } from '@/shared/ui/Notice';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => {
      const stub = require('@/__tests__/__shared__/veloqrsStub');
      const engine = () => require('@/shared/native/engine').getEngine();
      return stub.withOverrides({
        ...stub.namespacesOver(() => (mockScene.veloqrsOver === 'all' ? engine() : null)),
        sections: stub.namespacesOver(() => (mockScene.veloqrsOver === 'none' ? null : engine()))
          .sections,
      });
    },
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        sections: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).sections,
      }),
  ])
);

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => {
      const actual = jest.requireActual('@/shared/app/navigation');
      return {
        ...actual,
        goBack: jest.fn((...args: unknown[]) =>
          mockScene.goBackInert ? undefined : actual.goBack(...args)
        ),
      };
    },
    () => jest.requireActual('@/shared/app/navigation'),
    () => ({
      goBack: jest.fn(),
    }),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => {
      const i18n = require('@/__tests__/__shared__/i18nMock');
      const keys = i18n.keysOnly();
      const withValues = i18n.keysWithValues();
      return {
        ...jest.requireActual('react-i18next'),
        useTranslation: () => (mockScene.i18nValues ? withValues : keys).useTranslation(),
      };
    },
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
  ])
);

jest.mock('@/shared/ui/dialog', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/dialog', [
    () => {
      const actual = jest.requireActual('@/shared/ui/dialog');
      return {
        ...actual,
        confirmAction: (options: { onConfirm: () => void }) =>
          mockScene.autoConfirm ? options.onConfirm() : actual.confirmAction(options),
      };
    },
    () => jest.requireActual('@/shared/ui/dialog'),
  ])
);

jest.mock('@tanstack/react-query', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@tanstack/react-query', [
    () => ({
      ...jest.requireActual('@tanstack/react-query'),
      useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
    }),
    () => ({
      ...jest.requireActual('@tanstack/react-query'),
      useQueryClient: () => ({ invalidateQueries: jest.fn() }),
    }),
    () => ({
      ...jest.requireActual('@tanstack/react-query'),
      useQueryClient: () => ({ invalidateQueries: mockInvalidateQueries }),
    }),
  ])
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      useFocusEffect: () => {},
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      useFocusEffect: () => {},
      router: { back: jest.fn() },
    }),
    () => jest.requireActual('expo-router'),
  ])
);

jest.mock('@/features/routes/hooks/useCustomSections', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useCustomSections',
    [
      () => ({
        useSectionCommands: () =>
          mockScene.sharedCommands
            ? { removeSection: mockRemoveSection, renameSection: mockRenameSection }
            : { removeSection: jest.fn(), renameSection: jest.fn() },
      }),
      () => ({
        useSectionCommands: () => ({ removeSection: mockRemoveSection, renameSection: jest.fn() }),
      }),
      () => ({
        useSectionCommands: () => ({ removeSection: jest.fn(), renameSection: jest.fn() }),
      }),
    ]
  )
);

jest.mock('@/features/routes/hooks/useSectionRescan', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useSectionRescan',
    [
      () => {
        const actual = jest.requireActual('@/features/routes/hooks/useSectionRescan');
        return {
          useSectionRescan: (...args: unknown[]) =>
            mockScene.realRescan
              ? actual.useSectionRescan(...args)
              : { rescan: jest.fn(), isScanning: false },
        };
      },
      () => jest.requireActual('@/features/routes/hooks/useSectionRescan'),
      () => ({
        useSectionRescan: () => ({ rescan: jest.fn(), isScanning: false }),
      }),
    ]
  )
);

jest.mock('@/features/routes/hooks/useDetectionHold', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useDetectionHold',
    [
      () => {
        const actual = jest.requireActual('@/features/routes/hooks/useDetectionHold');
        return {
          ...actual,
          useDetectionHold: (...args: unknown[]) =>
            mockScene.holdStubbed ? mockHold : actual.useDetectionHold(...args),
        };
      },
      () => ({ useDetectionHold: () => null }),
      () => jest.requireActual('@/features/routes/hooks/useDetectionHold'),
    ]
  )
);

jest.mock('@/shared/ui/haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/haptics', [
    () => {
      const actual = jest.requireActual('@/shared/ui/haptics');
      const quiet =
        (name: 'selection' | 'light' | 'medium' | 'success') =>
        (...args: unknown[]) =>
          mockScene.hapticsInert ? undefined : actual[name](...args);
      return {
        ...actual,
        selection: jest.fn(quiet('selection')),
        light: jest.fn(quiet('light')),
        medium: jest.fn(quiet('medium')),
        success: jest.fn(quiet('success')),
      };
    },
    () => jest.requireActual('@/shared/ui/haptics'),
    () => ({
      selection: jest.fn(),
      light: jest.fn(),
      medium: jest.fn(),
      success: jest.fn(),
    }),
  ])
);

jest.mock('@/features/routes/lib/sectionDisplayNames', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/lib/sectionDisplayNames',
    [
      () => {
        const actual = jest.requireActual('@/features/routes/lib/sectionDisplayNames');
        return {
          ...actual,
          getAllSectionDisplayNames: () =>
            mockScene.displayNamesEmpty ? {} : actual.getAllSectionDisplayNames(),
        };
      },
      () => jest.requireActual('@/features/routes/lib/sectionDisplayNames'),
    ]
  )
);

jest.mock('@/shared/ui/Notice', () => ({
  ...jest.requireActual('@/shared/ui/Notice'),
  showNotice: jest.fn(() => 1),
}));

const mockScene = {
  // Which binding namespaces answer through the mocked engine: none, `sections` alone, or all.
  veloqrsOver: 'none' as 'none' | 'sections' | 'all',
  // `t` answers the key with its interpolation values, rather than the key alone.
  i18nValues: false,
  // `goBack` records the call and navigates nowhere.
  goBackInert: false,
  // `confirmAction` confirms at once, without a dialog.
  autoConfirm: false,
  // The real section rescan hook, rather than an idle stand-in.
  realRescan: false,
  // `useDetectionHold` answers `mockHold`.
  holdStubbed: false,
  // The haptics record their calls and fire nothing.
  hapticsInert: false,
  // Every section display name reads as unset.
  displayNamesEmpty: false,
  // `useSectionCommands` answers the shared `mockRemoveSection` and `mockRenameSection`.
  sharedCommands: false,
};

let mockHold: string | null = null;

const mockInvalidate = jest.fn();

const mockRemoveSection = jest.fn();

const mockRenameSection = jest.fn<Promise<void>, [string, string]>();

const mockedGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const mockedGetEngineUseSectionExcludeUndo = jest.mocked(getEngine);

const mockedShowNotice = jest.mocked(showNotice);

const SECTION: FrequentSection = {
  id: 's1',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1', 'a2'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
};

const NO_EXCLUSIONS: string[] = [];

function mountWith(engine: Record<string, unknown>) {
  mockedGetEngineUseSectionExcludeUndo.mockReturnValue(engine as never);
  return renderHook(() =>
    useSectionActions({
      id: 's1',
      isCustomId: false,
      section: SECTION,
      isSectionDisabled: false,
      onSectionRefresh: jest.fn(),
      sectionRefreshKey: 0,
      preComputedExcludedActivityIds: NO_EXCLUSIONS,
    })
  );
}

const mockInvalidateQueries = jest.fn();

const ride = { activityId: 'a9', name: 'Harbour spin', date: 1_710_200_000 };

function sectionWith(isUserDefined: boolean): FrequentSection {
  return {
    id: 's1',
    sectionType: 'custom',
    sportTypes: ['Ride'],
    polyline: [],
    distanceMeters: 1200,
    activityIds: ['a1', 'a2'],
    visitCount: 3,
    createdAt: '2026-01-01T00:00:00Z',
    representativeActivityId: 'a1',
    isUserDefined,
  };
}

async function mountWithUseSectionReferenceEdit(
  edit: () => Promise<unknown[] | null>,
  isUserDefined = false
) {
  const engine = { runSectionBoundsEdit: jest.fn(edit) };
  mockedGetEngine.mockReturnValue(engine as never);
  const onSectionRefresh = jest.fn();
  const section = sectionWith(isUserDefined);
  const hook = await renderHook(() =>
    useSectionActions({
      id: 's1',
      isCustomId: true,
      section,
      isSectionDisabled: false,
      onSectionRefresh,
      sectionRefreshKey: 0,
      preComputedExcludedActivityIds: NO_EXCLUSIONS,
    })
  );
  return { hook, engine, onSectionRefresh };
}

function confirmOf(tap: () => void): () => unknown {
  (Alert.alert as jest.Mock).mockClear();
  tap();
  const buttons = (Alert.alert as jest.Mock).mock.calls[0]?.[2] as
    { onPress?: () => unknown }[] | undefined;
  (Alert.alert as jest.Mock).mockClear();
  return () => buttons?.[1]?.onPress?.();
}

function deferred() {
  let settle!: (value: unknown[] | null) => void;
  const promise = new Promise<unknown[] | null>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

const mockedGetEngineUseSectionRemoveUndo = jest.mocked(getEngine);

const SECTIONUseSectionRemoveUndo: FrequentSection = {
  id: 's1',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
};

async function mountWithUseSectionRemoveUndo(engine: Record<string, unknown> | null) {
  mockedGetEngineUseSectionRemoveUndo.mockReturnValue(engine as never);
  return renderHook(() =>
    useSectionActions({
      id: 's1',
      isCustomId: false,
      section: SECTIONUseSectionRemoveUndo,
      isSectionDisabled: false,
      onSectionRefresh: jest.fn(),
      sectionRefreshKey: 0,
      preComputedExcludedActivityIds: NO_EXCLUSIONS,
    })
  );
}

function alertButtons() {
  const spy = Alert.alert as jest.Mock;
  expect(spy).toHaveBeenCalledTimes(1);
  return (spy.mock.calls[0][2] ?? []) as { text: string; style?: string; onPress?: () => void }[];
}

async function press(label: string) {
  const button = alertButtons().find((b) => b.text === label);
  expect(button).toBeDefined();
  await act(() => button?.onPress?.());
}

const SECTIONUseSectionUnflagLift: FrequentSection = {
  id: 's1',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
  isLift: true,
};

async function mountWithUseSectionUnflagLift(
  engine: Record<string, unknown> | null,
  onSectionRefresh = jest.fn()
) {
  mockedGetEngine.mockReturnValue(engine as never);
  const hook = await renderHook(() =>
    useSectionActions({
      id: 's1',
      isCustomId: false,
      section: SECTIONUseSectionUnflagLift,
      isSectionDisabled: false,
      onSectionRefresh,
      sectionRefreshKey: 0,
      preComputedExcludedActivityIds: NO_EXCLUSIONS,
    })
  );
  return { hook, onSectionRefresh };
}

afterAll(settleVariants);

describe('useSectionActions', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/ui/dialog', 0);
    useVariant('@tanstack/react-query', 0);
    useVariant('expo-router', 0);
    useVariant('@/features/routes/hooks/useCustomSections', 0);
    useVariant('@/features/routes/hooks/useSectionRescan', 0);
    useVariant('@/features/routes/hooks/useDetectionHold', 0);
    useVariant('@/shared/ui/haptics', 0);
    useVariant('@/features/routes/lib/sectionDisplayNames', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * What each describe stands in for. The defaults are the real modules, and a
   * describe turns on only the stand-ins its cases were written against.
   */

  beforeEach(() => {
    mockScene.veloqrsOver = 'none';
    mockScene.i18nValues = false;
    mockScene.goBackInert = false;
    mockScene.autoConfirm = false;
    mockScene.realRescan = false;
    mockScene.holdStubbed = false;
    mockScene.hapticsInert = false;
    mockScene.displayNamesEmpty = false;
    mockScene.sharedCommands = false;
    mockedGetEngine.mockReset();
    mockRemoveSection.mockReset();
    mockRenameSection.mockReset();
  });

  /**
   * Scenario: the engine is open but refuses a section write (busy past its
   * timeout, an I/O error), and the delegate answers false.
   * Expected behaviour: the screen says the change was not made and shows the
   * state the engine still holds. A refused remove keeps the page open, a
   * refused exclude or include leaves the excluded set as it was, a refused
   * accept invalidates nothing. A failed exclusions read on mount leaves the
   * screen standing rather than throwing into the error boundary.
   */

  describe('a section write the engine refuses', () => {
    const alertSpy = () => Alert.alert as unknown as jest.Mock;

    const SECTION: FrequentSection = {
      id: 's1',
      sectionType: 'auto',
      sportTypes: ['Ride'],
      polyline: [],
      distanceMeters: 1200,
      activityIds: ['a1', 'a2'],
      visitCount: 3,
      createdAt: '2026-01-01T00:00:00Z',
    };

    // Hoisted so the exclusions effect does not re-fire on every render.
    const EXCLUDED_A2: string[] = ['a2'];

    interface MountOptions {
      isSectionDisabled?: boolean;
      preComputed?: string[];
    }

    async function mountWith(engine: Record<string, unknown>, options: MountOptions = {}) {
      mockedGetEngine.mockReturnValue(engine as never);
      const onSectionRefresh = jest.fn();
      const hook = await renderHook(() =>
        useSectionActions({
          id: 's1',
          isCustomId: false,
          section: SECTION,
          isSectionDisabled: options.isSectionDisabled ?? false,
          onSectionRefresh,
          sectionRefreshKey: 0,
          preComputedExcludedActivityIds: options.preComputed,
        })
      );
      return { hook, onSectionRefresh };
    }

    /** The title of the last alert raised, which is the failure report when one is shown. */
    function lastAlertTitle(): string | undefined {
      const calls = alertSpy().mock.calls;
      return calls.length ? calls[calls.length - 1][0] : undefined;
    }

    beforeEach(() => {
      mockScene.veloqrsOver = 'sections';
      mockScene.i18nValues = true;
      mockScene.goBackInert = true;
      jest.clearAllMocks();
      jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    });

    it('says so and does not refresh when the restore is refused', async () => {
      const enableSection = jest.fn(() => false);
      const { hook, onSectionRefresh } = await mountWith(
        { enableSection },
        { isSectionDisabled: true, preComputed: EXCLUDED_A2 }
      );

      await act(() => hook.result.current.handleToggleDisable());

      expect(enableSection).toHaveBeenCalledWith('s1');
      expect(lastAlertTitle()).toBe('sections.restoreFailedTitle');
      expect(onSectionRefresh).not.toHaveBeenCalled();
    });

    it('does not add the ride to the excluded set when the exclude is refused', async () => {
      const excludeActivityFromSection = jest.fn(() => false);
      const { hook, onSectionRefresh } = await mountWith(
        { excludeActivityFromSection },
        { preComputed: EXCLUDED_A2 }
      );

      await act(() => hook.result.current.handleExcludeActivity('a1'));

      expect(excludeActivityFromSection).toHaveBeenCalledWith('s1', 'a1');
      expect([...hook.result.current.excludedActivityIds]).toEqual(['a2']);
      expect(lastAlertTitle()).toBe('sections.changeFailedTitle');
      expect(onSectionRefresh).not.toHaveBeenCalled();
    });

    it('keeps the ride in the excluded set when the include is refused', async () => {
      const includeActivityInSection = jest.fn(() => false);
      const { hook, onSectionRefresh } = await mountWith(
        { includeActivityInSection },
        { preComputed: EXCLUDED_A2 }
      );

      await act(() => hook.result.current.handleIncludeActivity('a2'));

      expect(includeActivityInSection).toHaveBeenCalledWith('s1', 'a2');
      expect([...hook.result.current.excludedActivityIds]).toEqual(['a2']);
      expect(lastAlertTitle()).toBe('sections.changeFailedTitle');
      expect(onSectionRefresh).not.toHaveBeenCalled();
    });

    it('invalidates nothing when the accept is refused', async () => {
      const acceptSection = jest.fn(() => false);
      const { hook, onSectionRefresh } = await mountWith(
        { acceptSection },
        { preComputed: EXCLUDED_A2 }
      );

      await act(() => hook.result.current.handleAcceptSection());

      expect(acceptSection).toHaveBeenCalledWith('s1');
      expect(mockInvalidate).not.toHaveBeenCalled();
      expect(onSectionRefresh).not.toHaveBeenCalled();
      expect(lastAlertTitle()).toBe('sections.changeFailedTitle');
    });

    it('invalidates and refreshes when the accept is written', async () => {
      const acceptSection = jest.fn(() => true);
      const { hook, onSectionRefresh } = await mountWith(
        { acceptSection },
        { preComputed: EXCLUDED_A2 }
      );

      await act(() => hook.result.current.handleAcceptSection());

      expect(mockInvalidate).toHaveBeenCalled();
      expect(onSectionRefresh).toHaveBeenCalledTimes(1);
      expect(alertSpy()).not.toHaveBeenCalled();
    });

    it('renders with an empty excluded set when the exclusions read throws on mount', async () => {
      const getExcludedActivityIds = jest.fn(() => {
        throw new Error('database is locked');
      });

      const { hook } = await mountWith({ getExcludedActivityIds });

      expect(getExcludedActivityIds).toHaveBeenCalledWith('s1');
      expect(hook.result.current.excludedActivityIds.size).toBe(0);
    });
  });

  /**
   * Scenario: the athlete confirms removing the lift flag and the engine refuses the write.
   * Expected behaviour: the screen says the change was not made, and nothing is invalidated or
   * refreshed. A written unflag invalidates the section queries and refreshes without a report.
   */

  describe('removing the lift flag', () => {
    const SECTION: FrequentSection = {
      id: 's1',
      sectionType: 'auto',
      sportTypes: ['Ride'],
      polyline: [],
      distanceMeters: 1200,
      activityIds: ['a1'],
      visitCount: 1,
      createdAt: '2026-01-01T00:00:00Z',
    };

    const PRE_COMPUTED: string[] = [];

    async function unflagWith(setSectionIsLift: jest.Mock) {
      mockedGetEngine.mockReturnValue({ setSectionIsLift } as never);
      const onSectionRefresh = jest.fn();
      const hook = await renderHook(() =>
        useSectionActions({
          id: 's1',
          isCustomId: false,
          section: SECTION,
          isSectionDisabled: false,
          onSectionRefresh,
          sectionRefreshKey: 0,
          preComputedExcludedActivityIds: PRE_COMPUTED,
        })
      );
      await act(async () => hook.result.current.handleUnflagLift());
      return { onSectionRefresh };
    }

    beforeEach(() => {
      mockScene.veloqrsOver = 'sections';
      mockScene.i18nValues = true;
      mockScene.goBackInert = true;
      mockScene.autoConfirm = true;
      jest.clearAllMocks();
      jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    });

    it('says so and refreshes nothing when the engine refuses', async () => {
      const setSectionIsLift = jest.fn(() => false);
      const { onSectionRefresh } = await unflagWith(setSectionIsLift);

      expect(setSectionIsLift).toHaveBeenCalledWith('s1', false);
      expect(Alert.alert).toHaveBeenCalledTimes(1);
      expect(mockInvalidate).not.toHaveBeenCalled();
      expect(onSectionRefresh).not.toHaveBeenCalled();
    });

    it('refreshes without a report when the engine writes it', async () => {
      const { onSectionRefresh } = await unflagWith(jest.fn(() => true));

      expect(Alert.alert).not.toHaveBeenCalled();
      expect(mockInvalidate).toHaveBeenCalledTimes(1);
      expect(onSectionRefresh).toHaveBeenCalledTimes(1);
    });
  });

  /**
   * Scenario: merging two sections navigates to the survivor with
   * `router.replace('/section/<id>')` from the section's screen. Where the route
   * pattern does not change the screen is not remounted, and the same
   * `useSectionActions` instance is handed a different `id` and a different
   * section. Its name sync only wrote `customName` when the new section had a
   * name, so a survivor the detector never named kept the name of the section
   * the athlete came from, and the header drew the wrong title.
   *
   * Expected behaviour: the name follows the section it is on, including when
   * that section has no name of its own.
   */

  describe('the name on a section the athlete was moved to', () => {
    function sectionOf(id: string, name?: string): FrequentSection {
      return {
        id,
        sectionType: 'auto',
        sportTypes: ['Ride'],
        polyline: [],
        distanceMeters: 1200,
        activityIds: ['a1'],
        visitCount: 3,
        createdAt: '2026-01-01T00:00:00Z',
        ...(name ? { name } : {}),
      };
    }

    /** Every committed name, so a frame drawn with the previous one is visible. */
    const committed: (string | null)[] = [];

    function Probe({ section }: { section: FrequentSection }) {
      const { customName } = useSectionActions({
        id: section.id,
        isCustomId: false,
        section,
        isSectionDisabled: false,
        onSectionRefresh: jest.fn(),
        sectionRefreshKey: 0,
      });
      useEffect(() => {
        committed.push(customName);
      });
      return <Text testID="name">{customName ?? 'none'}</Text>;
    }

    beforeEach(() => {
      mockScene.displayNamesEmpty = true;
      mockedGetEngine.mockImplementation(() => ({ getExcludedActivityIds: () => [] }) as never);
      committed.length = 0;
    });

    it('clears when the survivor of a merge has no name of its own', async () => {
      const tree = await render(<Probe section={sectionOf('s_a', 'The Wall')} />);
      expect(tree.getByTestId('name').props.children).toBe('The Wall');

      await tree.rerender(<Probe section={sectionOf('s_b')} />);

      expect(tree.getByTestId('name').props.children).toBe('none');
    });

    it('follows the survivor when it has a name of its own', async () => {
      const tree = await render(<Probe section={sectionOf('s_a', 'The Wall')} />);

      await tree.rerender(<Probe section={sectionOf('s_b', 'River Loop')} />);

      expect(tree.getByTestId('name').props.children).toBe('River Loop');
    });
  });

  describe('renaming and removing a custom section', () => {
    const section: FrequentSection = {
      id: 's1',
      sectionType: 'custom',
      sportTypes: ['Ride'],
      name: 'Old climb',
      polyline: [],
      distanceMeters: 1200,
      activityIds: ['a1'],
      visitCount: 3,
      createdAt: '2026-01-01T00:00:00Z',
    };
    const noExclusions: string[] = [];

    function mount() {
      return renderHook(() =>
        useSectionActions({
          id: section.id,
          isCustomId: true,
          section,
          isSectionDisabled: false,
          onSectionRefresh: jest.fn(),
          sectionRefreshKey: 0,
          preComputedExcludedActivityIds: noExclusions,
        })
      );
    }

    beforeEach(() => {
      mockScene.hapticsInert = true;
      mockScene.sharedCommands = true;
      mockedGetEngine.mockReturnValue(null);
    });

    describe('a refused section rename', () => {
      beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      });

      it.each(['Already used', 'x'.repeat(256)])(
        'restores the previous name and alerts when the engine rejects %s',
        async (name) => {
          mockRenameSection.mockRejectedValueOnce(new Error('Section name rejected'));
          const hook = await mount();

          await act(async () => {
            hook.result.current.handleSaveName(name);
          });

          expect(mockRenameSection).toHaveBeenCalledWith('s1', name);
          expect(hook.result.current.customName).toBe('Old climb');
          expect(Alert.alert).toHaveBeenCalledTimes(1);
        }
      );

      it('hands the taken reason back for the field rather than raising a dialog', async () => {
        mockRenameSection.mockRejectedValueOnce(new SectionRenameError('taken', 'nameTaken'));
        const hook = await mount();

        let outcome: unknown;
        await act(async () => {
          outcome = await hook.result.current.handleSaveName('Taken');
        });

        expect(outcome).toEqual({ saved: false, reason: 'sections.nameTaken' });
        expect(hook.result.current.customName).toBe('Old climb');
        expect(Alert.alert).not.toHaveBeenCalled();
      });

      it('reports a saved name as saved', async () => {
        mockRenameSection.mockResolvedValueOnce(undefined);
        const hook = await mount();

        let outcome: unknown;
        await act(async () => {
          outcome = await hook.result.current.handleSaveName('New climb');
        });

        expect(outcome).toEqual({ saved: true });
      });

      it('restores the old name when clearing it is refused', async () => {
        mockRenameSection.mockRejectedValueOnce(new Error('Section name rejected'));
        const hook = await mount();

        await act(async () => {
          hook.result.current.handleSaveName('   ');
        });

        expect(mockRenameSection).toHaveBeenCalledWith('s1', '');
        expect(hook.result.current.customName).toBe('Old climb');
        expect(Alert.alert).toHaveBeenCalledTimes(1);
      });
    });
  });
});

describe('useSectionExcludeUndo', () => {
  beforeAll(() => {
    useVariant('veloqrs', 2);
    useVariant('@/shared/app/navigation', 2);
    useVariant('react-i18next', 2);
    useVariant('@/shared/ui/dialog', 1);
    useVariant('@tanstack/react-query', 1);
    useVariant('expo-router', 2);
    useVariant('@/features/routes/hooks/useCustomSections', 2);
    useVariant('@/features/routes/hooks/useSectionRescan', 2);
    useVariant('@/features/routes/hooks/useDetectionHold', 2);
    useVariant('@/shared/ui/haptics', 2);
    useVariant('@/features/routes/lib/sectionDisplayNames', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the athlete excludes an attempt from a section. Exclusion is reversible and runs
   * without a confirm, and the dot vanishes while excluded attempts are hidden.
   * Expected behaviour: a notice says the attempt was excluded and offers Undo, which includes it
   * again, and the destructive haptic fires. A refused exclusion shows no notice.
   */

  // A fresh array here re-fires the hook's exclusions effect on every render.

  describe('excluding an attempt from a section', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    });

    it('says the attempt was excluded and Undo includes it again', async () => {
      const excludeActivityFromSection = jest.fn(() => true);
      const includeActivityInSection = jest.fn(() => true);
      const hook = mountWith({ excludeActivityFromSection, includeActivityInSection });

      await act(() => hook.result.current.handleExcludeActivity('a2'));

      expect(excludeActivityFromSection).toHaveBeenCalledWith('s1', 'a2');
      expect(hook.result.current.excludedActivityIds.has('a2')).toBe(true);
      expect(haptics.medium).toHaveBeenCalledTimes(1);
      expect(mockedShowNotice).toHaveBeenCalledTimes(1);

      const { message, action, duration } = mockedShowNotice.mock.calls[0][0];
      expect(message).toBe('sections.attemptExcluded');
      expect(action?.label).toBe('common.undo');
      expect(duration).toBe(NOTICE_LONG_MS);

      await act(() => action?.onPress());
      expect(includeActivityInSection).toHaveBeenCalledWith('s1', 'a2');
      expect(hook.result.current.excludedActivityIds.has('a2')).toBe(false);
      expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('shows no notice and fires no haptic when the engine refuses', async () => {
      const hook = mountWith({
        excludeActivityFromSection: jest.fn(() => false),
        includeActivityInSection: jest.fn(),
      });

      await act(() => hook.result.current.handleExcludeActivity('a2'));

      expect(mockedShowNotice).not.toHaveBeenCalled();
      expect(haptics.medium).not.toHaveBeenCalled();
      expect(hook.result.current.excludedActivityIds.has('a2')).toBe(false);
      expect(Alert.alert).toHaveBeenCalledTimes(1);
    });

    it('says so when Undo cannot include the attempt again', async () => {
      const includeActivityInSection = jest.fn(() => false);
      const hook = mountWith({
        excludeActivityFromSection: jest.fn(() => true),
        includeActivityInSection,
      });

      await act(() => hook.result.current.handleExcludeActivity('a2'));
      const { action } = mockedShowNotice.mock.calls[0][0];
      await act(() => action?.onPress());

      expect(includeActivityInSection).toHaveBeenCalledWith('s1', 'a2');
      expect(hook.result.current.excludedActivityIds.has('a2')).toBe(true);
      expect(Alert.alert).toHaveBeenCalledTimes(1);
    });
  });
});

describe('useSectionReferenceEdit', () => {
  beforeAll(() => {
    useVariant('veloqrs', 2);
    useVariant('@/shared/app/navigation', 1);
    useVariant('react-i18next', 2);
    useVariant('@/shared/ui/dialog', 1);
    useVariant('@tanstack/react-query', 2);
    useVariant('expo-router', 2);
    useVariant('@/features/routes/hooks/useCustomSections', 2);
    useVariant('@/features/routes/hooks/useSectionRescan', 2);
    useVariant('@/features/routes/hooks/useDetectionHold', 2);
    useVariant('@/shared/ui/haptics', 1);
    useVariant('@/features/routes/lib/sectionDisplayNames', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the athlete sets or resets a section's reference, which re-matches
   * every ride against the new line.
   * Expected behaviour: the edit runs off the JS thread, so the confirm handler
   * returns while it runs, a second reference tap is refused until it ends, and
   * the outcome is handled once it settles.
   */

  /** Tap the reference action and return the prompt's confirm handler. */

  describe('setting and resetting a section reference', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    });
    afterEach(() => jest.restoreAllMocks());

    it('returns from the confirm while the edit runs and refuses a second reference tap', async () => {
      const { hook, engine, onSectionRefresh } = await mountWithUseSectionReferenceEdit(
        () => new Promise(() => {})
      );
      const confirm = confirmOf(() => hook.result.current.handleSetAsReference('a2'));
      let returned = false;

      await act(() => {
        void confirm();
        returned = true;
      });

      expect(returned).toBe(true);
      expect(engine.runSectionBoundsEdit).toHaveBeenCalledTimes(1);
      expect(engine.runSectionBoundsEdit).toHaveBeenCalledWith({
        kind: 'setReference',
        sectionId: 's1',
        activityId: 'a2',
      });
      expect(hook.result.current.isReferenceSaving).toBe(true);
      expect(onSectionRefresh).not.toHaveBeenCalled();

      const second = confirmOf(() => hook.result.current.handleSetAsReference('a1'));
      await act(() => {
        void second();
      });

      expect(engine.runSectionBoundsEdit).toHaveBeenCalledTimes(1);
    });

    it('takes the new reference and names the ride it took out once the edit ends', async () => {
      const { hook, engine, onSectionRefresh } = await mountWithUseSectionReferenceEdit(() =>
        Promise.resolve([ride])
      );
      const confirm = confirmOf(() => hook.result.current.handleSetAsReference('a2'));

      await act(async () => {
        await confirm();
      });

      expect(engine.runSectionBoundsEdit).toHaveBeenCalledTimes(1);
      expect(hook.result.current.isReferenceSaving).toBe(false);
      expect(hook.result.current.effectiveReferenceId).toBe('a2');
      expect(onSectionRefresh).toHaveBeenCalledTimes(1);
      expect(mockInvalidateQueries).toHaveBeenCalledWith({ queryKey: ['sections'] });
      expect(Alert.alert).toHaveBeenCalledTimes(1);
      expect(JSON.stringify((Alert.alert as jest.Mock).mock.calls[0])).toContain('Harbour spin');
    });

    it('shows the failure and keeps the reference when the edit fails', async () => {
      const { hook, onSectionRefresh } = await mountWithUseSectionReferenceEdit(() =>
        Promise.resolve(null)
      );
      const confirm = confirmOf(() => hook.result.current.handleSetAsReference('a2'));

      await act(async () => {
        await confirm();
      });

      expect(hook.result.current.isReferenceSaving).toBe(false);
      expect(hook.result.current.effectiveReferenceId).toBe('a1');
      expect(onSectionRefresh).not.toHaveBeenCalled();
      expect(Alert.alert).toHaveBeenCalledTimes(1);
      expect((Alert.alert as jest.Mock).mock.calls[0][0]).toBe('sections.referenceFailedTitle');
      expect((Alert.alert as jest.Mock).mock.calls[0][1]).toContain('sections.setReferenceError');
    });

    it('runs a reset as an edit and refreshes once it ends', async () => {
      const pending = deferred();
      const { hook, engine, onSectionRefresh } = await mountWithUseSectionReferenceEdit(
        () => pending.promise,
        true
      );
      const confirm = confirmOf(() => hook.result.current.handleSetAsReference('a1'));

      await act(() => {
        void confirm();
      });

      expect(engine.runSectionBoundsEdit).toHaveBeenCalledWith({
        kind: 'resetReference',
        sectionId: 's1',
      });
      expect(hook.result.current.isReferenceSaving).toBe(true);
      expect(onSectionRefresh).not.toHaveBeenCalled();

      await act(async () => pending.settle([]));

      expect(hook.result.current.isReferenceSaving).toBe(false);
      expect(onSectionRefresh).toHaveBeenCalledTimes(1);
      expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('invalidates and announces an edit that ends after unmount without refreshing', async () => {
      const pending = deferred();
      const { hook, onSectionRefresh } = await mountWithUseSectionReferenceEdit(
        () => pending.promise
      );
      const confirm = confirmOf(() => hook.result.current.handleSetAsReference('a2'));
      await act(() => {
        void confirm();
      });
      await hook.unmount();

      await act(async () => pending.settle([ride]));

      expect(onSectionRefresh).not.toHaveBeenCalled();
      expect(mockInvalidateQueries).toHaveBeenCalledWith({ queryKey: ['sections'] });
      expect(JSON.stringify((Alert.alert as jest.Mock).mock.calls[0])).toContain('Harbour spin');
    });

    describe('when the screen is handed another section without remounting', () => {
      async function mountSwitchable(edit: () => Promise<unknown[] | null>) {
        mockedGetEngine.mockReturnValue({ runSectionBoundsEdit: jest.fn(edit) } as never);
        const first = sectionWith(false);
        const survivor: FrequentSection = {
          ...sectionWith(true),
          id: 's2',
          activityIds: ['a1', 'a2', 'b1'],
          representativeActivityId: 'b1',
        };
        const hook = await renderHook(
          ({ section }: { section: FrequentSection }) =>
            useSectionActions({
              id: section.id,
              isCustomId: true,
              section,
              isSectionDisabled: false,
              onSectionRefresh: jest.fn(),
              sectionRefreshKey: 0,
              preComputedExcludedActivityIds: NO_EXCLUSIONS,
            }),
          { initialProps: { section: first } }
        );
        return { hook, survivor };
      }

      it("draws the survivor's own reference after a reference set on the first", async () => {
        const { hook, survivor } = await mountSwitchable(() => Promise.resolve([]));
        const confirm = confirmOf(() => hook.result.current.handleSetAsReference('a2'));
        await act(async () => {
          await confirm();
        });
        expect(hook.result.current.effectiveReferenceId).toBe('a2');

        await hook.rerender({ section: survivor });

        expect(hook.result.current.effectiveReferenceId).toBe('b1');
        (Alert.alert as jest.Mock).mockClear();
        hook.result.current.handleSetAsReference('b1');
        expect((Alert.alert as jest.Mock).mock.calls[0][0]).toBe('sections.resetReference');
      });

      it('keeps an edit that ends after the switch off the survivor', async () => {
        const pending = deferred();
        const { hook, survivor } = await mountSwitchable(() => pending.promise);
        const confirm = confirmOf(() => hook.result.current.handleSetAsReference('a2'));
        await act(() => {
          void confirm();
        });

        await hook.rerender({ section: survivor });
        await act(async () => pending.settle([]));

        expect(hook.result.current.effectiveReferenceId).toBe('b1');
      });
    });
  });
});

describe('useSectionRemoveUndo', () => {
  beforeAll(() => {
    useVariant('veloqrs', 2);
    useVariant('@/shared/app/navigation', 2);
    useVariant('react-i18next', 2);
    useVariant('@/shared/ui/dialog', 1);
    useVariant('@tanstack/react-query', 1);
    useVariant('expo-router', 2);
    useVariant('@/features/routes/hooks/useCustomSections', 2);
    useVariant('@/features/routes/hooks/useSectionRescan', 2);
    useVariant('@/features/routes/hooks/useDetectionHold', 2);
    useVariant('@/shared/ui/haptics', 1);
    useVariant('@/features/routes/lib/sectionDisplayNames', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the athlete removes a detected section from its page. Removal is reversible, so the
   * page does not ask first.
   * Expected behaviour: the section goes at once, the page closes and a notice offers Undo, which
   * restores it. A removal the engine refuses keeps the page open and says so instead of showing
   * the section as gone.
   */

  // A fresh array here re-fires the hook's exclusions effect on every render.

  describe('removing a detected section from its page', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    });

    it('removes at once, closes the page and offers Undo', async () => {
      const disableSection = jest.fn(() => true);
      const enableSection = jest.fn(() => true);
      const hook = await mountWithUseSectionRemoveUndo({ disableSection, enableSection });

      await act(() => hook.result.current.handleToggleDisable());

      expect(Alert.alert).not.toHaveBeenCalled();
      expect(disableSection).toHaveBeenCalledWith('s1');
      expect(goBack).toHaveBeenCalledTimes(1);
      expect(mockedShowNotice).toHaveBeenCalledTimes(1);

      const { message, action } = mockedShowNotice.mock.calls[0][0];
      expect(message).toBe('sections.sectionRemoved');
      expect(action?.label).toBe('common.undo');
      await act(() => action?.onPress());
      expect(enableSection).toHaveBeenCalledWith('s1');
      expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('keeps the page open and says so when the engine refuses', async () => {
      const disableSection = jest.fn(() => false);
      const hook = await mountWithUseSectionRemoveUndo({
        disableSection,
        enableSection: jest.fn(),
      });

      await act(() => hook.result.current.handleToggleDisable());

      expect(goBack).not.toHaveBeenCalled();
      expect(mockedShowNotice).not.toHaveBeenCalled();
      expect(Alert.alert).toHaveBeenCalledTimes(1);
      expect((Alert.alert as jest.Mock).mock.calls[0][0]).toBe('sections.removeFailedTitle');
    });

    it('says so when Undo cannot restore the section', async () => {
      const enableSection = jest.fn(() => false);
      const hook = await mountWithUseSectionRemoveUndo({
        disableSection: jest.fn(() => true),
        enableSection,
      });

      await act(() => hook.result.current.handleToggleDisable());
      const { action } = mockedShowNotice.mock.calls[0][0];
      await act(() => action?.onPress());

      expect(enableSection).toHaveBeenCalledWith('s1');
      expect((Alert.alert as jest.Mock).mock.calls[0][0]).toBe('sections.restoreFailedTitle');
    });
  });
});

describe('useSectionUnflagLift', () => {
  beforeAll(() => {
    useVariant('veloqrs', 2);
    useVariant('@/shared/app/navigation', 1);
    useVariant('react-i18next', 2);
    useVariant('@/shared/ui/dialog', 1);
    useVariant('@tanstack/react-query', 1);
    useVariant('expo-router', 2);
    useVariant('@/features/routes/hooks/useCustomSections', 2);
    useVariant('@/features/routes/hooks/useSectionRescan', 2);
    useVariant('@/features/routes/hooks/useDetectionHold', 2);
    useVariant('@/shared/ui/haptics', 1);
    useVariant('@/features/routes/lib/sectionDisplayNames', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the detector flags a section as lift ground and the athlete knows
   * it is not one.
   * Expected behaviour: the tap asks first. The write is an intent that outlives
   * every re-detect and nothing in the app can put the flag back, so a thumb
   * landing on the badge while scrolling must not spend it. Confirming writes
   * once and re-reads the section so the badge goes; a refusal leaves the badge
   * up rather than hiding a flag that is still set.
   */

  /** The buttons the alert was raised with, in the order it was given them. */

  // A fresh array here re-fires the hook's exclusions effect on every render,
  // which sets a new Set and renders again, so it is hoisted.

  describe('unflagging a section the detector called lift ground', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    });

    it('writes nothing on the tap alone', async () => {
      const setSectionIsLift = jest.fn(() => true);
      const { hook, onSectionRefresh } = await mountWithUseSectionUnflagLift({ setSectionIsLift });

      await act(() => hook.result.current.handleUnflagLift());

      expect(Alert.alert).toHaveBeenCalled();
      expect(setSectionIsLift).not.toHaveBeenCalled();
      expect(onSectionRefresh).not.toHaveBeenCalled();
    });

    it('writes once and refreshes the section when the athlete confirms', async () => {
      const setSectionIsLift = jest.fn(() => true);
      const { hook, onSectionRefresh } = await mountWithUseSectionUnflagLift({ setSectionIsLift });

      await act(() => hook.result.current.handleUnflagLift());
      await press('common.remove');

      expect(setSectionIsLift).toHaveBeenCalledTimes(1);
      expect(setSectionIsLift).toHaveBeenCalledWith('s1', false);
      expect(onSectionRefresh).toHaveBeenCalled();
    });

    it('writes nothing when the athlete cancels', async () => {
      const setSectionIsLift = jest.fn(() => true);
      const { hook, onSectionRefresh } = await mountWithUseSectionUnflagLift({ setSectionIsLift });

      await act(() => hook.result.current.handleUnflagLift());
      const cancel = alertButtons().find((b) => b.style === 'cancel');
      await act(() => cancel?.onPress?.());

      expect(setSectionIsLift).not.toHaveBeenCalled();
      expect(onSectionRefresh).not.toHaveBeenCalled();
    });

    it('does not refresh when the engine refuses the confirmed write', async () => {
      const setSectionIsLift = jest.fn(() => false);
      const { hook, onSectionRefresh } = await mountWithUseSectionUnflagLift({ setSectionIsLift });

      await act(() => hook.result.current.handleUnflagLift());
      await press('common.remove');

      expect(setSectionIsLift).toHaveBeenCalledWith('s1', false);
      expect(onSectionRefresh).not.toHaveBeenCalled();
    });
  });
});
