import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { FfiExchangeOffer, FfiExchangeOfferEntry } from 'veloqrs';

import { lineName } from '@/features/fitness';
import { formatShortDateWithWeekday } from '@/shared/format/format';
import { Button, Row, Stack, Txt } from '@/shared/ui';
import { spacing } from '@/theme';

/** What the athlete ticked: the entries by line id, and the pairings made before. */
export interface ExchangeChoice {
  lines: string[];
  pairings: boolean;
}

interface PlanExchangeOfferProps {
  offer: FfiExchangeOffer;
  busy: boolean;
  onCancel: () => void;
  onContinue: (choice: ExchangeChoice) => void;
}

const box = (on: boolean) => (on ? 'checkbox-marked-outline' : 'checkbox-blank-outline');

/**
 * The list turning the exchange on opens: coming entries ticked, each with its box, and the past
 * entries, the entries changed while it was off and the pairings made before, each folded and
 * unticked. An entry already there is counted on the page, never listed as new.
 */
export function PlanExchangeOffer({ offer, busy, onCancel, onContinue }: PlanExchangeOfferProps) {
  const { t } = useTranslation();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(
    () => new Set(offer.coming.map((entry) => entry.lineId))
  );
  const [pairings, setPairings] = useState(false);
  const [open, setOpen] = useState<'past' | 'changed' | null>(null);

  const toggle = (ids: readonly string[], on: boolean) =>
    setTicked((held) => {
      const next = new Set(held);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });
  const ids = (entries: readonly FfiExchangeOfferEntry[]) => entries.map((entry) => entry.lineId);
  const allOn = (entries: readonly FfiExchangeOfferEntry[]) =>
    entries.length > 0 && entries.every((entry) => ticked.has(entry.lineId));
  const count = useMemo(() => ticked.size, [ticked]);

  const entryRow = (entry: FfiExchangeOfferEntry) => {
    const on = ticked.has(entry.lineId);
    const name = lineName(entry, t);
    const day = formatShortDateWithWeekday(entry.day);
    return (
      <Row
        key={entry.lineId}
        testID={`plan-exchange-entry-${entry.lineId}`}
        behaviour="act"
        icon={box(on)}
        accessibilityLabel={`${day}, ${name}`}
        accessibilityValue={on ? t('common.on') : t('common.off')}
        onPress={() => toggle([entry.lineId], !on)}
      >
        <Txt role="body">{name}</Txt>
        <Txt role="caption" tone="secondary">
          {day}
        </Txt>
      </Row>
    );
  };

  const folded = (
    kind: 'past' | 'changed',
    entries: readonly FfiExchangeOfferEntry[],
    label: string
  ) => {
    if (entries.length === 0) return null;
    const on = allOn(entries);
    return (
      <>
        <Row
          testID={`plan-exchange-${kind}`}
          behaviour="act"
          icon={box(on)}
          accessibilityLabel={label}
          accessibilityValue={on ? t('common.on') : t('common.off')}
          onPress={() => toggle(ids(entries), !on)}
          action={
            <Button
              testID={`plan-exchange-${kind}-open`}
              label={open === kind ? t('planExchange.fold') : t('planExchange.show')}
              variant="ghost"
              onPress={() => setOpen(open === kind ? null : kind)}
            />
          }
        >
          <Txt role="body">{label}</Txt>
        </Row>
        {open === kind ? entries.map(entryRow) : null}
      </>
    );
  };

  const comingOn = allOn(offer.coming);
  return (
    <View style={styles.block} testID="plan-exchange-offer">
      <Stack gap="sm">
        <Txt role="bodyBold">{t('planExchange.listTitle')}</Txt>
        <Stack row gap="sm" justify="between">
          <Txt role="body" testID="plan-exchange-count">
            {t('planExchange.willGo', { count })}
          </Txt>
          {offer.coming.length > 0 ? (
            <Button
              testID="plan-exchange-all"
              label={t('planExchange.all')}
              variant="ghost"
              onPress={() => toggle(ids(offer.coming), !comingOn)}
            />
          ) : null}
        </Stack>
        {offer.coming.map(entryRow)}
        {folded('past', offer.past, t('planExchange.past', { count: offer.past.length }))}
        {folded(
          'changed',
          offer.changed,
          t('planExchange.changed', { count: offer.changed.length })
        )}
        {offer.pairings > 0 ? (
          <Row
            testID="plan-exchange-pairings"
            behaviour="act"
            icon={box(pairings)}
            accessibilityLabel={t('planExchange.pairings', { count: offer.pairings })}
            accessibilityValue={pairings ? t('common.on') : t('common.off')}
            onPress={() => setPairings((on) => !on)}
          >
            <Txt role="body">{t('planExchange.pairings', { count: offer.pairings })}</Txt>
          </Row>
        ) : null}
        <Txt role="caption" tone="secondary" testID="plan-exchange-fields">
          {t('planExchange.fields')}
        </Txt>
        <Stack row gap="sm" justify="between">
          <Button
            testID="plan-exchange-cancel"
            label={t('planExchange.notNow')}
            variant="ghost"
            disabled={busy}
            onPress={onCancel}
          />
          <Button
            testID="plan-exchange-continue"
            label={t('planExchange.continue')}
            disabled={busy}
            onPress={() => onContinue({ lines: [...ticked], pairings })}
          />
        </Stack>
      </Stack>
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
});
