/**
 * The plan on the watch: how many entries the watch confirmed and when, the list of them with each
 * one's day and state, and the one setting that turns the plan on. A count comes only from the
 * watch's own answer, so an entry sent and not named since reads "Sent, not confirmed". The switch
 * reads as waiting until the watch names the setting it holds. Every row keeps one description
 * line, so an answer never moves the page.
 */
import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FfiWatchEntryState, sections, settings, type FfiWatchPlan } from 'veloqrs';

import { debug } from '@/shared/debug/debug';
import { formatClockAt, formatShortDateWithWeekday } from '@/shared/format/format';
import { getIntlLocale } from '@/shared/format/locale';
import { runSettingCommand } from '@/shared/storage/settingsStorage';
import { formatLocalDate } from '@/shared/time/localDay';
import { SectionTitle, Txt } from '@/shared/ui';
import { Row } from '@/shared/ui/Row';
import { RowGroup } from '@/shared/ui/RowGroup';
import { SwitchRow } from '@/shared/ui/SwitchRow';
import { spacing } from '@/theme';
import {
  getWatchSectionSync,
  subscribeWatchSectionSync,
  syncSectionsToWatch,
} from '../lib/garmin/watchSectionSync';
import { SettingsCard } from './SettingsCard';
import { settingsStyles } from './settingsStyles';

const log = debug.create('WatchPlan');

const PLAN_ON_WATCH_KEY = '__plan_on_watch';

const STATE_KEYS = {
  [FfiWatchEntryState.Confirmed]: 'garminWatch.watchPlan.state.confirmed',
  [FfiWatchEntryState.NewerWaits]: 'garminWatch.watchPlan.state.newerWaits',
  [FfiWatchEntryState.SentNotConfirmed]: 'garminWatch.watchPlan.state.sentNotConfirmed',
  [FfiWatchEntryState.NotSent]: 'garminWatch.watchPlan.state.notSent',
} as const satisfies Record<FfiWatchEntryState, string>;

export function WatchPlanCard() {
  const { t } = useTranslation();
  const sync = useSyncExternalStore(subscribeWatchSectionSync, getWatchSectionSync);
  const [plan, setPlan] = useState<FfiWatchPlan | null>(null);
  const [open, setOpen] = useState(false);
  // The engine is told no watch before a sync names one, so every entry reads as not confirmed.
  const watchId = sync.watchId ?? '';

  const read = useCallback(async () => {
    try {
      setPlan((await sections.watchPlan(watchId, formatLocalDate(new Date()))) ?? null);
    } catch (e) {
      log.warn('watch plan read failed:', e);
    }
  }, [watchId]);

  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => {
      if (live) void read();
    });
    return () => {
      live = false;
    };
  }, [read, sync.phase, sync.counts]);

  const choose = (on: boolean) => {
    if (!runSettingCommand(() => settings.setSetting(PLAN_ON_WATCH_KEY, on ? '1' : '0'))) return;
    void read();
    // With the watch away this sends nothing and the row stays waiting.
    void syncSectionsToWatch();
  };

  if (!plan) return null;

  const summary = !plan.on
    ? t('garminWatch.watchPlan.off')
    : plan.confirmed > 0 && plan.confirmedAt != null
      ? t('garminWatch.watchPlan.held', {
          count: plan.confirmed,
          time: formatClockAt(new Date(plan.confirmedAt * 1000), getIntlLocale()), // true-instant: the moment the watch confirmed
        })
      : plan.rows.length === 0
        ? t('garminWatch.watchPlan.none')
        : t('garminWatch.watchPlan.sentNotConfirmed');

  return (
    <View testID="watch-plan-card">
      <SectionTitle level="group" style={settingsStyles.groupLabel}>
        {t('garminWatch.watchPlan.title')}
      </SectionTitle>
      <SettingsCard>
        <RowGroup>
          <SwitchRow
            icon="clipboard-text-outline"
            title={t('garminWatch.watchPlan.switch')}
            description={t(
              plan.settingsConfirmed
                ? 'garminWatch.settings.confirmed'
                : 'garminWatch.settings.waiting'
            )}
            descriptionTestID={plan.settingsConfirmed ? undefined : 'watch-plan-waiting'}
            value={plan.on}
            onValueChange={choose}
            testID="watch-plan-switch"
          />
          <Row
            behaviour="act"
            onPress={() => setOpen(!open)}
            accessibilityLabel={t('garminWatch.watchPlan.title')}
            testID="watch-plan-row"
          >
            <Txt>{t('garminWatch.watchPlan.title')}</Txt>
            <Txt testID="watch-plan-summary">{summary}</Txt>
          </Row>
        </RowGroup>
        {open ? (
          <RowGroup>
            {plan.rows.map((row) => (
              <Row key={row.handle} testID={`watch-plan-entry-${row.handle}`}>
                <Txt>{row.name}</Txt>
                <Txt testID={`watch-plan-entry-note-${row.handle}`}>
                  {[
                    row.day
                      ? formatShortDateWithWeekday(row.day)
                      : t('garminWatch.watchPlan.anyDay'),
                    t(STATE_KEYS[row.state]),
                    row.asWords ? t('garminWatch.watchPlan.asWords') : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Txt>
              </Row>
            ))}
          </RowGroup>
        ) : null}
        <Txt testID="watch-plan-updates" style={styles.note}>
          {t('garminWatch.watchPlan.updates')}
        </Txt>
      </SettingsCard>
    </View>
  );
}

const styles = StyleSheet.create({
  note: { padding: spacing.md },
});
