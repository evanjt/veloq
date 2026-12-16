import { useCallback, useEffect, useState } from 'react';
import { getSetting, setSetting } from '@/shared/storage';
import { showWhileStoring } from '@/shared/storage/showWhileStoring';
import { queryClient } from '@/shared/query/QueryProvider';
import { formDisplayChanged } from '@/features/wellness/light';
import { scheduleWidgetSnapshot } from '@/features/home/light';

/** The engine setting that shows Veloq's own fitness, fatigue and form figures; on unless `0`. */
const USE_COMPUTED_FIGURES_KEY = 'veloq-use-computed-figures';

/**
 * Whether Veloq's own fitness figures are shown, as the engine stores it. A change
 * re-reads what draws them and rebuilds the widget snapshot.
 */
export function useComputedFigures(): [boolean, (value: boolean) => Promise<void>] {
  const [value, setValue] = useState(true);

  useEffect(() => {
    let live = true;
    void getSetting(USE_COMPUTED_FIGURES_KEY).then((stored) => {
      if (live) setValue(stored !== '0');
    });
    return () => {
      live = false;
    };
  }, []);

  const choose = useCallback(
    async (next: boolean) => {
      const stored = await showWhileStoring(
        () => setValue(next),
        () => setSetting(USE_COMPUTED_FIGURES_KEY, next ? '1' : '0'),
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
