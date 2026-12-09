import type { useExportRecordBackup } from '@/features/settings/hooks/exportIndex';

type Result = ReturnType<typeof useExportRecordBackup>;

/**
 * What the record backup export hook hands a component, with every field it returns. A case
 * names only the fields it is about. A field added to the hook fails the type check here, once,
 * rather than crashing the suites whose literal lacks it.
 */
export function exportRecordBackupResult(overrides: Partial<Result> = {}): Result {
  return {
    exportRecordBackup: jest.fn(),
    cancel: jest.fn(),
    cancelled: false,
    exporting: false,
    stillRunning: false,
    unreadableOriginals: [],
    ...overrides,
  };
}
