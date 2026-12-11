import React, { useEffect } from 'react';
import { Alert, Text, type AlertButton } from 'react-native';
import { act, render, renderHook } from '@testing-library/react-native';
import { FfiStartOutcome } from 'veloqrs';

import { useSectionActions } from '@/features/routes/hooks/useSectionActions';
import { SectionRenameError } from '@/features/routes/lib/sectionRenameFailure';
import { getEngine } from '@/shared/native/engine';
import { goBack } from '@/shared/app/navigation';
import * as haptics from '@/shared/ui/haptics';
import type { FrequentSection } from '@/types';

/**
 * What each describe stands in for. The defaults are the real modules, and a
 * describe turns on only the stand-ins its cases were written against.
 */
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

jest.mock('veloqrs', () => {
  const stub = require('../__shared__/veloqrsStub');
  const engine = () => require('@/shared/native/engine').getEngine();
  return stub.withOverrides({
    ...stub.namespacesOver(() => (mockScene.veloqrsOver === 'all' ? engine() : null)),
    sections: stub.namespacesOver(() => (mockScene.veloqrsOver === 'none' ? null : engine()))
      .sections,
  });
});

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(),
}));

jest.mock('@/shared/app/navigation', () => {
  const actual = jest.requireActual('@/shared/app/navigation');
  return {
    ...actual,
    goBack: jest.fn((...args: unknown[]) =>
      mockScene.goBackInert ? undefined : actual.goBack(...args)
    ),
  };
});

jest.mock('react-i18next', () => {
  const i18n = require('../__shared__/i18nMock');
  const keys = i18n.keysOnly();
  const withValues = i18n.keysWithValues();
  return {
    ...jest.requireActual('react-i18next'),
    useTranslation: () => (mockScene.i18nValues ? withValues : keys).useTranslation(),
  };
});

jest.mock('@/shared/ui/dialog', () => {
  const actual = jest.requireActual('@/shared/ui/dialog');
  return {
    ...actual,
    confirmAction: (options: { onConfirm: () => void }) =>
      mockScene.autoConfirm ? options.onConfirm() : actual.confirmAction(options),
  };
});

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useFocusEffect: () => {},
}));

jest.mock('@/features/routes/hooks/useCustomSections', () => ({
  useSectionCommands: () =>
    mockScene.sharedCommands
      ? { removeSection: mockRemoveSection, renameSection: mockRenameSection }
      : { removeSection: jest.fn(), renameSection: jest.fn() },
}));

jest.mock('@/features/routes/hooks/useSectionRescan', () => {
  const actual = jest.requireActual('@/features/routes/hooks/useSectionRescan');
  return {
    useSectionRescan: (...args: unknown[]) =>
      mockScene.realRescan
        ? actual.useSectionRescan(...args)
        : { rescan: jest.fn(), isScanning: false },
  };
});

jest.mock('@/features/routes/hooks/useDetectionHold', () => {
  const actual = jest.requireActual('@/features/routes/hooks/useDetectionHold');
  return {
    ...actual,
    useDetectionHold: (...args: unknown[]) =>
      mockScene.holdStubbed ? mockHold : actual.useDetectionHold(...args),
  };
});

jest.mock('@/shared/ui/haptics', () => {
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
});

jest.mock('@/features/routes/lib/sectionDisplayNames', () => {
  const actual = jest.requireActual('@/features/routes/lib/sectionDisplayNames');
  return {
    ...actual,
    getAllSectionDisplayNames: () =>
      mockScene.displayNamesEmpty ? {} : actual.getAllSectionDisplayNames(),
  };
});

const mockedGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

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

  vaultIt('keeps the page open and says so when the remove is refused', async () => {
    const disableSection = jest.fn(() => false);
    const { hook } = await mountWith({ disableSection }, { preComputed: EXCLUDED_A2 });

    await act(() => hook.result.current.handleToggleDisable());

    expect(disableSection).toHaveBeenCalledWith('s1');
    expect(goBack).not.toHaveBeenCalled();
    expect(alertSpy()).toHaveBeenCalledTimes(1);
    expect(lastAlertTitle()).toBe('sections.removeFailedTitle');
  });

  vaultIt('leaves the page when the remove is written', async () => {
    const disableSection = jest.fn(() => true);
    const { hook } = await mountWith({ disableSection }, { preComputed: EXCLUDED_A2 });

    await act(() => hook.result.current.handleToggleDisable());

    expect(goBack).toHaveBeenCalledTimes(1);
    expect(alertSpy()).not.toHaveBeenCalled();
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

  vaultIt('adds the ride to the excluded set when the exclude is written', async () => {
    const excludeActivityFromSection = jest.fn(() => true);
    const { hook, onSectionRefresh } = await mountWith(
      { excludeActivityFromSection },
      { preComputed: EXCLUDED_A2 }
    );

    await act(() => hook.result.current.handleExcludeActivity('a1'));

    expect([...hook.result.current.excludedActivityIds].sort()).toEqual(['a1', 'a2']);
    expect(alertSpy()).not.toHaveBeenCalled();
    expect(onSectionRefresh).toHaveBeenCalledTimes(1);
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

  vaultIt('takes the engine read when there is nothing precomputed and it answers', async () => {
    const getExcludedActivityIds = jest.fn(() => ['a1']);

    const { hook } = await mountWith({ getExcludedActivityIds });

    expect([...hook.result.current.excludedActivityIds]).toEqual(['a1']);
  });
});

vaultDescribe('the section detail rematch', () => {
  const mockEngine = {
    startSectionDetection: jest.fn(() => FfiStartOutcome.Held),
    getSectionCount: jest.fn(() => 3),
    getSectionDetectionProgress: jest.fn(() => null),
  };

  const section: FrequentSection = {
    id: 's1',
    sectionType: 'custom',
    sportTypes: ['Ride'],
    name: 'Ridge loop',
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
    mockScene.veloqrsOver = 'all';
    mockScene.realRescan = true;
    mockScene.holdStubbed = true;
    mockedGetEngine.mockReturnValue(mockEngine as never);
    mockHold = null;
    mockEngine.startSectionDetection.mockReturnValue(FfiStartOutcome.Held);
  });

  it('exposes the refusal the engine answered, and drops it on the next start', async () => {
    const { result } = await mount();
    expect(result.current.rescanRefusal).toBeNull();

    await act(() => result.current.handleRematchActivities());
    expect(result.current.rescanRefusal).toBe(FfiStartOutcome.Held);

    mockEngine.startSectionDetection.mockReturnValue(FfiStartOutcome.Started);
    await act(() => result.current.handleRematchActivities());
    expect(result.current.rescanRefusal).toBeNull();
  });

  it('holds the button while detection is held', async () => {
    mockHold = 'cutover';
    expect((await mount()).result.current.isRematchHeld).toBe(true);
    mockHold = null;
    expect((await mount()).result.current.isRematchHeld).toBe(false);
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

  vaultIt('never commits a frame carrying the previous section name', async () => {
    const tree = await render(<Probe section={sectionOf('s_a', 'The Wall')} />);

    // The hook's other state settles on its own schedule, so only what is
    // committed from the move onwards says anything about the name.
    committed.length = 0;
    await tree.rerender(<Probe section={sectionOf('s_b', 'River Loop')} />);

    expect(committed.length).toBeGreaterThan(0);
    expect(committed).not.toContain('The Wall');
  });

  vaultIt('shows no name at all for a first section that was never named', async () => {
    const tree = await render(<Probe section={sectionOf('s_a')} />);

    expect(tree.getByTestId('name').props.children).toBe('none');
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

  describe('section haptics', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    });

    vaultIt.each(['', '   '])('clears a name when the input is %j', async (name) => {
      mockRenameSection.mockResolvedValueOnce(undefined);
      const hook = await mount();
      await act(async () => {
        hook.result.current.handleSaveName(name);
      });
      expect(mockRenameSection).toHaveBeenCalledWith('s1', '');
      expect(hook.result.current.customName).toBeNull();
      expect(haptics.success).toHaveBeenCalledTimes(1);
    });

    vaultIt('fires one success when a name passes its checks', async () => {
      mockRenameSection.mockResolvedValueOnce(undefined);
      const hook = await mount();
      await act(async () => {
        hook.result.current.handleSaveName('New climb');
      });
      expect(mockRenameSection).toHaveBeenCalledWith('s1', 'New climb');
      expect(haptics.success).toHaveBeenCalledTimes(1);
    });

    async function confirmButtons(): Promise<AlertButton[]> {
      const hook = await mount();
      await act(() => hook.result.current.handleDeleteSection());
      return (Alert.alert as jest.Mock).mock.calls[0][2] as AlertButton[];
    }

    vaultIt('fires nothing when the delete confirm is cancelled', async () => {
      const cancel = (await confirmButtons()).find((b) => b.style === 'cancel');
      cancel?.onPress?.();
      expect(haptics.medium).not.toHaveBeenCalled();
      expect(mockRemoveSection).not.toHaveBeenCalled();
    });

    vaultIt('fires one medium impact when the delete is accepted', async () => {
      mockRemoveSection.mockResolvedValueOnce(undefined);
      const destructive = (await confirmButtons()).find((b) => b.style === 'destructive');
      await act(async () => {
        await destructive?.onPress?.();
      });
      expect(haptics.medium).toHaveBeenCalledTimes(1);
      expect(mockRemoveSection).toHaveBeenCalledWith('s1');
    });
  });
});
