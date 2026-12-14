import { useCallback, useEffect, useState } from 'react';
import { getSetting, setSetting } from '@/shared/storage';
import { queryClient } from '@/shared/query/QueryProvider';
import { formDisplayChanged } from '@/features/wellness';
import { scheduleWidgetSnapshot } from '@/features/home/lib/widgetBridge';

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

  const choose = useCallback(async (next: boolean) => {
    setValue(next);
    await setSetting(USE_COMPUTED_FIGURES_KEY, next ? '1' : '0');
    formDisplayChanged();
    await queryClient.invalidateQueries();
    scheduleWidgetSnapshot();
  }, []);

  return [value, choose];
}
