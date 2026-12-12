import React from 'react';
import { View } from 'react-native';
import type { RangeCoverage } from 'veloqrs';
import { ErrorState } from '@/shared/ui';
import type { EngineBodyStatus } from '@/shared/native/engineBodies';
import { CurveEmptyState } from './CurveEmptyState';
import { CurveLoadingPlaceholder } from './CurveLoadingPlaceholder';

/** What a curve query reports, as `useStoredCurve` returns it. */
interface CurveQueryState {
  isLoading: boolean;
  error: unknown;
  coverage: RangeCoverage;
  bodyStatus: EngineBodyStatus;
  retryBody: () => void;
  refetch: () => unknown;
}

/** The state that stands in for a curve's plot. */
type CurveState = 'loading' | 'failed' | 'empty';

/**
 * Which state stands in for the plot, or null when the chart has points to draw.
 * A body still on its way with no points reads as loading, not as an empty range.
 */
export function curveStateOf(
  query: Pick<CurveQueryState, 'isLoading' | 'error' | 'bodyStatus'>,
  hasPoints: boolean
): CurveState | null {
  if (query.isLoading || (query.bodyStatus === 'waiting' && !hasPoints)) return 'loading';
  if (query.error) return 'failed';
  if (!hasPoints) return 'empty';
  return null;
}

interface CurveStatesProps {
  state: CurveState;
  query: CurveQueryState;
  plotHeight: number;
  /** Prefix of the chart's test ids, as in `power-curve`. */
  testIDPrefix: string;
  /** Shown once the range is known to hold no curve. */
  emptyTitle: string;
}

/** The loading, error or empty view a curve chart shows in place of its plot. */
export function CurveStates({
  state,
  query,
  plotHeight,
  testIDPrefix,
  emptyTitle,
}: CurveStatesProps) {
  if (state === 'loading') {
    return (
      <View testID={`${testIDPrefix}-loading`}>
        <CurveLoadingPlaceholder plotHeight={plotHeight} />
      </View>
    );
  }
  if (state === 'failed') {
    return (
      <View style={{ minHeight: plotHeight }}>
        <ErrorState
          variant="inline"
          error={query.error}
          onRetry={() => void query.refetch()}
          testID={`${testIDPrefix}-failed`}
        />
      </View>
    );
  }
  return (
    <View>
      <CurveEmptyState
        coverage={query.coverage}
        bodyStatus={query.bodyStatus}
        onRetry={query.retryBody}
        testIDPrefix={testIDPrefix}
        emptyTitle={emptyTitle}
      />
    </View>
  );
}
