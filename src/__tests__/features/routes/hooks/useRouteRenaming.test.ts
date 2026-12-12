/**
 * Scenario: renaming a route to a name another route is shown under.
 * Expected behaviour: the engine refuses it, and the save reports the reason
 * so the rename sheet stays open with what was typed. The hook seeds its name
 * from the route's own shown name and reads no other route's. An emptied name
 * clears the typed name so the route's automatic name comes back.
 */

import { act, renderHook } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { useRouteRenaming } from '@/features/routes/hooks/useRouteRenaming';
import * as haptics from '@/shared/ui/haptics';
import { getEngine } from '@/shared/native/engine';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});
jest.mock('@/shared/ui/haptics', () => ({
  selection: jest.fn(),
  light: jest.fn(),
  medium: jest.fn(),
  success: jest.fn(),
}));

const getGroupSummaries = jest.fn();
const setRouteName = jest.fn();

const t = ((key: string) => key) as never;

/** The refusal the engine raises for a name another route is shown under. */
function nameTaken(_name: string): Error {
  return Object.assign(new Error('VeloqError.RouteNameTaken'), { tag: 'RouteNameTaken' });
}

beforeEach(() => {
  jest.clearAllMocks();
  setRouteName.mockReset();
  getGroupSummaries.mockImplementation(() => {
    throw new Error('the rename path must not read group summaries');
  });
  (getEngine as jest.Mock).mockReturnValue({
    getGroupSummaries,
    setRouteName,
  });
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

async function rename(hook: Awaited<ReturnType<typeof renderHook>>, name: string) {
  const api = hook.result.current as ReturnType<typeof useRouteRenaming>;
  let outcome: Awaited<ReturnType<typeof api.saveName>> | undefined;
  await act(async () => {
    outcome = await api.saveName(name);
  });
  return outcome!;
}

it('saves a name no other route holds', async () => {
  const hook = await renderHook(() => useRouteRenaming('route-1', 'Old', t));
  const outcome = await rename(hook, 'Hill Climb');

  expect(outcome).toEqual({ saved: true });
  expect(setRouteName).toHaveBeenCalledWith('route-1', 'Hill Climb');
  expect(hook.result.current.customName).toBe('Hill Climb');
  expect(Alert.alert).not.toHaveBeenCalled();
});

it('keeps the shown name and alerts when the engine refuses a rename', async () => {
  setRouteName.mockImplementation(() => {
    throw new Error('Storage unavailable');
  });

  const hook = await renderHook(() => useRouteRenaming('route-1', 'Old', t));
  const outcome = await rename(hook, 'Hill Climb');

  expect(outcome).toEqual({ saved: false, reason: null });
  expect(hook.result.current.customName).toBe('Old');
  expect(Alert.alert).toHaveBeenCalledWith(
    'routes.renameFailedTitle',
    'routes.renameFailedMessage',
    undefined,
    expect.objectContaining({ cancelable: true })
  );
  expect(haptics.success).not.toHaveBeenCalled();
});

it('reports the reason and keeps the name when the name is taken', async () => {
  setRouteName.mockImplementation((_id: string, name: string) => {
    throw nameTaken(name);
  });
  const hook = await renderHook(() => useRouteRenaming('route-1', 'Old', t));
  const outcome = await rename(hook, 'River Loop');

  expect(setRouteName).toHaveBeenCalledWith('route-1', 'River Loop');
  expect(outcome).toEqual({ saved: false, reason: 'routes.duplicateNameMessage' });
  expect(hook.result.current.customName).toBe('Old');
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(haptics.success).not.toHaveBeenCalled();
});

it('trims the name it writes', async () => {
  const hook = await renderHook(() => useRouteRenaming('route-1', 'Old', t));
  await rename(hook, '  River Loop  ');

  expect(setRouteName).toHaveBeenCalledWith('route-1', 'River Loop');
});

it('seeds the shown name once the detail read arrives', async () => {
  const hook = await renderHook(
    ({ shown }: { shown: string | undefined }) => useRouteRenaming('route-1', shown, t),
    { initialProps: { shown: undefined as string | undefined } }
  );
  expect(hook.result.current.customName).toBeNull();

  await hook.rerender({ shown: 'River Loop' });
  expect(hook.result.current.customName).toBe('River Loop');
});

it.each(['', '   '])(
  'clears the typed name so the automatic name comes back when the name is %j',
  async (name) => {
    const hook = await renderHook(() => useRouteRenaming('route-1', 'River Loop', t));
    await rename(hook, name);

    expect(setRouteName).toHaveBeenCalledWith('route-1', '');
    expect(hook.result.current.customName).toBeNull();
    expect(Alert.alert).not.toHaveBeenCalled();
  }
);

vaultIt('saves when the route has no shown name yet', async () => {
  const hook = await renderHook(() => useRouteRenaming('route-1', undefined, t));
  await rename(hook, 'First');

  expect(setRouteName).toHaveBeenCalledWith('route-1', 'First');
});

describe('route rename haptics', () => {
  vaultIt('fires one success when a new name is saved', async () => {
    const hook = await renderHook(() => useRouteRenaming('route-1', 'Old', t));
    await rename(hook, 'Hill Climb');
    expect(haptics.success).toHaveBeenCalledTimes(1);
  });

  vaultIt('fires one success when the typed name is cleared', async () => {
    const hook = await renderHook(() => useRouteRenaming('route-1', 'Old', t));
    await rename(hook, '   ');
    expect(haptics.success).toHaveBeenCalledTimes(1);
  });

  vaultIt('fires nothing for a duplicate name', async () => {
    setRouteName.mockImplementation((_id: string, name: string) => {
      throw nameTaken(name);
    });
    const hook = await renderHook(() => useRouteRenaming('route-1', 'Old', t));
    await rename(hook, 'River Loop');
    expect(haptics.success).not.toHaveBeenCalled();
  });
});
