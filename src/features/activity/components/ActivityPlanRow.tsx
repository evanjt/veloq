import React from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { type FfiActivityPlanEntry, FfiPlanStay } from 'veloqrs';

import { formatWeekdayName } from '@/shared/format/format';
import { Row } from '@/shared/ui/Row';
import { Stack } from '@/shared/ui/Stack';
import { Txt } from '@/shared/ui/Txt';
import { layout } from '@/theme';

interface ActivityPlanRowProps {
  /** The held entry the activity answers. */
  entry: FfiActivityPlanEntry;
  /** Opens the entry's day sheet. */
  onOpen: () => void;
}

/** The plan entry the activity answers, under its labels. A tap opens that day's sheet. */
export function ActivityPlanRow({ entry, onOpen }: ActivityPlanRowProps) {
  const { t } = useTranslation();
  const when = entry.day ? formatWeekdayName(entry.day, 'short') : t('weekPlan.anyDay');
  return (
    <Row
      testID="activity-plan-row"
      behaviour="act"
      accessibilityLabel={t('weekPlan.planRowLabel', { name: entry.name, when })}
      onPress={onOpen}
    >
      <Stack row gap="sm" style={styles.row}>
        <Txt role="caption" tone="secondary">
          {t('weekPlan.planRow')}
        </Txt>
        <Txt role="bodyBold" numberOfLines={1} style={styles.name}>
          {entry.name}
        </Txt>
        <Txt role="caption" tone="secondary" numberOfLines={1}>
          {when}
        </Txt>
      </Stack>
    </Row>
  );
}

const STAY_KEYS = {
  [FfiPlanStay.EntryStays]: 'weekPlan.planStayEntry',
  [FfiPlanStay.NotThere]: 'weekPlan.planStayNotThere',
  [FfiPlanStay.Unpaired]: 'weekPlan.planStayUnpaired',
  [FfiPlanStay.TheirsStands]: 'weekPlan.planStayTheirs',
} as const satisfies Record<FfiPlanStay, string>;

/** Why the pairing stays in Veloq, in one fixed line, read from the engine's rules. */
export function ActivityPlanStay({ stay }: { stay: FfiPlanStay }) {
  const { t } = useTranslation();
  return (
    <Txt
      testID="activity-plan-stay"
      role="caption"
      tone="secondary"
      numberOfLines={1}
      style={styles.stay}
    >
      {t(STAY_KEYS[stay])}
    </Txt>
  );
}

const styles = StyleSheet.create({
  stay: { paddingHorizontal: layout.screenPadding },
  row: { alignItems: 'center', paddingHorizontal: layout.screenPadding },
  name: { flex: 1 },
});
