import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native-paper';
import type { TFunction } from 'i18next';
import { FfiRunRole, FfiRunThing, settings, type FfiRunGroup, type FfiRunRow } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { navigateTo } from '@/shared/app/navigation';
import { routeFromData } from '@/shared/app/entryRoutes';
import { changeCopy } from '@/features/routes';
import { Row, RowGroup, SectionTitle } from '@/shared/ui';
import { colors, darkColors, typography } from '@/theme';
import { runEndLine } from '../lib/runEnd';
import { SettingsCard } from './SettingsCard';

const ROLE_TOKENS = {
  [FfiRunRole.Trigger]: 'trigger',
  [FfiRunRole.Added]: 'added',
  [FfiRunRole.Changed]: 'changed',
  [FfiRunRole.Removed]: 'removed',
  [FfiRunRole.Failed]: 'failed',
  [FfiRunRole.Skipped]: 'skipped',
} as const satisfies Record<FfiRunRole, string>;

const THING_TOKENS = {
  [FfiRunThing.Activity]: 'activity',
  [FfiRunThing.Section]: 'section',
  [FfiRunThing.Route]: 'route',
  [FfiRunThing.File]: 'file',
  [FfiRunThing.Recording]: 'recording',
  [FfiRunThing.Month]: 'month',
  [FfiRunThing.Import]: 'import',
  [FfiRunThing.Index]: 'index',
} as const satisfies Record<FfiRunThing, string>;

/** A group's heading: what set the run off, or the things and what the run did to them. */
function groupTitle(t: TFunction, group: FfiRunGroup): string {
  const role = ROLE_TOKENS[group.role];
  if (role === 'trigger') return t('backgroundJobs.run.groups.trigger');
  return t(`backgroundJobs.run.groups.${role}`, {
    things: t(`backgroundJobs.run.things.${THING_TOKENS[group.thing]}`),
    count: group.total,
  });
}

/** What happened to a route, in the words its own history uses. */
function routeLine(t: TFunction, change: string): string {
  switch (change) {
    case 'formed':
      return t('backgroundJobs.run.added');
    case 'merged':
      return t('routeHistory.merged', { name: t('routeHistory.otherRoute') });
    case 'dissolved':
      return t('routeHistory.dissolved');
    default:
      return t('routeHistory.changed');
  }
}

/** The lines under a row's name: what changed, the part it is about, why it failed. */
function rowLines(t: TFunction, row: FfiRunRow, isMetric: boolean): string[] {
  const lines: (string | null)[] = [];
  const change = row.sectionChange;
  if (change !== undefined) {
    const copy = changeCopy(t, { kind: change.kind, summary: change.summary }, isMetric);
    lines.push(copy.headline, copy.reason, ...copy.records);
  }
  if (row.routeChange !== undefined) lines.push(routeLine(t, row.routeChange));
  if (row.detail !== '') lines.push(row.detail);
  if (row.reason !== undefined) lines.push(runEndLine(t, row.reason));
  return lines.filter((line): line is string => line !== null && line !== '');
}

/** One thing the run touched, opening its own page when the library still holds it. */
function RunRow({
  row,
  thing,
  role,
  testID,
}: {
  row: FfiRunRow;
  thing: FfiRunThing;
  role: FfiRunRole;
  testID: string;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const openDetail = useOpenDetail();
  const secondary = { color: (isDark ? darkColors : colors).textSecondary };
  const name = row.name ?? row.id;
  const lines = rowLines(t, row, isMetric);
  const change = row.sectionChange;
  const opens = row.opens;

  let onPress: (() => void) | undefined;
  if (change !== undefined) {
    onPress = () =>
      openDetail({
        kind: 'section-history',
        id: change.sectionId,
        params: { event: String(change.eventId) },
      });
  } else if (thing === FfiRunThing.Import && Number.isInteger(Number(row.id))) {
    // An import item's id is the import run's own, and its entries screen needs a filter.
    const filter = role === FfiRunRole.Failed || role === FfiRunRole.Skipped ? 'refused' : 'new';
    onPress = () =>
      navigateTo(
        routeFromData({ pathname: '/import-entries', params: { runId: row.id, filter } })
      );
  } else if (opens !== undefined) {
    if (thing === FfiRunThing.Activity) {
      onPress = () => openDetail({ kind: 'activity', id: opens, params: {} });
    } else if (thing === FfiRunThing.Section) {
      onPress = () => openDetail({ kind: 'section', id: opens, params: {} });
    } else if (thing === FfiRunThing.Route) {
      onPress = () => openDetail({ kind: 'route', id: opens, params: {} });
    } else if (thing === FfiRunThing.Recording) {
      onPress = () =>
        navigateTo(routeFromData({ pathname: '/recordings/[id]', params: { id: opens } }));
    }
  }

  const text = (
    <View style={styles.rowText}>
      <Text style={styles.value}>{name}</Text>
      {lines.map((line) => (
        <Text key={line} style={[styles.detail, secondary]}>
          {line}
        </Text>
      ))}
    </View>
  );
  // A thing the library no longer holds is plain text, with nothing to open.
  if (onPress === undefined) return <Row testID={testID}>{text}</Row>;
  return (
    <Row
      testID={testID}
      onPress={onPress}
      behaviour="navigate"
      accessibilityLabel={[name, ...lines].join(', ')}
    >
      {text}
    </Row>
  );
}

/** One group of what a run touched, its first rows and the rest a page at a time. */
function RunGroupCard({ runId, group }: { runId: number; group: FfiRunGroup }) {
  const { t } = useTranslation();
  const [more, setMore] = useState<FfiRunRow[]>([]);
  const rows = [...group.rows, ...more];
  const key = `${ROLE_TOKENS[group.role]}-${THING_TOKENS[group.thing]}`;
  const showMore = () => {
    const page = settings.getJobRunRows(runId, group.role, group.thing, rows.length);
    setMore((held) => [...held, ...page]);
  };
  return (
    <View testID={`job-run-group-${key}`}>
      <SectionTitle level="group">{groupTitle(t, group)}</SectionTitle>
      <SettingsCard>
        <RowGroup inset="edge">
          {rows.map((row, index) => (
            <RunRow
              key={`${row.id}-${row.detail}-${index}`}
              row={row}
              thing={group.thing}
              role={group.role}
              testID={`job-run-row-${key}-${index}`}
            />
          ))}
          {rows.length < group.total ? (
            <Row
              testID={`job-run-more-${key}`}
              behaviour="act"
              onPress={showMore}
              accessibilityLabel={t('backgroundJobs.run.showMore')}
            >
              <Text style={styles.value}>{t('backgroundJobs.run.showMore')}</Text>
            </Row>
          ) : null}
        </RowGroup>
      </SettingsCard>
    </View>
  );
}

/** What a run touched, a card a group, each row opening its thing's page. */
export function JobRunGroups({ runId, groups }: { runId: number; groups: FfiRunGroup[] }) {
  return (
    <>
      {groups.map((group) => (
        <RunGroupCard
          key={`${ROLE_TOKENS[group.role]}-${THING_TOKENS[group.thing]}`}
          runId={runId}
          group={group}
        />
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  value: { ...typography.body },
  detail: { ...typography.caption },
  rowText: { flex: 1 },
});
