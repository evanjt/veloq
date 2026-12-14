import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { measuresPower } from '@/shared/activity/activityUtils';
import { intervalTypeLabel } from '@/features/activity/lib/intervalTypeLabel';
import { intervalBandToken, intervalIndices } from '../lib/streamLanes';
import { resolveBandColour } from '../lib/streamLaneColours';
import type { ActivityInterval, ActivityType } from '@/types';
import { DataTable, type DataTableRow } from '@/shared/ui/DataTable';
import { intervalColumns } from '@/features/activity/lib/intervalColumns';
import { clearMapSelection } from '@/shared/app/mapSelection';
import { rowIsMarked, useRowPress } from '@/shared/app/rowFocus';
import { useTheme } from '@/shared/app';
import { useMapSheetCard } from '@/shared/app/MapSheetHost';

interface IntervalsTableProps {
  intervals: ActivityInterval[];
  activityType: ActivityType;
  isMetric: boolean;
  /** The table reads the theme itself; kept so callers need not change. */
  isDark?: boolean;
  /** The time stream the map's track is drawn from, which places an interval on the track by its seconds. */
  seconds?: ArrayLike<number> | undefined;
}

export function IntervalsTable({
  intervals,
  activityType,
  isMetric,
  seconds,
}: IntervalsTableProps) {
  const { t } = useTranslation();
  const card = useMapSheetCard();
  const { isDark } = useTheme();
  const { selection, press } = useRowPress();
  const hasPowerZones = measuresPower(activityType);
  const hasHR = useMemo(() => intervals.some((i) => i.averageHeartrate != null), [intervals]);
  const hasPower = useMemo(() => intervals.some((i) => i.averageWatts != null), [intervals]);

  const columns = useMemo(
    () => intervalColumns(activityType, isMetric, { hasHR, hasPower }),
    [activityType, isMetric, hasHR, hasPower]
  );

  const rows: DataTableRow[] = intervals.map((item, index) => {
    const token = intervalBandToken(item, hasPowerZones ? 'power' : 'hr');
    const typeLabel = intervalTypeLabel({
      kind: item.kind,
      zone: item.zone,
      label: item.label,
      zoneColoured: token.kind === 'zone',
    });

    // An interval has no card to open, so a tap on the marked row lets it go.
    // The range is placed on the track as the chart places its band, by the interval's seconds.
    const { startIdx, endIdx } = intervalIndices(
      item,
      seconds ?? [],
      seconds?.length || Number.MAX_SAFE_INTEGER
    );
    const subject = {
      kind: 'interval' as const,
      id: String(item.id),
      range: { start: startIdx, end: endIdx },
    };
    return {
      key: String(item.id),
      testID: `interval-row-${item.id}`,
      cells: [
        { text: `${index + 1} ${typeLabel}`, dot: resolveBandColour(token, isDark) },
        ...columns.map((c) => c.format(item)),
      ],
      selected: rowIsMarked(selection, subject),
      onPress: () =>
        press(subject, () => {
          if (card) clearMapSelection(card.hostKey, card.index);
        }),
    };
  });

  const headers = [
    '',
    ...columns.map((c) => (c.key === 'time' ? t('activity.xAxis.time') : c.header)),
  ];

  // The speed column is the one a narrow width gives up first, before any cell shrinks past its floor.
  const speedAt = columns.findIndex((c) => c.key === 'speed');
  return (
    <DataTable
      columns={headers}
      rows={rows}
      columnWeights={[1.6, ...columns.map(() => 1)]}
      droppableColumns={speedAt < 0 ? undefined : [speedAt + 1]}
    />
  );
}
