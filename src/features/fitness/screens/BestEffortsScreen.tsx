import React, { useMemo, useState } from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import { Text } from 'react-native-paper';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  BodyNotDownloaded,
  Card,
  EmptyState,
  ErrorState,
  FitText,
  PeriodPicker,
  ScreenSafeAreaView,
  useScrollEndInset,
  Txt,
} from '@/shared/ui';
import { textStyle } from '@/shared/ui/Txt';
import { Icon } from '@/shared/ui/Icon';
import { ValueRow, ValueRowsSkeleton } from '@/shared/ui/ValueRow';
import { ValueRowGroup } from '@/shared/ui/ValueRowGroup';
import { periodRangeDays, type Period } from '@/shared/app/period';
import {
  BEST_EFFORTS_PERIODS,
  bestEffortsDays,
  bestEffortsPeriodFromParam,
  bestEffortsOf,
  newBestSectionsOf,
  wallClockNowMs,
  climbBestsOf,
  climbStatusOf,
  useBestEfforts,
  type BestEffort,
  type BestEffortsCurve,
  type ClimbBest,
  type ClimbStatus,
} from '@/features/stats';
import { useBestEffortsVisit } from '@/features/fitness';
import { ExperimentalOnly, useSurfaceShown } from '@/features/settings';
import { useTheme } from '@/shared/app';
import {
  BEST_EFFORT_ROW_COUNT,
  ClimbingBestRows,
  ClimbingStatusNote,
  bestEffortDisplay,
  bestEffortRows,
  PRIMARY_SPORT_FAMILY,
  PRIMARY_SPORT_ENGINE_TYPE,
  type PrimarySport,
} from '@/features/fitness';
import { colors, darkColors, iconSize, layout, spacing, themePalette, typography } from '@/theme';
import { SPORT_FAMILY_ICONS } from '@/shared/activity/sportFamilyIcons';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const SPORTS: PrimarySport[] = ['Cycling', 'Running', 'Swimming'];
const CLIMBING_SPORTS: PrimarySport[] = ['Cycling', 'Running'];
const NEW_SECTION_KEYS = {
  power: 'bestEffortsScreen.powerBests',
  running: 'filters.running',
  swimming: 'filters.swimming',
  climbing: 'bestEffortsScreen.climbingBests',
} as const;
const SHOWN = ['Ride', 'Run', 'Swim'] as const;

function sportIcon(sport: PrimarySport): keyof typeof MaterialCommunityIcons.glyphMap {
  return SPORT_FAMILY_ICONS[PRIMARY_SPORT_FAMILY[sport]];
}

interface SportSectionProps {
  sport: PrimarySport;
  efforts: BestEffort[];
  /** The curve behind the efforts, which says whether no values means none were fetched. */
  curve: BestEffortsCurve | undefined;
  isLoading: boolean;
  isDark: boolean;
}

function SportSection({ sport, efforts, curve, isLoading, isDark }: SportSectionProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  // The values are text, so they take the primary ink; the family shows in the header glyph.
  const sportColor = sportMarkColour(PRIMARY_SPORT_FAMILY[sport], isDark);
  const valueInk = themePalette(isDark).textPrimary;
  const read = bestEffortRows(efforts);
  const hasAnyValue = read.rows.length > 0;
  const notFetched = curve !== undefined && !curve.fetched;

  const sectionTitle =
    sport === 'Cycling'
      ? t('bestEffortsScreen.powerBests')
      : sport === 'Running'
        ? t('filters.running')
        : t('filters.swimming');

  return (
    <View style={styles.frame} testID={`best-efforts-section-${sport}`}>
      <Card variant="flat">
        <View style={styles.cardHeader}>
          <Icon
            name={sportIcon(sport)}
            size={iconSize.md}
            color={sportColor}
            style={styles.cardHeaderIcon}
          />
          <Txt role="bodyBold" accessibilityRole="header">
            {sectionTitle}
          </Txt>
        </View>

        {isLoading || (notFetched && curve.status === 'waiting') ? (
          <ValueRowsSkeleton
            testID="best-effort-rows-skeleton"
            rows={BEST_EFFORT_ROW_COUNT[sport]}
          />
        ) : notFetched ? (
          <BodyNotDownloaded
            testID={`best-efforts-not-downloaded-${sport}`}
            style={styles.notDownloaded}
            textStyle={textStyle('caption', 'secondary', isDark)}
            message={t('statsScreen.curveNotDownloaded')}
            status={curve.status}
            onRetry={curve.retry}
          />
        ) : !hasAnyValue ? (
          <EmptyState variant="inline" title={t('statsScreen.noEffortData')} />
        ) : (
          <>
            {read.notDownloaded > 0 ? (
              <Txt
                role="caption"
                tone="secondary"
                style={styles.cardCaption}
                testID={`best-efforts-activities-not-downloaded-${sport}`}
              >
                {t('bestEffortsScreen.activitiesNotDownloaded', { count: read.notDownloaded })}
              </Txt>
            ) : null}
            <ValueRowGroup>
              {read.rows.map((effort, index) => {
                const display = bestEffortDisplay(
                  effort,
                  sport,
                  t('units.watts'),
                  t('units.wattsPerKg'),
                  isMetric
                );
                const isLast = index === read.rows.length - 1;

                return (
                  <ValueRow
                    key={effort.checkpoint}
                    testID={`best-efforts-row-${sport}-${effort.checkpoint}`}
                    label={effort.label}
                    value={display.lead}
                    secondary={display.secondary}
                    valueColor={valueInk}
                    isLast={isLast}
                    isNew={effort.isNew}
                    activity={
                      effort.activity && effort.activityId
                        ? {
                            id: effort.activityId,
                            ...effort.activity,
                            dateTone: effort.isNew ? 'record' : undefined,
                          }
                        : undefined
                    }
                  />
                );
              })}
            </ValueRowGroup>
            {read.missingLabels.length > 0 ? (
              <Txt
                role="caption"
                tone="secondary"
                style={styles.cardCaption}
                testID={`best-efforts-no-effort-${sport}`}
              >
                {t('bestEffortsScreen.noEffortYet', { labels: read.missingLabels.join(', ') })}
              </Txt>
            ) : null}
          </>
        )}
      </Card>
    </View>
  );
}

interface ClimbingSectionProps {
  sport: PrimarySport;
  bests: ClimbBest[];
  status: ClimbStatus;
  isLoading: boolean;
  isDark: boolean;
}

function ClimbingSection({ sport, bests, status, isLoading, isDark }: ClimbingSectionProps) {
  const { t } = useTranslation();
  const hasAnyValue = bests.some((b) => b.vam !== null || b.wattsPerKg !== null);
  const hasNote = status.owed > 0 || status.sourceExcluded > 0;

  return (
    <View style={styles.frame} testID={`best-efforts-climbing-${sport}`}>
      <Card variant="flat">
        <View style={styles.cardHeader}>
          <Icon
            name={sportIcon(sport)}
            size={iconSize.md}
            color={sportMarkColour(PRIMARY_SPORT_FAMILY[sport], isDark)}
            style={styles.cardHeaderIcon}
          />
          <Txt role="bodyBold" accessibilityRole="header">
            {t('bestEffortsScreen.climbingBests')}
          </Txt>
        </View>

        {isLoading ? (
          <ValueRowsSkeleton
            testID="best-effort-rows-skeleton"
            rows={BEST_EFFORT_ROW_COUNT.climbing}
          />
        ) : !hasAnyValue && !hasNote ? (
          <EmptyState variant="inline" title={t('statsScreen.noEffortData')} />
        ) : (
          <>
            {hasAnyValue ? <ClimbingBestRows bests={bests} /> : null}
            <ClimbingStatusNote status={status} />
          </>
        )}
      </Card>
    </View>
  );
}

function BestEffortsScreenContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const scrollEndInset = useScrollEndInset({ insetTaken: true });
  // A link from a screen that showed a window opens on that window, so the
  // bests here answer the question the athlete tapped through with.
  const params = useLocalSearchParams<{ period?: string }>();
  const [period, setPeriod] = useState<Period>(() => bestEffortsPeriodFromParam(params.period));

  useBestEffortsVisit();
  const days = bestEffortsDays(period);
  const { data, isLoading, error, refetch, curves } = useBestEfforts(days, SHOWN);
  // Every read of the visit names the same periods, so the chips keep their shine while the next
  // period's read is still loading.
  const [lastNewPeriods, setLastNewPeriods] = useState<readonly number[]>([]);
  const readNewPeriods = data?.newPeriods;
  if (readNewPeriods !== undefined && readNewPeriods.join(',') !== lastNewPeriods.join(',')) {
    setLastNewPeriods(readNewPeriods);
  }
  const newPeriods = readNewPeriods ?? lastNewPeriods;
  const highlighted = new Set(
    BEST_EFFORTS_PERIODS.filter((option) => newPeriods.includes(periodRangeDays(option.id))).map(
      (option) => option.id
    )
  );
  // A new best's date line is the time since its start, read against the clock
  // when the rows are built.
  const [now] = useState(wallClockNowMs);
  const climbingShown = useSurfaceShown()({ experimental: 'climbingBests' });
  const newSections = newBestSectionsOf(data, climbingShown);
  const newLine =
    newSections.length === 0
      ? t('bestEffortsScreen.nothingNew')
      : t('bestEffortsScreen.newSince', {
          count: newSections.length,
          sections: newSections.map((section) => t(NEW_SECTION_KEYS[section])).join(', '),
        });
  // The sports the library has held, remembered across a period change so the cards keep their
  // place while the next read loads. Until the first read answers, every card shows its skeleton.
  const [lastHeld, setLastHeld] = useState<{
    sports: readonly string[];
    climbing: readonly string[];
  } | null>(null);
  const readHeld =
    data === undefined || data === null
      ? null
      : {
          sports: data.sports.filter((s) => s.held).map((s) => s.sport),
          climbing: data.climbing.map((c) => c.sport),
        };
  if (
    readHeld !== null &&
    (lastHeld === null ||
      readHeld.sports.join(',') !== lastHeld.sports.join(',') ||
      readHeld.climbing.join(',') !== lastHeld.climbing.join(','))
  ) {
    setLastHeld(readHeld);
  }
  const heldNow = readHeld ?? lastHeld;
  const heldSports = heldNow
    ? SPORTS.filter((sport) => heldNow.sports.includes(PRIMARY_SPORT_ENGINE_TYPE[sport]))
    : SPORTS;
  const heldClimbing = heldNow
    ? CLIMBING_SPORTS.filter((sport) => heldNow.climbing.includes(PRIMARY_SPORT_ENGINE_TYPE[sport]))
    : CLIMBING_SPORTS;
  const nothingHeld = heldNow !== null && heldSports.length === 0 && heldClimbing.length === 0;
  const effortsBySport = useMemo(
    () => new Map(SPORTS.map((sport) => [sport, bestEffortsOf(data, sport, t, now)])),
    [data, t, now]
  );

  const climbingBySport = useMemo(
    () => new Map(CLIMBING_SPORTS.map((sport) => [sport, climbBestsOf(data, sport, now)])),
    [data, now]
  );

  const climbStatusBySport = useMemo(
    () => new Map(CLIMBING_SPORTS.map((sport) => [sport, climbStatusOf(data, sport)])),
    [data]
  );

  return (
    <ScreenSafeAreaView testID="best-efforts-screen">
      <View style={styles.rangeToggleContainer} testID="best-efforts-range-toggle">
        <PeriodPicker
          testID="best-efforts-range"
          value={period}
          options={BEST_EFFORTS_PERIODS}
          highlighted={highlighted}
          onChange={setPeriod}
        />
      </View>

      <FitText
        style={[textStyle('caption', 'secondary', isDark), styles.newLine]}
        testID="best-efforts-new-line"
      >
        {newLine}
      </FitText>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: spacing.xl + scrollEndInset },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {period === 'all' ? (
          <Text style={[styles.subtitle, isDark && styles.subtitleDark]}>
            {t('bestEffortsScreen.allTimeSubtitle')}
          </Text>
        ) : null}

        {error != null ? (
          <ErrorState
            variant="inline"
            error={error}
            onRetry={() => void refetch()}
            testID="best-efforts-read-failed"
          />
        ) : (
          <>
            {nothingHeld ? (
              <EmptyState
                variant="inline"
                title={t('statsScreen.noEffortData')}
                testID="best-efforts-nothing-held"
              />
            ) : null}
            {heldSports.map((sport) => (
              <SportSection
                key={sport}
                sport={sport}
                efforts={effortsBySport.get(sport) ?? []}
                curve={curves[PRIMARY_SPORT_ENGINE_TYPE[sport]]}
                isLoading={isLoading}
                isDark={isDark}
              />
            ))}

            {heldClimbing.map((sport) => (
              <ExperimentalOnly key={sport} feature="climbingBests">
                <ClimbingSection
                  sport={sport}
                  bests={climbingBySport.get(sport) ?? []}
                  status={climbStatusBySport.get(sport) ?? { owed: 0, sourceExcluded: 0 }}
                  isLoading={isLoading}
                  isDark={isDark}
                />
              </ExperimentalOnly>
            ))}
          </>
        )}
      </ScrollView>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  rangeToggleContainer: {
    marginHorizontal: layout.screenPadding,
    marginBottom: spacing.md,
  },
  newLine: {
    marginHorizontal: layout.screenPadding,
    marginBottom: spacing.sm,
  },
  scrollContent: {
    paddingHorizontal: layout.screenPadding,
  },
  subtitle: {
    ...typography.caption,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  subtitleDark: {
    color: darkColors.textSecondary,
  },
  frame: {
    marginBottom: spacing.md,
  },
  cardCaption: {
    marginVertical: spacing.sm,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  cardHeaderIcon: {
    marginRight: spacing.sm,
  },
  notDownloaded: {
    padding: spacing.md,
    alignItems: 'center',
  },
});

export const BestEffortsScreen = withScreenBoundary(BestEffortsScreenContent, 'BestEfforts');
