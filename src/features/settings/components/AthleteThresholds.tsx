import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useTheme } from '@/shared/app';
import { NavRow, RowGroup, SectionTitle } from '@/shared/ui';
import { navigateTo } from '@/shared/app/navigation';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import { FfiThresholdField, FfiZoneSource, type FfiSportThresholds } from 'veloqrs';
import { useThresholdsScreen } from '../hooks/useThresholdsScreen';
import { useProfileFields } from '../hooks/useProfileFields';
import { connectorOrderShown, readWellnessConnectors } from '../lib/wellnessConnectorOrder';
import { settingsStyles } from './settingsStyles';
import { sourceNamesOf } from '../lib/thresholdEditor';
import { zoneTableCells } from '../lib/zoneEntry';
import { InfoButton } from '@/shared/ui/InfoButton';
import { FigureRow } from './FigureRow';
import { SettingsCard } from './SettingsCard';
import { ProfileSection } from './ProfileSection';

function sportTitle(t: TFunction, sport: string): string {
  if (sport === 'Ride') return t('thresholds.cycling');
  if (sport === 'Run') return t('thresholds.running');
  if (sport === 'Swim') return t('thresholds.swimming');
  return sport;
}

/** The kind of edges a zone list holds, as its testID names it. */
type ZoneKind = 'Power' | 'HeartRate' | 'Pace';

/** One list of zone edges a sport's card shows. */
interface ZoneSpec {
  sport: string;
  kind: ZoneKind;
  upper: number[];
  source: FfiZoneSource;
}

/**
 * The zone lists a sport's card shows, power, heart rate, then pace for a
 * sport judged by it. The engine sends no power zones for a sport measured
 * without power, so no power list is shown for it. Heart rate edges are drawn
 * in beats per minute from the engine's `hrZoneBpm`, whatever their source.
 */
function zonesOf(sport: FfiSportThresholds): ZoneSpec[] {
  const pace = sport.paceZones;
  return [
    ...(sport.powerZones.length > 0
      ? [
          {
            sport: sport.sport,
            kind: 'Power' as const,
            upper: sport.powerZones,
            source: sport.powerZoneSource,
          },
        ]
      : []),
    {
      sport: sport.sport,
      kind: 'HeartRate' as const,
      upper: sport.hrZoneBpm,
      source: sport.hrZones.source,
    },
    ...(pace
      ? [{ sport: sport.sport, kind: 'Pace' as const, upper: pace.upper, source: pace.source }]
      : []),
  ];
}

/** Where a zone list came from, in the words the screen shows beneath its table. */
function zoneCaption(t: TFunction, zone: ZoneSpec): string {
  if (zone.source === FfiZoneSource.SportSettings) return t('thresholds.profileSource.intervals');
  return zone.source === FfiZoneSource.Default ? t('thresholds.zoneSource.default') : '';
}

function ZoneBlock({ zone }: { zone: ZoneSpec }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const label =
    zone.kind === 'Pace'
      ? t('thresholds.zoneEdges.pace')
      : zone.kind === 'Power'
        ? t('thresholds.zoneEdges.power')
        : t('thresholds.zoneEdges.hr');
  const note = { color: isDark ? darkColors.textSecondary : colors.textSecondary };
  const testID = `zones-${zone.sport}-${zone.kind}`;
  const caption = zoneCaption(t, zone);
  return (
    <View testID={testID} style={styles.zoneBlock}>
      <Text style={styles.rowLabel}>{label}</Text>
      {zone.upper.length > 0 ? (
        <View style={styles.zoneTable} testID={`${testID}-table`}>
          {zoneTableCells(zone.upper).map((cell) => (
            <View key={cell.zone} style={styles.zoneCell}>
              <Text style={[styles.zoneLabel, note]}>{`Z${cell.zone}`}</Text>
              <Text style={[styles.zoneValue, note]}>
                {cell.top === null ? t('thresholds.zoneOpenTop') : String(cell.top)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {caption ? (
        <Text style={[styles.caption, note]} testID={`${testID}-source`}>
          {caption}
        </Text>
      ) : null}
    </View>
  );
}

/** The fitness and fatigue days are shown with the profile, not among a sport's figures. */
function isDaysField(field: FfiThresholdField): boolean {
  return field === FfiThresholdField.FitnessDays || field === FfiThresholdField.FatigueDays;
}

function SportThresholds({ sport }: { sport: FfiSportThresholds }) {
  const { t } = useTranslation();
  return (
    <>
      <SectionTitle
        level="group"
        testID={`threshold-group-${sport.sport}`}
        style={settingsStyles.groupLabel}
      >
        {sportTitle(t, sport.sport)}
      </SectionTitle>
      <SettingsCard>
        <RowGroup inset="none">
          {sport.figures.map((figure) => (
            <FigureRow key={figure.field} sport={sport.sport} figure={figure} />
          ))}
        </RowGroup>
        <View style={styles.group}>
          {zonesOf(sport).map((zone) => (
            <ZoneBlock key={`${zone.sport}/${zone.kind}`} zone={zone} />
          ))}
        </View>
      </SettingsCard>
    </>
  );
}

/**
 * The figures the engine judges the athlete's rides and runs against, and each
 * sport's zone edges.
 *
 * The page only shows what the athlete's sources give. A figure is a plain row
 * with the value of the first source in the library's order, that source's name
 * under it, and a line for each other source's value. A figure no source gives
 * is blank. A note at the top says values are changed at their source.
 */
export function AthleteThresholds() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { data, failed } = useThresholdsScreen();
  const { fields } = useProfileFields();
  const readEngine = useEngineRead(['settings']);
  const connectors = useMemo(() => readEngine(readWellnessConnectors), [readEngine]);

  const note = { color: isDark ? darkColors.textSecondary : colors.textSecondary };
  if (failed) {
    return (
      <Text style={[styles.note, note]} testID="athlete-thresholds-failed">
        {t('thresholds.loadFailed')}
      </Text>
    );
  }
  if (!data) return null;

  const names = sourceNamesOf(t, data, fields ?? []);
  const intro =
    names.length > 0
      ? t('thresholds.readOnlyNoteSources', { sources: names.join(', ') })
      : t('thresholds.readOnlyNote');

  return (
    <View testID="athlete-thresholds">
      <View style={styles.intro}>
        <Text style={[styles.introText, note]} testID="athlete-thresholds-note">
          {intro}
        </Text>
        <InfoButton
          testID="athlete-thresholds-info"
          title={t('thresholds.explainerTitle')}
          message={[
            t('thresholds.explainer'),
            t('thresholds.zoneDefaults', { percents: data.hrZoneDefaultPercents.join(', ') }),
          ].join('\n\n')}
        />
      </View>
      {connectorOrderShown(connectors) ? (
        <NavRow
          title={t('thresholds.sourceOrder')}
          onPress={() => navigateTo('/account')}
          testID="athlete-thresholds-source-order"
        />
      ) : null}
      <ProfileSection
        figures={data.profile.filter((f) => !isDaysField(f.field))}
        days={data.profile.filter((f) => isDaysField(f.field))}
      />
      {data.sports.map((sport) => (
        <SportThresholds key={sport.sport} sport={sport} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { padding: spacing.md, gap: spacing.md },
  rowLabel: typography.bodySmallBold,
  note: {
    ...typography.bodySmall,
    marginHorizontal: layout.screenPadding,
    marginVertical: spacing.sm,
  },
  intro: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: layout.screenPadding,
    marginVertical: spacing.sm,
  },
  introText: { ...typography.bodySmall, flex: 1 },
  zoneBlock: { gap: spacing.xs },
  zoneTable: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  zoneCell: { alignItems: 'center' },
  zoneLabel: typography.caption,
  zoneValue: typography.bodySmall,
  caption: typography.caption,
});
