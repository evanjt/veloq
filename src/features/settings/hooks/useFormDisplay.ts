import { useCallback, useEffect, useState } from 'react';
import { getSetting, setSetting } from '@/shared/storage';
import { showWhileStoring } from '@/shared/storage/showWhileStoring';
import { queryClient } from '@/shared/query/QueryProvider';
import { formDisplayChanged } from '@/features/wellness/light';
import { scheduleWidgetSnapshot } from '@/features/home/light';

/** The engine setting that decides how form reads; the engine resolves `auto` against the profile. */
const FORM_DISPLAY_KEY = 'veloq-form-display';

export type FormDisplay = 'auto' | 'absolute' | 'percent';

function parseFormDisplay(stored: string | null): FormDisplay {
  return stored === 'absolute' || stored === 'percent' ? stored : 'auto';
}

/**
 * The athlete's choice of how form reads, as the engine stores it. A change
 * re-reads what draws form, and rebuilds the widget snapshot, whose zones are
 * stored in it.
 */
export function useFormDisplay(): [FormDisplay, (value: FormDisplay) => Promise<void>] {
  const [value, setValue] = useState<FormDisplay>('auto');

  useEffect(() => {
    let live = true;
    void getSetting(FORM_DISPLAY_KEY).then((stored) => {
      if (live) setValue(parseFormDisplay(stored));
    });
    return () => {
      live = false;
    };
  }, []);

  const choose = useCallback(
    async (next: FormDisplay) => {
      const stored = await showWhileStoring(
        () => setValue(next),
        () => setSetting(FORM_DISPLAY_KEY, next),
        () => setValue(value)
      );
      if (!stored) return;
      formDisplayChanged();
      await queryClient.invalidateQueries();
      scheduleWidgetSnapshot();
    },
    [value]
  );

  return [value, choose];
}
