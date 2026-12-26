/**
 * The Garmin watch page: whether Veloq on the watch is in reach and up to date, how many running
 * sections it confirmed holding, and a Sync now button. The field, the steps to add its screen, the
 * test and the link's log sit folded under Setup and help. Android only,
 * where Garmin Connect carries the link. The status is the engine's, read from the phone's one
 * link owner: this page holds that link open while it is on screen and reads it, during a lift
 * as outside one. Garmin offers no way to add a data screen from the phone, so those steps are
 * written ones.
 */
import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Linking, PermissionsAndroid, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { TranslationResource } from '@/i18n/types';
import {
  FfiWatchAction,
  FfiWatchChoice,
  FfiWatchStage,
  type FfiWatchSectionRow,
  type FfiWatchStatus,
} from 'veloqrs';

import {
  getStrengthWatchHistory,
  getStrengthWatchView,
  getWatchTest,
  holdWatchLink,
  restartWatchLink,
  runWatchTest,
  sendPlanNow,
  subscribeStrengthWatch,
  type WatchLinkEntry,
  type WatchTestResult,
} from '@/features/recording/light';
import { FIELD_STORE_IDS, LIFT_FIELD_APP_ID } from '@/shared/native/garminLiftField';
import {
  chooseWatchSection,
  getWatchSectionSync,
  refreshWatchSections,
  subscribeWatchSectionSync,
  syncSectionsToWatch,
} from '../lib/garmin/watchSectionSync';
import { openWatchStore, type WatchUnavailableReason } from '@/shared/native/garminWatch';
import { formatClockAt, formatDuration } from '@/shared/format/format';
import { getIntlLocale } from '@/shared/format/locale';
import { Button, InlineNotice, SectionTitle, Txt } from '@/shared/ui';
import { Row } from '@/shared/ui/Row';
import { RowGroup } from '@/shared/ui/RowGroup';
import { spacing } from '@/theme';
import { SettingsCard } from './SettingsCard';
import { settingsStyles } from './settingsStyles';
import { WatchPlanCard } from './WatchPlanCard';
import { WatchSettingsCard } from './WatchSettingsCard';

const FIELDS = [{ key: 'lift', id: LIFT_FIELD_APP_ID }] as const;

/** One data screen is added per sport, and a hello in a sport's role says it was. */
const SPORTS = [
  { key: 'strength', role: 'lift' },
  { key: 'run', role: 'sections' },
] as const;

const STAGE_KEYS: Record<FfiWatchStage, keyof TranslationResource['garminWatch']['stage']> = {
  [FfiWatchStage.GarminConnectMissing]: 'garminConnectMissing',
  [FfiWatchStage.GarminConnectNotAnswering]: 'garminConnectNotAnswering',
  [FfiWatchStage.Starting]: 'starting',
  [FfiWatchStage.NoWatch]: 'noWatch',
  [FfiWatchStage.FieldNotInstalled]: 'fieldNotInstalled',
  // Neither is a fault: a lift screen that is closed or idle only means no lift is running.
  [FfiWatchStage.FieldNotOpen]: 'connected',
  [FfiWatchStage.OpenNoLift]: 'connected',
  [FfiWatchStage.PlanOnItsWay]: 'planOnItsWay',
  [FfiWatchStage.PlanOnWatch]: 'planOnWatch',
  [FfiWatchStage.WatchGone]: 'watchGone',
  [FfiWatchStage.FieldNeedsUpdate]: 'fieldNeedsUpdate',
};

/** The page's own refresh: the link is read again from a fresh start. */
export function refreshWatchPage(): void {
  restartWatchLink();
}

function clock(epochMs: number): string {
  return formatClockAt(new Date(epochMs), getIntlLocale());
}

function entryText(t: TFunction, e: WatchLinkEntry) {
  switch (e.kind) {
    case 'state':
      return t('garminWatch.history.state', { state: t(`garminWatch.history.states.${e.state}`) });
    case 'send':
      return t('garminWatch.history.send', {
        result: t(`garminWatch.history.results.${e.result}`),
      });
    default:
      return t('garminWatch.history.heard', {
        kind: e.message || t('garminWatch.history.unknown'),
      });
  }
}

function testText(t: TFunction, result: WatchTestResult): string {
  if (result.kind !== 'answered') return t(`garminWatch.test.${result.kind}`);
  return result.version
    ? t('garminWatch.test.answeredVersion', { ms: result.ms, version: result.version })
    : t('garminWatch.test.answered', { ms: result.ms });
}

function actionLabelKey(
  action: FfiWatchAction
): keyof TranslationResource['garminWatch']['action'] | null {
  switch (action) {
    case FfiWatchAction.SendPlanAgain:
      return 'sendPlanAgain';
    case FfiWatchAction.TryAgain:
      return 'tryAgain';
    case FfiWatchAction.AllowNearby:
      return 'nearby';
    default:
      return null;
  }
}

function SectionChoiceRow({ row }: { row: FfiWatchSectionRow }) {
  const { t } = useTranslation();
  const always = row.choice === FfiWatchChoice.Always;
  const left = row.choice === FfiWatchChoice.Never;
  return (
    <Row
      testID={`watch-section-${row.sectionId}`}
      action={
        <View style={styles.choices}>
          <Button
            label={
              always ? t('garminWatch.sections.automatic') : t('garminWatch.sections.alwaysInclude')
            }
            variant="secondary"
            size="compact"
            onPress={() =>
              void chooseWatchSection(row.sectionId, always ? null : FfiWatchChoice.Always)
            }
            testID={`watch-section-always-${row.sectionId}`}
          />
          <Button
            label={left ? t('garminWatch.sections.automatic') : t('garminWatch.sections.leaveOut')}
            variant="secondary"
            size="compact"
            onPress={() =>
              void chooseWatchSection(row.sectionId, left ? null : FfiWatchChoice.Never)
            }
            testID={`watch-section-never-${row.sectionId}`}
          />
        </View>
      }
    >
      <Txt>{row.name}</Txt>
      <Txt testID={`watch-section-note-${row.sectionId}`}>
        {[
          row.bestSeconds == null
            ? null
            : t('garminWatch.sections.best', { time: formatDuration(row.bestSeconds) }),
          always ? t('garminWatch.sections.alwaysIncluded') : null,
          left ? t('garminWatch.sections.leftOut') : null,
          row.newerBestWaits ? t('garminWatch.sections.newerBest') : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </Txt>
    </Row>
  );
}

export function GarminWatchPage() {
  const { t } = useTranslation();
  const [heldUnavailable, setHeldUnavailable] = useState<WatchUnavailableReason | null>(null);
  useEffect(() => {
    const held = holdWatchLink();
    // The hold is made here, on mount, so what it reports is only known after the first render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHeldUnavailable(held.unavailable);
    return held.release;
  }, []);
  const view = useSyncExternalStore(subscribeStrengthWatch, getStrengthWatchView);
  const history = useSyncExternalStore(subscribeStrengthWatch, getStrengthWatchHistory);
  const test = useSyncExternalStore(subscribeStrengthWatch, getWatchTest);
  const sync = useSyncExternalStore(subscribeWatchSectionSync, getWatchSectionSync);
  const syncedWatch = sync.watchId;
  useEffect(() => {
    if (syncedWatch) void refreshWatchSections(syncedWatch);
  }, [syncedWatch]);
  const [helpToggled, setHelpToggled] = useState<boolean | null>(null);

  const askNearby = useCallback(() => {
    void PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT)
      .then((answer) => {
        if (answer === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) void Linking.openSettings();
        else restartWatchLink();
      })
      .catch(() => {});
  }, []);

  const unavailable: WatchUnavailableReason | null = view.unavailableReason ?? heldUnavailable;
  if (unavailable === 'notInstalled') {
    return (
      <InlineNotice
        testID="watch-no-garmin-connect"
        tone="warning"
        icon="alert-circle-outline"
        title={t('garminWatch.noGarminConnect')}
        detail={t('garminWatch.noGarminConnectHint')}
      />
    );
  }
  if (unavailable === 'needsUpdate' || unavailable === 'failed') {
    return (
      <InlineNotice
        testID="watch-garmin-connect-not-answering"
        tone="warning"
        icon="alert-circle-outline"
        title={t('garminWatch.garminConnectNotAnswering')}
        detail={t(
          unavailable === 'needsUpdate' ? 'garminWatch.needsUpdate' : 'garminWatch.serviceFailed'
        )}
      />
    );
  }
  const status: FfiWatchStatus | null = view.status;
  if (!status) {
    return <Txt style={styles.loading}>{t('garminWatch.reading')}</Txt>;
  }

  const fields = view.fields;
  const allInstalled = FIELDS.every(({ id }) => fields?.installed[id] === true);
  const helpOpen = helpToggled ?? !allInstalled;
  const actionKey = actionLabelKey(status.action);
  const linked =
    status.stage === FfiWatchStage.PlanOnWatch ||
    status.stage === FfiWatchStage.OpenNoLift ||
    status.stage === FfiWatchStage.PlanOnItsWay ||
    status.stage === FfiWatchStage.FieldNotOpen ||
    status.stage === FfiWatchStage.FieldNotInstalled ||
    status.stage === FfiWatchStage.FieldNeedsUpdate;
  const act = () => {
    if (status.action === FfiWatchAction.SendPlanAgain) sendPlanNow();
    else if (status.action === FfiWatchAction.TryAgain) restartWatchLink();
    else if (status.action === FfiWatchAction.AllowNearby) askNearby();
    else if (status.action === FfiWatchAction.HowToAddScreens) setHelpToggled(true);
  };

  const counts = sync.counts;
  const planShown =
    status.stage === FfiWatchStage.PlanOnItsWay || status.stage === FfiWatchStage.PlanOnWatch;

  return (
    <View testID="watch-page">
      <SectionTitle level="group" style={settingsStyles.groupLabel}>
        {t('garminWatch.linkTitle')}
      </SectionTitle>
      <SettingsCard>
        <RowGroup>
          <Row icon="watch-variant">
            <Txt>{status.watchName ?? t('garminWatch.noWatch')}</Txt>
            <Txt testID="watch-stage">{t(`garminWatch.stage.${STAGE_KEYS[status.stage]}`)}</Txt>
          </Row>
          {planShown ? (
            <Row icon="clipboard-text-outline">
              <Txt>{t('garminWatch.plan')}</Txt>
              <Txt testID="watch-plan">
                {status.planOnWatch
                  ? t('garminWatch.planOnWatch')
                  : t('garminWatch.planNotOnWatch')}
              </Txt>
            </Row>
          ) : null}
          <Row icon="clock-outline">
            <Txt>{t('garminWatch.lastHeard')}</Txt>
            <Txt testID="watch-last-heard">
              {status.lastHeardAt == null
                ? t('garminWatch.neverHeard')
                : clock(Number(status.lastHeardAt) * 1000)}
            </Txt>
          </Row>
          {actionKey !== null && status.action !== FfiWatchAction.HowToAddScreens ? (
            <Row
              icon="bluetooth"
              behaviour="act"
              onPress={act}
              accessibilityLabel={t(`garminWatch.action.${actionKey}`)}
              testID="watch-action"
            >
              <Txt style={settingsStyles.actionRowFill}>{t(`garminWatch.action.${actionKey}`)}</Txt>
            </Row>
          ) : null}
        </RowGroup>
        {status.action === FfiWatchAction.AllowNearby ? (
          <Txt testID="watch-nearby-note" style={styles.note}>
            {t('garminWatch.nearbyNote')}
          </Txt>
        ) : null}
      </SettingsCard>

      <SectionTitle level="group" style={settingsStyles.groupLabel}>
        {t('garminWatch.sections.title')}
      </SectionTitle>
      <SettingsCard padding="md" gap={spacing.sm}>
        {counts == null || (counts.confirmed === 0 && counts.unconfirmed === 0) ? (
          <Txt testID="watch-sections-none">{t('garminWatch.sections.none')}</Txt>
        ) : (
          <>
            {counts.confirmed > 0 ? (
              <View style={styles.count}>
                <Txt>{t('garminWatch.sections.held')}</Txt>
                <Txt testID="watch-sections-held">{counts.confirmed}</Txt>
              </View>
            ) : null}
            {counts.unconfirmed > 0 ? (
              <View style={styles.count}>
                <Txt>{t('garminWatch.sections.unconfirmed')}</Txt>
                <Txt testID="watch-sections-unconfirmed">{counts.unconfirmed}</Txt>
              </View>
            ) : null}
          </>
        )}
        <Button
          label={t('garminWatch.syncNow')}
          variant="secondary"
          onPress={() => void syncSectionsToWatch()}
          testID="watch-sync-now"
        />
        <Txt>{t('garminWatch.syncNowHint')}</Txt>
      </SettingsCard>

      {sync.rows.length > 0 ? (
        <>
          <SectionTitle level="group" style={settingsStyles.groupLabel}>
            {t('garminWatch.sections.listTitle')}
          </SectionTitle>
          <SettingsCard>
            <RowGroup>
              {sync.rows.map((row) => (
                <SectionChoiceRow key={row.sectionId} row={row} />
              ))}
            </RowGroup>
          </SettingsCard>
        </>
      ) : null}

      <WatchPlanCard />

      <WatchSettingsCard />

      <SettingsCard>
        <RowGroup>
          <Row
            behaviour="act"
            onPress={() => setHelpToggled(!helpOpen)}
            accessibilityLabel={t('garminWatch.helpTitle')}
            testID="watch-help-toggle"
          >
            <Txt style={settingsStyles.actionRowFill}>{t('garminWatch.helpTitle')}</Txt>
          </Row>
        </RowGroup>
        {helpOpen ? (
          <View testID="watch-help">
            <RowGroup>
              {FIELDS.map(({ key, id }) => {
                const held = fields?.installed[id] === true;
                const missed = fields?.unknown.includes(id) === true;
                const version = status.fieldVersion ?? fields?.versions[id] ?? null;
                const storeId = FIELD_STORE_IDS[key];
                const state = held
                  ? version == null
                    ? t('garminWatch.installed')
                    : t('garminWatch.installedVersion', { version })
                  : storeId === undefined
                    ? t('garminWatch.notInStore')
                    : missed
                      ? t('garminWatch.notRead')
                      : linked
                        ? t('garminWatch.notInstalled')
                        : t('garminWatch.unknown');
                return (
                  <Row
                    key={key}
                    action={
                      held || missed || storeId === undefined ? undefined : (
                        <Button
                          label={t('garminWatch.openStore')}
                          variant="secondary"
                          size="compact"
                          onPress={() => openWatchStore(storeId)}
                          testID={`watch-store-${key}`}
                        />
                      )
                    }
                  >
                    <Txt>{t(`garminWatch.field.${key}`)}</Txt>
                    <Txt testID={`watch-field-state-${key}`}>{state}</Txt>
                  </Row>
                );
              })}
            </RowGroup>
            <View testID="watch-steps" style={styles.steps}>
              <Txt>{t('garminWatch.stepsTitle')}</Txt>
              {(['one', 'two', 'three', 'four'] as const).map((step, index) => (
                <Txt key={step}>{`${index + 1}. ${t(`garminWatch.steps.${step}`)}`}</Txt>
              ))}
              <Txt testID="watch-steps-bike">{t('garminWatch.bikeStep')}</Txt>
              <Txt>{t('garminWatch.oncePerSport')}</Txt>
              <Txt>{t('garminWatch.cannotDo')}</Txt>
            </View>
            <View style={styles.steps}>
              <Button
                label={t('garminWatch.test.send')}
                variant="secondary"
                onPress={() => void runWatchTest()}
                testID="watch-test-send"
              />
              {test ? <Txt testID="watch-test-result">{testText(t, test)}</Txt> : null}
            </View>
            <SectionTitle level="group" style={settingsStyles.groupLabel}>
              {t('garminWatch.historyTitle')}
            </SectionTitle>
            <RowGroup>
              {history.length === 0 ? (
                <Row>
                  <Txt testID="watch-history-empty">{t('garminWatch.historyEmpty')}</Txt>
                </Row>
              ) : (
                [...history].reverse().map((entry, index) => (
                  <Row key={`${entry.at}-${index}`} testID={`watch-history-${index}`}>
                    <Txt>{entryText(t, entry)}</Txt>
                    <Txt>{clock(entry.at)}</Txt>
                  </Row>
                ))
              )}
            </RowGroup>
          </View>
        ) : null}
      </SettingsCard>

      <SectionTitle level="group" style={settingsStyles.groupLabel}>
        {t('garminWatch.sportsTitle')}
      </SectionTitle>
      <SettingsCard>
        <RowGroup>
          {SPORTS.map(({ key, role }) => (
            <Row key={key}>
              <Txt>{t(`garminWatch.sport.${key}`)}</Txt>
              <Txt testID={`watch-sport-${key}-state`}>
                {view.heard[role] ? t('garminWatch.sportDone') : t('garminWatch.sportNotHeard')}
              </Txt>
            </Row>
          ))}
        </RowGroup>
        {SPORTS.filter(({ role }) => !view.heard[role]).map(({ key }) => (
          <View key={key} testID={`watch-steps-${key}`} style={styles.steps}>
            {(['one', 'two', 'three', 'four'] as const).map((step, index) => (
              <Txt key={step}>{`${index + 1}. ${t(`garminWatch.sportSteps.${key}.${step}`)}`}</Txt>
            ))}
          </View>
        ))}
      </SettingsCard>
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { padding: spacing.md },
  note: { padding: spacing.md },
  steps: { padding: spacing.md, gap: spacing.sm },
  choices: { flexDirection: 'row', gap: spacing.sm },
  count: { flexDirection: 'row', justifyContent: 'space-between' },
});
