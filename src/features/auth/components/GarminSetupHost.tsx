import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GarminKeyStatus } from 'veloqrs';

import { openExternal } from '@/shared/app/openExternal';
import { useAuthStore } from '@/shared/app/AuthStore';
import { readPendingGarminSetup, setPendingGarminSetup } from '@/shared/app/pendingGarminSetup';
import { connectGarminKey, GARMIN_KEY_PAGE } from '@/features/settings';
import { GarminKeySheet } from './GarminKeySheet';

const STATUS_KEY = {
  [GarminKeyStatus.Connected]: 'garmin.statusConnected',
  [GarminKeyStatus.Rejected]: 'garmin.statusRejected',
  [GarminKeyStatus.Malformed]: 'garmin.statusMalformed',
  [GarminKeyStatus.Unreachable]: 'garmin.statusUnreachable',
  [GarminKeyStatus.NoActivityAccess]: 'garmin.statusNoActivityAccess',
} as const;

/**
 * Opens the Garmin key sheet once intervals.icu has signed in, for an athlete who
 * chose to set up both. The key goes through the connector, which adds Garmin
 * beside the intervals.icu token and never replaces it.
 */
export function GarminSetupHost() {
  const { t } = useTranslation();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const authMethod = useAuthStore((state) => state.authMethod);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated || authMethod !== 'oauth') return undefined;
    let live = true;
    void readPendingGarminSetup().then((pending) => {
      if (live && pending) setOpen(true);
    });
    return () => {
      live = false;
    };
  }, [isAuthenticated, authMethod]);

  const close = useCallback(() => {
    setOpen(false);
    setError(null);
    void setPendingGarminSetup(false);
  }, []);

  const submit = useCallback(
    async (key: string) => {
      setBusy(true);
      setError(null);
      try {
        const status = await connectGarminKey(key);
        if (status === GarminKeyStatus.Connected) close();
        else setError(t(STATUS_KEY[status]));
      } catch {
        setError(t('garmin.statusSaveFailed'));
      } finally {
        setBusy(false);
      }
    },
    [close, t]
  );

  return (
    <GarminKeySheet
      visible={open}
      title={t('login.startGarmin')}
      busy={busy}
      error={error}
      onSubmit={(key) => void submit(key)}
      onDismiss={close}
      dismissLabel={t('login.garminSheetSkip')}
      submitLabel={t('garmin.connect')}
      onOpenKeyPage={() => void openExternal(GARMIN_KEY_PAGE)}
    />
  );
}
