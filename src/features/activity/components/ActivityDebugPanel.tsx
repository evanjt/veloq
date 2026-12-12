import React from 'react';
import { DebugInfoPanel } from '@/shared/ui/debug/DebugInfoPanel';
import { DebugWarningBanner } from '@/shared/ui/debug/DebugWarningBanner';
import {
  ffiTimingWarnings,
  summariseFfiTimings,
  type FfiTimingSample,
  type FfiTimingWarning,
} from '@/shared/debug/ffiTimings';
import { ABSENT } from '@/shared/format/absent';
import type { ActivityStreams as StreamsData } from '@/types';

/** A polyline longer than this reads as slow to draw on the activity page. */
const GPS_POINTS_WARN = 2000;

interface ActivityDebugPanelProps {
  activityId: string;
  sportType: string | null | undefined;
  streams: StreamsData | undefined;
  engineSectionCount: number;
  customSectionCount: number;
  isDark: boolean;
  /** The FFI calls the activity page made since it mounted. */
  pageMetrics: readonly FfiTimingSample[];
}

export function ActivityDebugPanel({
  activityId,
  sportType,
  streams,
  engineSectionCount,
  customSectionCount,
  isDark,
  pageMetrics,
}: ActivityDebugPanelProps) {
  const ffiEntries = summariseFfiTimings(pageMetrics);
  const gpsPoints = streams?.latlng ? streams.latlng.length / 2 : 0;
  const warnings: FfiTimingWarning[] = [];
  if (gpsPoints > GPS_POINTS_WARN) {
    warnings.push({ level: 'warn', message: `Polyline points: ${gpsPoints}` });
  }
  warnings.push(...ffiTimingWarnings(ffiEntries));
  return (
    <>
      {warnings.length > 0 && <DebugWarningBanner warnings={warnings} />}
      <DebugInfoPanel
        isDark={isDark}
        entries={[
          {
            label: 'Activity ID',
            value: activityId?.slice(0, 24) ?? ABSENT,
          },
          { label: 'Sport', value: sportType ?? ABSENT },
          {
            label: 'GPS Points',
            value: streams?.latlng ? String(gpsPoints) : ABSENT,
          },
          {
            label: 'HR Samples',
            value: streams?.heartrate ? String(streams.heartrate.length) : ABSENT,
          },
          {
            label: 'Power Samples',
            value: streams?.watts ? String(streams.watts.length) : ABSENT,
          },
          {
            label: 'Cadence Samples',
            value: streams?.cadence ? String(streams.cadence.length) : ABSENT,
          },
          {
            label: 'Sections Matched',
            value: String(engineSectionCount),
          },
          {
            label: 'Custom Sections',
            value: String(customSectionCount),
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
