import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { FfiImportClass } from 'veloqrs';
import { ScreenSafeAreaView } from '@/shared/ui';
import { useTheme } from '@/shared/app';
import { ImportEntries, importReasonFromToken, type EntryFilter } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const FILTERS: readonly EntryFilter[] = [
  'new',
  'possibleDuplicates',
  'enhances',
  'held',
  'refused',
];

function whole(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : undefined;
}

function ImportEntriesScreenContent() {
  const { isDark } = useTheme();
  const params = useLocalSearchParams<{
    runId?: string;
    filter?: string;
    year?: string;
    reason?: string;
    kind?: string;
  }>();
  const runId = whole(params.runId);
  const filter = FILTERS.find((name) => name === params.filter);

  return (
    <ScreenSafeAreaView testID="import-entries-screen">
      {runId !== undefined && filter !== undefined ? (
        <ImportEntries
          isDark={isDark}
          runId={runId}
          filter={filter}
          year={whole(params.year)}
          reason={importReasonFromToken(params.reason)}
          refusalKind={whole(params.kind) as FfiImportClass | undefined}
        />
      ) : null}
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(ImportEntriesScreenContent, 'ImportEntries');
