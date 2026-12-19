/**
 * The `VeloqImport` native module for suites that drive an import from a pick: the service's hold
 * and the copy of the pick into the staging directory. The preset answers a module it has no mock
 * of from the installed modules, so the stand-in is put there for the suite and taken out after.
 *
 *   const native = installImportModule();
 *   expect(native.stage).toHaveBeenCalled();
 */

import type { StageProgress, StageSource } from '@/shared/native/importService';

type ExpoGlobal = { expo?: { modules?: Record<string, unknown> } };

const importModule = {
  keepRunning: jest.fn((_texts: object, _preparing: boolean) => true),
  releasePreparing: jest.fn(),
  stage: jest.fn(async (_sources: StageSource[], _dir: string): Promise<void> => undefined),
  stageProgress: jest.fn((): StageProgress | null => null),
  cancelStage: jest.fn(),
};

/** Install the stand-in for the suite: each test starts with a copy that ends at once. */
export function installImportModule(): typeof importModule {
  beforeAll(() => {
    const host = globalThis as ExpoGlobal;
    host.expo = { ...host.expo, modules: { ...host.expo?.modules, VeloqImport: importModule } };
  });
  afterAll(() => {
    delete (globalThis as ExpoGlobal).expo?.modules?.VeloqImport;
  });
  beforeEach(() => {
    for (const fn of Object.values(importModule)) fn.mockReset();
    importModule.keepRunning.mockImplementation(() => true);
    importModule.stage.mockImplementation(async () => undefined);
    importModule.stageProgress.mockImplementation(() => null);
  });
  return importModule;
}

/** The staging directory and the sources the pick was copied from, as the module was asked. */
export function stagedPick(call = 0): { dir: string; sources: StageSource[] } {
  const [sources, dir] = importModule.stage.mock.calls[call]!;
  return { dir, sources };
}
