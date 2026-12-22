/**
 * The lift page's pairing control: for a lift this phone recorded, pair it with a recording of
 * the same workout from elsewhere on its day, or part a pair back into two.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { activities, type FfiLiftPairing } from 'veloqrs';

import { Button } from '@/shared/ui/Button';
import { inform } from '@/shared/ui/dialog';
import { NavRow } from '@/shared/ui/NavRow';
import { Stack } from '@/shared/ui/Stack';
import { Txt } from '@/shared/ui/Txt';
import { formatClockAt, formatDuration } from '@/shared/format/format';
import { getIntlLocale } from '@/shared/format/locale';

/** A wall-clock start in seconds, as the engine stores it, as the local date it names. */
function wallClock(seconds: number): Date {
  const utc = new Date(seconds * 1000);
  return new Date(
    utc.getUTCFullYear(),
    utc.getUTCMonth(),
    utc.getUTCDate(),
    utc.getUTCHours(),
    utc.getUTCMinutes()
  );
}

interface LiftPairingControlProps {
  activityId: string;
  pairing: FfiLiftPairing;
  /** The pair now lives under `key`: the page opens it, or reads its own again when it is this one. */
  onChanged: (key: string) => void;
}

export function LiftPairingControl({ activityId, pairing, onChanged }: LiftPairingControlProps) {
  const { t } = useTranslation();
  const [choosing, setChoosing] = useState(false);

  if (pairing.paired) {
    if (!pairing.canPart) return null;
    return (
      <Stack gap="sm" testID="lift-pairing">
        <Txt role="bodySmall">{t('strength.pairedWithWatch')}</Txt>
        <Button
          label={t('strength.unpair')}
          variant="secondary"
          size="sm"
          testID="lift-unpair"
          onPress={() => {
            const parted = activities.partLift(activityId);
            if (parted.ok) onChanged(activityId);
            else inform({ title: t('strength.unpairFailed'), message: parted.reason });
          }}
        />
      </Stack>
    );
  }

  if (pairing.partners.length === 0) return null;
  const locale = getIntlLocale();
  return (
    <Stack gap="sm" testID="lift-pairing">
      <Button
        label={t('strength.pairWithWatch')}
        variant="secondary"
        size="sm"
        expanded={choosing}
        testID="lift-pair"
        onPress={() => setChoosing((open) => !open)}
      />
      {choosing
        ? pairing.partners.map((partner) => {
            const start = formatClockAt(wallClock(Number(partner.startLocal)), locale);
            const length =
              partner.elapsedSecs != null ? formatDuration(Number(partner.elapsedSecs)) : null;
            return (
              <NavRow
                key={partner.activityId}
                title={partner.name || partner.sport}
                subtitle={length ? `${start} · ${length}` : start}
                testID={`lift-partner-${partner.activityId}`}
                onPress={() => {
                  const paired = activities.pairLift(activityId, partner.activityId);
                  if (paired.ok) onChanged(paired.key);
                  else inform({ title: t('strength.pairFailed'), message: paired.reason });
                }}
              />
            );
          })
        : null}
    </Stack>
  );
}
