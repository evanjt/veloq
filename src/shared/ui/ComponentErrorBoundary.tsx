import React, { Component, ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { colors, darkColors, typography, spacing } from '@/theme';
import { useTheme } from '@/shared/app';
import { Button } from './Button';
import { Card } from './Card';
import { StatusLine } from './StatusLine';
import { useTranslation } from 'react-i18next';
import { recordBoundaryCrash } from '@/shared/debug/boundaryCrash';

/** The parts of a screen a fallback can name, each a key under `errorState.part`. */
type ErrorStatePart =
  | 'map'
  | 'map3d'
  | 'terrainSnapshots'
  | 'routePerformance'
  | 'hrZonesChart'
  | 'powerZonesChart'
  | 'activityStats'
  | 'activityMap'
  | 'muscleGroups'
  | 'chart';

/** A part with no name of its own: the fallback reads as a chart that cannot be shown. */
const PART_KEY = {
  map: 'errorState.part.map',
  map3d: 'errorState.part.map3d',
  terrainSnapshots: 'errorState.part.terrainSnapshots',
  routePerformance: 'errorState.part.routePerformance',
  hrZonesChart: 'errorState.part.hrZonesChart',
  powerZonesChart: 'errorState.part.powerZonesChart',
  activityStats: 'errorState.part.activityStats',
  activityMap: 'errorState.part.activityMap',
  muscleGroups: 'errorState.part.muscleGroups',
} as const satisfies Record<Exclude<ErrorStatePart, 'chart'>, string>;

interface Props {
  children: ReactNode;
  /** The part the fallback names to the athlete. Without one it reads as a general failure. */
  part?: ErrorStatePart;
  /** The part's name in the crash log, which stays English in every locale. */
  debugName?: string;
  /** Optional minimum height */
  minHeight?: number;
  /** Optional fixed height, for a fallback that stands where a plot of that height was. */
  height?: number;
  /** Custom error handler */
  onError?: (error: Error, errorInfo: React.ErrorInfo) => void;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

/**
 * Generic error boundary for any component.
 * Catches render errors and displays a graceful fallback.
 */
export class ComponentErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    const { debugName, onError } = this.props;
    recordBoundaryCrash(error, errorInfo, { fatal: false, screen: debugName });
    if (__DEV__) {
      console.error(
        `[ComponentErrorBoundary] ${debugName ?? 'Component'} render error:`,
        error,
        errorInfo
      );
    }
    onError?.(error, errorInfo);
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null });
  };

  override render() {
    if (this.state.hasError) {
      const { part, minHeight, height } = this.props;
      return (
        <ErrorFallback
          part={part}
          minHeight={minHeight}
          height={height}
          onRetry={this.handleRetry}
        />
      );
    }

    return this.props.children;
  }
}

interface FallbackProps {
  part?: ErrorStatePart | undefined;
  minHeight?: number | undefined;
  height?: number | undefined;
  onRetry: () => void;
}

/**
 * Retry remounts the part, which is the whole of what the athlete can do about
 * a render failure, so the hint points at it and never at restarting the app.
 */
function ErrorFallback({ part, minHeight, height, onRetry }: FallbackProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();

  const title =
    part === 'chart'
      ? t('errorState.unableToDisplayChart')
      : part
        ? t('errorState.unableToLoad', { part: t(PART_KEY[part]) })
        : t('errorState.defaultTitle');
  const hint = t('errorState.retryHint');

  return (
    <StatusLine
      tone="error"
      message={[title, hint]}
      testID="component-error-fallback"
      style={[
        styles.container,
        minHeight ? { minHeight } : undefined,
        height ? { height } : undefined,
      ]}
    >
      <Card variant="outline" padding="none" style={styles.card}>
        <View style={styles.content}>
          <Text style={[styles.errorText, isDark && styles.errorTextDark]}>{title}</Text>
          <Text style={[styles.hintText, isDark && styles.hintTextDark]}>{hint}</Text>
          <Button
            label={t('common.retry')}
            variant="secondary"
            size="sm"
            onPress={onRetry}
            style={styles.retryButton}
          />
        </View>
      </Card>
    </StatusLine>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  card: {
    flex: 1,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  errorText: {
    ...typography.body,
    color: colors.textPrimary,
    marginBottom: spacing.xs,
    textAlign: 'center',
  },
  errorTextDark: {
    color: darkColors.textPrimary,
  },
  hintText: {
    ...typography.bodySmall,
    color: colors.textSecondary,
    marginBottom: spacing.md,
    textAlign: 'center',
  },
  hintTextDark: {
    color: darkColors.textSecondary,
  },
  retryButton: {
    marginTop: spacing.sm,
  },
});
