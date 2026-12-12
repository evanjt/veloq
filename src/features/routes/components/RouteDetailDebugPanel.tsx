import type { RouteGroup as EngineRouteGroup } from 'veloqrs';

import { formatDistance, formatDuration } from '@/shared/format/format';
import { DebugInfoPanel } from '@/shared/ui/debug/DebugInfoPanel';
import { DebugWarningBanner } from '@/shared/ui/debug/DebugWarningBanner';
import { ffiTimingWarnings, summariseFfiTimings } from '@/shared/debug/ffiTimings';
import type { FfiTimingWarning } from '@/shared/debug/ffiTimings';
import type { RouteHeadline } from '../lib/routeHeadline';
import { ABSENT } from '@/shared/format/absent';

interface FfiMetric {
  name: string;
  durationMs: number;
}

interface RouteDetailDebugPanelProps {
  engineGroup: EngineRouteGroup;
  routeStats: RouteHeadline;
  /** The best attempt's time in seconds for the sport and range on screen. */
  bestTime: number | undefined;
  pageMetrics: FfiMetric[];
  isDark: boolean;
  isMetric: boolean;
}

export function RouteDetailDebugPanel({
  engineGroup,
  routeStats,
  bestTime,
  pageMetrics,
  isDark,
  isMetric,
}: RouteDetailDebugPanelProps) {
  const ffiEntries = summariseFfiTimings(pageMetrics);
  const warnings: FfiTimingWarning[] = [];
  const actCount = engineGroup.activityIds.length;
  if (actCount > 500)
    warnings.push({
      level: 'error',
      message: `${actCount} activities (>500)`,
    });
  else if (actCount > 100)
    warnings.push({
      level: 'warn',
      message: `${actCount} activities (>100)`,
    });
  warnings.push(...ffiTimingWarnings(ffiEntries));
  return (
    <>
      {warnings.length > 0 && <DebugWarningBanner warnings={warnings} />}
      <DebugInfoPanel
        isDark={isDark}
        entries={[
          {
            label: 'ID',
            value:
              engineGroup.groupId.length > 20
                ? engineGroup.groupId.slice(0, 20) + '...'
                : engineGroup.groupId,
          },
          { label: 'Activities', value: String(actCount) },
          {
            label: 'Distance',
            value: routeStats.distance > 0 ? formatDistance(routeStats.distance, isMetric) : ABSENT,
          },
          {
            label: 'Best Time',
            value: bestTime != null ? formatDuration(bestTime) : ABSENT,
          },
          ...[...ffiEntries].map(([name, m]) => ({
            label: name,
            value: `${m.calls}x ${m.totalMs.toFixed(0)}ms`,
          })),
        ]}
      />
    </>
  );
}
