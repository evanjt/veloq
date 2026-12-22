/**
 * The app lock's settings: the switch, how long to stay away before it asks again, and what the
 * lock does and does not protect. Turning it on or off, and choosing a longer time away, ask the
 * phone's own lock first, so someone holding an unlocked phone cannot loosen it. A refusal
 * changes nothing.
 */

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import {
  appUnlock,
  deviceHasScreenLock,
  type DeviceUnlockResult,
} from '@/features/settings/lib/deviceAuthentication';
import {
  requestUnlock,
  screenshotsBlockedWhileOn,
  setAppLockSettings,
  useAppLock,
} from '@/shared/app/appLock';
import { Row, RowGroup, SwitchRow, Txt } from '@/shared/ui';
import { spacing } from '@/theme';

import { SettingsCard } from './SettingsCard';

const MINUTE = 60_000;
const DEFAULT_ASK_AFTER_MS = MINUTE;

/** The choices for how long Veloq may stay in the background before it asks again. */
export const ASK_AFTER_CHOICES = [
  { id: 'every', ms: 0 },
  { id: '1m', ms: MINUTE },
  { id: '5m', ms: 5 * MINUTE },
  { id: '15m', ms: 15 * MINUTE },
] as const;

interface AppLockSectionProps {
  unlock?: () => Promise<DeviceUnlockResult>;
  hasScreenLock?: () => Promise<boolean>;
}

export function AppLockSection({
  unlock = appUnlock,
  hasScreenLock = deviceHasScreenLock,
}: AppLockSectionProps) {
  const { t } = useTranslation();
  const on = useAppLock((s) => s.on);
  const askAfterMs = useAppLock((s) => s.askAfterMs);
  const [screenLock, setScreenLock] = useState(true);

  useEffect(() => {
    let live = true;
    void hasScreenLock().then((has) => {
      if (live) setScreenLock(has);
    });
    return () => {
      live = false;
    };
  }, [hasScreenLock]);

  const confirmed = async (): Promise<boolean> => (await requestUnlock(unlock)) === 'unlocked';

  const toggle = async (next: boolean) => {
    if (!(await confirmed())) return;
    setAppLockSettings({ on: next, askAfterMs: next ? DEFAULT_ASK_AFTER_MS : askAfterMs });
  };

  const choose = async (ms: number) => {
    if (ms === askAfterMs) return;
    if (ms > askAfterMs && !(await confirmed())) return;
    setAppLockSettings({ on: true, askAfterMs: ms });
  };

  const disabled = !screenLock && !on;

  return (
    <>
      <SettingsCard>
        <SwitchRow
          testID="app-lock-switch"
          title={t('appLock.settings.switch')}
          description={
            disabled ? t('appLock.settings.noScreenLock') : t('appLock.settings.switchHint')
          }
          descriptionTestID={disabled ? 'app-lock-no-screen-lock' : undefined}
          value={on}
          disabled={disabled}
          onValueChange={(next) => void toggle(next)}
        />
      </SettingsCard>
      {on ? (
        <SettingsCard>
          <RowGroup inset="edge">
            {ASK_AFTER_CHOICES.map((choice) => (
              <Row
                key={choice.id}
                testID={`app-lock-ask-${choice.id}`}
                behaviour="select"
                selected={choice.ms === askAfterMs}
                accessibilityLabel={t(`appLock.settings.ask.${choice.id}`)}
                onPress={() => void choose(choice.ms)}
              >
                <Txt role="body">{t(`appLock.settings.ask.${choice.id}`)}</Txt>
              </Row>
            ))}
          </RowGroup>
        </SettingsCard>
      ) : null}
      <SettingsCard padding="md" gap={spacing.sm}>
        <Txt role="body">{t('appLock.settings.protects')}</Txt>
        <Txt role="body">{t('appLock.settings.recording')}</Txt>
        <Txt role="body">{t('appLock.settings.surfaces')}</Txt>
        {Platform.OS === 'android' && screenshotsBlockedWhileOn() ? (
          <Txt role="body" testID="app-lock-screenshots">
            {t('appLock.settings.screenshots')}
          </Txt>
        ) : null}
      </SettingsCard>
    </>
  );
}
