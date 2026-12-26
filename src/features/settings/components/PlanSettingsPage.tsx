import React, { useCallback, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { fitness, settings } from 'veloqrs';
import { requestNotificationPermissionOutcome } from '@/shared/app/permissions/notifications';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { PermissionNotice, SegmentedSwitch, SwitchRow, Txt } from '@/shared/ui';
import { spacing, typography } from '@/theme';
import {
  type PlanReminderChoice,
  parsePlanReminder,
  PLAN_REMINDER_KEY,
  writePlanReminder,
} from '../lib/planReminder/planReminder';
import { readStepVibrate, writeStepVibrate } from '@/features/recording';
import { PlanExchangeGroup } from './PlanExchangeGroup';
import { SettingsCard } from './SettingsCard';

const TIMES = ['06:00', '07:00', '08:00', '18:00'] as const;

/**
 * The Training plan page: keeping the plan in step with intervals.icu, then the daily reminder and
 * its time. Offers and what is drawn live in Workouts and plans and in the Plan menu, so no switch
 * for them is here.
 */
export function PlanSettingsPage() {
  const { t } = useTranslation();
  const readEngine = useEngineRead(['settings']);
  const stored = readEngine(() => parsePlanReminder(settings.getSetting(PLAN_REMINDER_KEY)));
  // The write is not announced on a channel this page reads, so the choice made here is held too.
  const [made, setMade] = useState<PlanReminderChoice | null>(null);
  const choice = made ?? stored;
  const save = useCallback((next: PlanReminderChoice) => {
    if (writePlanReminder(next)) setMade(next);
  }, []);
  const storedVibrate = readEngine(() => readStepVibrate());
  const [vibrateMade, setVibrateMade] = useState<boolean | null>(null);
  const vibrate = vibrateMade ?? storedVibrate;
  // The watch plan is Android's alone, so an iPhone is told so once, and where intervals.icu may help.
  const exchangeOn = readEngine(() => fitness.getPlanExchange())?.on === true;
  const [refused, setRefused] = useState<'askable' | 'blocked' | null>(null);
  const [asking, setAsking] = useState(false);

  const turnOn = useCallback(async () => {
    setAsking(true);
    try {
      // Only this switch asks for the permission. A refusal leaves it off.
      const outcome = await requestNotificationPermissionOutcome();
      if (outcome !== 'granted') {
        setRefused(outcome);
        return;
      }
      setRefused(null);
      save({ on: true, time: choice?.time ?? '07:00' });
    } finally {
      setAsking(false);
    }
  }, [choice?.time, save]);

  const on = choice?.on === true;
  const time = choice?.time ?? '07:00';
  const times = (TIMES as readonly string[]).includes(time) ? [...TIMES] : [...TIMES, time].sort();

  return (
    <>
      <PlanExchangeGroup />
      {Platform.OS === 'ios' ? (
        <View style={styles.block}>
          <Txt tone="secondary" style={styles.footnote} testID="plan-settings-watch-ios">
            {t('planReminder.watchNeedsAndroid')}
            {exchangeOn ? ` ${t('planReminder.watchViaIntervals')}` : ''}
          </Txt>
        </View>
      ) : null}
      <SettingsCard>
        <SwitchRow
          title={t('planReminder.switch')}
          description={t('planReminder.switchHint')}
          value={on}
          disabled={asking}
          onValueChange={(next) => {
            if (next) {
              void turnOn();
              return;
            }
            setRefused(null);
            save({ on: false, time });
          }}
          testID="plan-settings-reminder"
        />
        {refused ? (
          <View style={styles.block}>
            <PermissionNotice
              testID="plan-settings-blocked"
              outcome={refused}
              icon="bell-off-outline"
              reason={t('permissionNotice.notificationsOff')}
              onAllow={() => void turnOn()}
            />
          </View>
        ) : null}
        <View style={styles.block}>
          <SegmentedSwitch
            value={time}
            options={times.map((value) => ({ value, label: value }))}
            onChange={(next) => save({ on, time: next })}
            testID="plan-settings-time"
          />
        </View>
        <SwitchRow
          title={t('planReminder.vibrateSwitch')}
          description={t('planReminder.vibrateHint')}
          value={vibrate}
          onValueChange={(next) => {
            if (writeStepVibrate(next)) setVibrateMade(next);
          }}
          testID="plan-settings-vibrate"
        />
        <View style={styles.block}>
          <Txt tone="secondary" style={styles.footnote} testID="plan-settings-footnote">
            {t('planReminder.footnote')}
          </Txt>
        </View>
      </SettingsCard>
    </>
  );
}

const styles = StyleSheet.create({
  block: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  footnote: {
    ...typography.label,
    textTransform: 'none',
  },
});
