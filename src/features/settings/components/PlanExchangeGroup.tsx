import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { fitness, settings, type FfiExchangeOffer } from 'veloqrs';

import { heldLevel, type ScopeNeed } from '@/features/auth/light';
import { usePermissionUpgrade, useUploadPermissionStore } from '@/features/recording';
import { useAuthStore } from '@/shared/app/AuthStore';
import { formatClockOrDate } from '@/shared/format/format';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { formatLocalDate } from '@/shared/time/localDay';
import { Button, Stack, SwitchRow, Txt } from '@/shared/ui';
import { showNotice } from '@/shared/ui/Notice';
import { spacing, typography } from '@/theme';
import { type ExchangeChoice, PlanExchangeOffer } from './PlanExchangeOffer';
import { SettingsCard } from './SettingsCard';
import { SubsectionHeader } from './SubsectionHeader';

/** Calendar and activity writing, asked for together on one page. */
const BOTH: readonly ScopeNeed[] = [
  { category: 'CALENDAR', level: 'WRITE' },
  { category: 'ACTIVITY', level: 'WRITE' },
];
const ACTIVITIES: readonly ScopeNeed[] = [{ category: 'ACTIVITY', level: 'WRITE' }];

/** A service as the body names it (`garmin`), set in capitals for reading. */
function serviceName(service: string): string {
  return service.charAt(0).toUpperCase() + service.slice(1);
}

/**
 * The Training plan page's intervals.icu group: the switch that keeps the plan in step, one status
 * line, and "Allow" when activity writing is not held, so pairings stay in Veloq. Drawn only when
 * the library's calendar comes from an account. Turning it on opens the list of what would go;
 * Continue asks for both permissions on one page, and turns it on only with calendar writing.
 */
export function PlanExchangeGroup() {
  const { t } = useTranslation();
  const [version, setVersion] = useState(0);
  const read = useEngineRead(['settings', 'calendar'], [version]);
  const exchange = read(() => fitness.getPlanExchange());
  // Unknown (null) draws no line: only intervals.icu says which services it sends to.
  const services = read(() => settings.getAthleteProfile()?.workoutUploadServices ?? null);
  const authMethod = useAuthStore((s) => s.authMethod);
  const personalKey = authMethod === 'apiKey';
  const activityLevel = useUploadPermissionStore((s) =>
    heldLevel(
      { grantedScopes: s.grantedScopes, hasWritePermission: s.hasWritePermission },
      'ACTIVITY'
    )
  );
  const calendarLevel = useUploadPermissionStore((s) =>
    heldLevel(
      { grantedScopes: s.grantedScopes, hasWritePermission: s.hasWritePermission },
      'CALENDAR'
    )
  );
  const both = usePermissionUpgrade(BOTH);
  const activities = usePermissionUpgrade(ACTIVITIES);
  const [offer, setOffer] = useState<FfiExchangeOffer | null>(null);
  const [calendarRefused, setCalendarRefused] = useState(false);
  const [busy, setBusy] = useState(false);

  const turnOn = async (choice: ExchangeChoice) => {
    setBusy(true);
    try {
      const held = personalKey || (calendarLevel === 'WRITE' && activityLevel === 'WRITE');
      if (!held) {
        const result = await both.upgradePermissions();
        const calendar = calendarLevel === 'WRITE' || result.levels.CALENDAR === 'WRITE';
        if (!calendar) {
          // Cancelled leaves the page as it was; refused says why in one line.
          setCalendarRefused(result.error !== null);
          setOffer(null);
          return;
        }
      }
      fitness.turnOnPlanExchange({ lines: choice.lines, pairings: choice.pairings });
      setCalendarRefused(false);
      setOffer(null);
    } catch {
      showNotice({ message: t('planExchange.notTurnedOn') });
    } finally {
      setBusy(false);
      setVersion((v) => v + 1);
    }
  };

  if (!exchange?.hasAccount) return null;

  const onSwitch = (next: boolean) => {
    if (next) {
      setOffer(fitness.getPlanExchangeOffer(formatLocalDate(new Date())));
      return;
    }
    setOffer(null);
    try {
      fitness.turnOffPlanExchange();
    } catch {
      showNotice({ message: t('planExchange.notTurnedOff') });
    }
    setVersion((v) => v + 1);
  };

  const sent = exchange.sentAt != null ? formatClockOrDate(exchange.sentAt * 1000) : null;
  const count = exchange.toSend;
  const status = !exchange.on
    ? exchange.alreadyThere > 0
      ? t('planExchange.alreadyThere', { count: exchange.alreadyThere })
      : t('planExchange.statusOff')
    : sent && count > 0
      ? t('planExchange.statusSentWaiting', { time: sent, count })
      : sent
        ? t('planExchange.statusSent', { time: sent })
        : count > 0
          ? t('planExchange.statusWaiting', { count })
          : t('planExchange.statusNone');
  const servicesLine =
    !exchange.on || services == null
      ? null
      : services.length === 0
        ? t('planExchange.servicesNone')
        : t('planExchange.servicesTo', { services: services.map(serviceName).join(', ') });
  const pairingsStay = exchange.on && !personalKey && activityLevel !== 'WRITE';

  return (
    <SettingsCard testID="plan-settings-exchange">
      <SubsectionHeader icon="calendar-sync-outline" label={t('planExchange.group')} />
      <SwitchRow
        title={t('planExchange.switch')}
        description={t('planExchange.switchHint')}
        value={exchange.on || offer !== null}
        disabled={busy || exchange.leaving}
        onValueChange={onSwitch}
        testID="plan-settings-exchange-switch"
      />
      <View style={styles.block}>
        <Txt
          role="caption"
          tone="secondary"
          style={styles.line}
          testID="plan-settings-exchange-status"
        >
          {calendarRefused ? t('planExchange.calendarRefused') : status}
        </Txt>
      </View>
      {servicesLine ? (
        <View style={styles.block}>
          <Txt
            role="caption"
            tone="secondary"
            numberOfLines={1}
            style={styles.line}
            testID="plan-settings-exchange-services"
          >
            {servicesLine}
          </Txt>
          <Txt role="caption" tone="secondary" style={styles.line}>
            {t('planExchange.servicesHelp')}
          </Txt>
        </View>
      ) : null}
      {offer ? (
        <PlanExchangeOffer
          offer={offer}
          busy={busy}
          onCancel={() => setOffer(null)}
          onContinue={(choice) => void turnOn(choice)}
        />
      ) : null}
      {pairingsStay ? (
        <View style={styles.block}>
          <Stack row gap="sm" justify="between" align="center">
            <Txt role="body" testID="plan-settings-pairings-stay">
              {t('planExchange.pairingsStay')}
            </Txt>
            <Button
              testID="plan-settings-pairings-allow"
              label={t('planExchange.allow')}
              variant="ghost"
              disabled={activities.isUpgrading}
              onPress={() => void activities.upgradePermissions()}
            />
          </Stack>
        </View>
      ) : null}
    </SettingsCard>
  );
}

const styles = StyleSheet.create({
  block: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  line: {
    ...typography.label,
    textTransform: 'none',
  },
});
