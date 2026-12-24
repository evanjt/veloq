/**
 * The lift page's pairing control: for a lift this phone recorded, pair it with a recording of
 * the same workout from elsewhere on its day, or part a pair back into two.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { activities, type FfiLiftPairing } from 'veloqrs';

import { Button } from '@/shared/ui/Button';
import { inform } from '@/shared/ui/dialog';
import { Row } from '@/shared/ui/Row';
import { Stack } from '@/shared/ui/Stack';
import { Txt } from '@/shared/ui/Txt';
import { formatClockAt, formatDuration } from '@/shared/format/format';
import { getIntlLocale } from '@/shared/format/locale';
import { isSourceNameKey } from '@/shared/format/syncErrorReason';
import type { TranslationResource } from '@/i18n/types';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';

interface LiftPairingControlProps {
  activityId: string;
  pairing: FfiLiftPairing;
  /** The pair now lives under `key`: the page opens it, or reads its own again when it is this one. */
  onChanged: (key: string) => void;
}

type LiftPairingRefusal = Extract<
  Awaited<ReturnType<typeof activities.pairLift>>,
  { ok: false }
>['reason'];

const REFUSAL_KEYS: Record<
  LiftPairingRefusal,
  `strength.refusal.${keyof TranslationResource['strength']['refusal']}`
> = {
  notPhoneLift: 'strength.refusal.notPhoneLift',
  notPartner: 'strength.refusal.notPartner',
  notPaired: 'strength.refusal.notPaired',
  noFile: 'strength.refusal.noFile',
  notReady: 'strength.refusal.notReady',
  other: 'strength.refusal.other',
};

export function LiftPairingControl({ activityId, pairing, onChanged }: LiftPairingControlProps) {
  const { t } = useTranslation();
  const [choosing, setChoosing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  if (pairing.paired) {
    const source = isSourceNameKey(pairing.source) ? t(pairing.source) : t('strength.otherSource');
    return (
      <Stack gap="sm" testID="lift-pairing">
        <Txt role="bodySmall" testID="lift-pair-note">
          {t('strength.pairedNote', { source })}
        </Txt>
        {pairing.intervalsCopies >= 2 ? (
          <Txt role="bodySmall" testID="lift-intervals-twice">
            {t('strength.intervalsTwice')}
          </Txt>
        ) : null}
        {pairing.canPart ? (
          <Button
            label={t('strength.unpair')}
            variant="secondary"
            size="sm"
            testID="lift-unpair"
            onPress={async () => {
              const parted = await activities.partLift(activityId);
              if (parted.ok) onChanged(activityId);
              else
                inform({
                  title: t('strength.unpairFailed'),
                  message: t(REFUSAL_KEYS[parted.reason]),
                });
            }}
          />
        ) : (
          <Txt role="bodySmall" testID="lift-cannot-unpair">
            {t('strength.cannotUnpair')}
          </Txt>
        )}
      </Stack>
    );
  }

  if (pairing.partners.length === 0) return null;
  const locale = getIntlLocale();
  const chosen = pairing.partners.find((partner) => partner.activityId === selected);
  const sourceName = isSourceNameKey(chosen?.source) ? t(chosen.source) : t('strength.otherSource');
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
      {choosing ? (
        <>
          {pairing.partners.map((partner) => {
            const start = formatClockAt(
              wallClockSecondsToLocalDate(Number(partner.startLocal)),
              locale
            );
            const length =
              partner.elapsedSecs != null ? formatDuration(Number(partner.elapsedSecs)) : null;
            const title = partner.name || partner.sport;
            const when = length ? `${start} · ${length}` : start;
            return (
              <Row
                key={partner.activityId}
                behaviour="select"
                selected={selected === partner.activityId}
                accessibilityLabel={`${title}, ${when}`}
                testID={`lift-partner-${partner.activityId}`}
                onPress={() => setSelected(partner.activityId)}
              >
                <Txt role="body">{title}</Txt>
                <Txt role="bodySmall">{when}</Txt>
              </Row>
            );
          })}
          <Txt role="bodySmall" testID="lift-pair-explain">
            {t('strength.pairExplain', { source: sourceName })}
          </Txt>
          <Button
            label={t('strength.pairConfirm')}
            size="sm"
            disabled={selected === null}
            testID="lift-pair-confirm"
            onPress={async () => {
              if (selected === null) return;
              const paired = await activities.pairLift(activityId, selected);
              if (paired.ok) onChanged(paired.key);
              else
                inform({
                  title: t('strength.pairFailed'),
                  message: t(REFUSAL_KEYS[paired.reason]),
                });
            }}
          />
        </>
      ) : null}
    </Stack>
  );
}
