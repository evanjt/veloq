/**
 * Where the link with the Garmin watch stands, from the mark in the lift's header or on the start
 * screen: the watch, the stage in a line, the plan, when the watch was last heard and the one
 * action that fits. It holds no state of its own, the engine's judged status is what it draws.
 */

import type { TranslationResource } from '@/i18n/types';
import { StyleSheet, View } from 'react-native';
import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { FfiWatchAction, FfiWatchStage, type FfiWatchStatus } from 'veloqrs';

import { goBack, navigateTo } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { formatDuration } from '@/shared/format/format';
import { Button } from '@/shared/ui/Button';
import { Row } from '@/shared/ui/Row';
import { RowGroup } from '@/shared/ui/RowGroup';
import { SheetHeader } from '@/shared/ui/SheetHeader';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { Txt } from '@/shared/ui/Txt';
import { layout, minTapTarget, spacing } from '@/theme';

import { askNearbyGrant } from '../hooks/useStrengthWatch';
import { useClock } from '../hooks/useTimer';
import {
  getStrengthWatchView,
  restartWatchLink,
  sendPlanNow,
  subscribeStrengthWatch,
  WATCH_STAGE_KEY,
} from '../lib/strengthWatch';

const ACTION_KEY: Partial<
  Record<FfiWatchAction, keyof TranslationResource['strength']['watch']['sheet']['action']>
> = {
  [FfiWatchAction.SendPlanAgain]: 'sendPlanAgain',
  [FfiWatchAction.TryAgain]: 'tryAgain',
  [FfiWatchAction.AllowNearby]: 'allowNearby',
  [FfiWatchAction.HowToAddScreens]: 'howToAddScreens',
};

const GARMIN_WATCH_PATH = '/garmin-watch';
const DASH = '–';

function planKey(
  status: FfiWatchStatus,
  lift: boolean
): keyof TranslationResource['strength']['watch']['sheet']['plan'] {
  if (!lift) return 'noLift';
  if (status.planOnWatch) return 'onWatch';
  return status.stage === FfiWatchStage.PlanOnItsWay ? 'onItsWay' : 'notSent';
}

export function StrengthWatchSheet() {
  const { t } = useTranslation();
  const { input } = useSheetRequest<'sheets/strength-watch'>();
  const view = useSyncExternalStore(subscribeStrengthWatch, getStrengthWatchView);
  const nowMs = useClock();
  const status = view.status;
  const lift = input?.lift ?? false;
  const actionKey = status ? ACTION_KEY[status.action] : undefined;

  const run = () => {
    switch (status?.action) {
      case FfiWatchAction.SendPlanAgain:
        sendPlanNow();
        break;
      case FfiWatchAction.TryAgain:
        restartWatchLink();
        break;
      case FfiWatchAction.AllowNearby:
        askNearbyGrant();
        break;
      case FfiWatchAction.HowToAddScreens:
        openPage();
        break;
      default:
        break;
    }
  };
  const openPage = () => {
    goBack();
    navigateTo(GARMIN_WATCH_PATH);
  };

  const heard =
    status?.lastHeardAt == null
      ? DASH
      : t('strength.watch.sheet.heardAgo', {
          elapsed: formatDuration(Math.max(0, Math.floor(nowMs / 1000 - status.lastHeardAt))),
        });

  return (
    <SheetScrollView testID="strength-watch-sheet" contentContainerStyle={styles.body}>
      <SheetHeader title={t('strength.watch.sheet.title')} onClose={goBack} />
      <RowGroup>
        <Row icon="watch-variant">
          <Txt testID="strength-watch-name">
            {status?.watchName ?? t('strength.watch.sheet.noWatch')}
          </Txt>
        </Row>
        <Row value={heard} valueTestID="strength-watch-heard">
          <Txt>{t('strength.watch.sheet.heard')}</Txt>
        </Row>
        <Row
          value={status ? t(`strength.watch.sheet.plan.${planKey(status, lift)}`) : DASH}
          valueTestID="strength-watch-plan"
        >
          <Txt>{t('strength.watch.sheet.planLabel')}</Txt>
        </Row>
      </RowGroup>
      <Txt testID="strength-watch-state" style={styles.state}>
        {status ? t(`strength.watch.sheet.stage.${WATCH_STAGE_KEY[status.stage]}`) : DASH}
      </Txt>
      <View style={styles.action}>
        {actionKey ? (
          <Button
            testID="strength-watch-action"
            label={t(`strength.watch.sheet.action.${actionKey}`)}
            loading={view.busy}
            onPress={run}
          />
        ) : null}
      </View>
      {status?.action === FfiWatchAction.AllowNearby ? (
        <Txt testID="strength-watch-nearby-note" style={styles.state}>
          {t('strength.watch.sheet.nearbyNote')}
        </Txt>
      ) : null}
      <RowGroup>
        <Row
          behaviour="navigate"
          testID="strength-watch-page"
          accessibilityLabel={t('strength.watch.sheet.page')}
          onPress={openPage}
        >
          <Txt>{t('strength.watch.sheet.page')}</Txt>
        </Row>
      </RowGroup>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md, gap: spacing.sm },
  state: { minHeight: minTapTarget },
  action: { minHeight: minTapTarget, justifyContent: 'center' },
});
