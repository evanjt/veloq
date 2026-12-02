// The zoom controls at a chart's top right and the one-line hint that dragging
// zooms. The hint stays until the athlete first brushes a chart.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '../ui';

const HINT_KEY = 'veloq.chartHintDismissed';

function hintDismissed(): boolean {
  try {
    return globalThis.localStorage?.getItem(HINT_KEY) === '1';
  } catch {
    return false;
  }
}

/** Whether to show the brush hint, and the call that retires it for good. */
export function useBrushHint(): [boolean, () => void] {
  const [shown, setShown] = useState(() => !hintDismissed());
  const dismiss = () => {
    setShown(false);
    try {
      globalThis.localStorage?.setItem(HINT_KEY, '1');
    } catch {
      // Storage is unavailable; the hint comes back next visit.
    }
  };
  return [shown, dismiss];
}

export type ChartToolbarProps = {
  zoomed: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
  resetLabel?: string | undefined;
  hint: boolean;
};

export function ChartToolbar(props: ChartToolbarProps) {
  const { t } = useTranslation();
  return (
    <div className="chart-toolbar">
      {props.hint && !props.zoomed ? (
        <span className="chart-hint">{t('connectPage.chart.hint')}</span>
      ) : null}
      <Button size="sm" variant="ghost" onClick={props.onZoomIn}>
        {t('connectPage.chart.zoomIn')}
      </Button>
      <Button size="sm" variant="ghost" onClick={props.onZoomOut} disabled={!props.zoomed}>
        {t('connectPage.chart.zoomOut')}
      </Button>
      {props.zoomed ? (
        <Button size="sm" variant="ghost" onClick={props.onReset}>
          {props.resetLabel ?? t('connectPage.chart.reset')}
        </Button>
      ) : null}
    </div>
  );
}
