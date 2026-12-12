import React from 'react';
import { DebugInfoPanel } from '@/shared/ui/debug/DebugInfoPanel';
import { DebugWarningBanner } from '@/shared/ui/debug/DebugWarningBanner';
import { ffiTimingWarnings, summariseFfiTimings } from '@/shared/debug/ffiTimings';
import type { FfiTimingWarning } from '@/shared/debug/ffiTimings';
import { formatRelativeDate } from '@/shared/format/format';
import type { FrequentSection } from '@/types';
import { ABSENT } from '@/shared/format/absent';

interface FFITimerEntry {
  name: string;
  durationMs: number;
  timestamp: number;
}

interface SectionDebugPanelProps {
  section: FrequentSection;
  pageMetrics: FFITimerEntry[];
  isDark: boolean;
}

/**
 * The detector's per-point pass count, as a count and a spread. A section cut
 * before the field existed carries an empty array, which is not the same claim
 * as every point being seen zero times, so it reads as nothing at all.
 */
function formatDensity(pointDensity: number[] | undefined): string {
  if (!pointDensity || pointDensity.length === 0) return ABSENT;
  const sorted = [...pointDensity].sort((a, b) => a - b);
  const median = sorted[Math.floor((sorted.length - 1) / 2)];
  const unit = sorted.length === 1 ? 'pt' : 'pts';
  return `${sorted.length} ${unit}, ${sorted[0]}-${sorted[sorted.length - 1]}, med ${median}`;
}

/** A measured value, or null for absent, NaN and infinity alike. */
function finite(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function SectionDebugPanel({ section, pageMetrics, isDark }: SectionDebugPanelProps) {
  const ffiEntries = summariseFfiTimings(pageMetrics);
  const warnings: FfiTimingWarning[] = [];
  const actCount = section.activityIds.length;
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
  if (section.polyline.length > 2000)
    warnings.push({
      level: 'warn',
      message: `${section.polyline.length} polyline points (>2000)`,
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
            value: section.id.length > 20 ? section.id.slice(0, 20) + '...' : section.id,
          },
          { label: 'Type', value: section.sectionType },
          {
            label: 'Stability',
            value: finite(section.stability)?.toFixed(3) ?? ABSENT,
          },
          {
            label: 'Version',
            value: section.version != null ? String(section.version) : ABSENT,
          },
          {
            label: 'Updated',
            value: section.updatedAt ? formatRelativeDate(section.updatedAt) : ABSENT,
          },
          {
            label: 'Created',
            value: section.createdAt ? formatRelativeDate(section.createdAt) : ABSENT,
          },
          {
            label: 'Confidence',
            value: finite(section.confidence)?.toFixed(2) ?? ABSENT,
          },
          {
            label: 'Observations',
            value: section.observationCount != null ? String(section.observationCount) : ABSENT,
          },
          {
            label: 'Avg Spread',
            value: finite(section.averageSpread)?.toFixed(1).concat('m') ?? ABSENT,
          },
          {
            label: 'Reference',
            value: section.representativeActivityId
              ? section.representativeActivityId.slice(0, 20) + '...'
              : ABSENT,
          },
          {
            label: 'User Defined',
            value: section.isUserDefined ? 'Yes' : 'No',
          },
          { label: 'Activities', value: String(actCount) },
          {
            label: 'Points',
            value: String(section.polyline.length),
          },
          {
            label: 'Density',
            value: formatDensity(section.pointDensity),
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
