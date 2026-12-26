// Runs a single-file export for a page and reports how it ended. A button that started one is busy
// until it ends, and a menu item, which closes before anything shows, says the file is being
// prepared. Each ending is one toast: the file saved, why nothing was, or the read that failed with
// a way to try again. The bulk export reports its outcome the same way, as a toast.

import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';

import { failedOutcome, type ExportOutcome } from './exportOutcome';
import { useToast } from './ui';

type Task = () => Promise<ExportOutcome>;

const NOTHING = {
  noTrack: 'connectPage.singleExport.noTrack',
  noRows: 'connectPage.singleExport.noRows',
  noTimes: 'connectPage.singleExport.noTimes',
  noFile: 'connectPage.singleExport.noFile',
  trimmedAway: 'connectPage.singleExport.trimmedAway',
} as const satisfies Record<string, ParseKeys>;

export function useSingleExport(): {
  /** The key of the export in flight, or null. */
  busy: string | null;
  /** Runs the export under a key; `preparing` also toasts that the file is being prepared. */
  run: (key: string, task: Task, preparing?: boolean) => Promise<void>;
} {
  const { t } = useTranslation();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  const run = useCallback(
    async (key: string, task: Task, preparing = false): Promise<void> => {
      // Try again repeats the same export, so the attempt is a function of its own.
      const attempt = async (announce: boolean): Promise<void> => {
        setBusy(key);
        if (announce) toast(t('connectPage.singleExport.preparing'));
        const result = await task().catch(failedOutcome);
        setBusy(null);
        if (result.outcome === 'saved') {
          toast(t('connectPage.singleExport.saved', { name: result.filename }));
        } else if (result.outcome === 'failed') {
          toast(t('connectPage.singleExport.failed', { error: result.error }), {
            label: t('connectPage.singleExport.tryAgain'),
            run: () => void attempt(announce),
          });
        } else {
          toast(t(NOTHING[result.outcome]));
        }
      };
      await attempt(preparing);
    },
    [t, toast]
  );

  return { busy, run };
}
