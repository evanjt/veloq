/**
 * The held backup that waits for its recovery key, as a card on the feed and a row in
 * Backup & restore. Both name the backup and answer it the same two ways.
 */
import React from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Row, Txt } from '@/shared/ui';
import { ButtonRow } from '@/shared/ui/ButtonRow';
import { Icon } from '@/shared/ui/Icon';
import { RowDivider } from '@/shared/ui/RowGroup';
import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize } from '@/theme';
import { OfferCard, OfferLine } from '@/shared/ui/OfferCard';
import { formatFullDate } from '@/shared/format/format';

import { backupStyles } from './backup/backupStyles';
import { useHeldImportWaiting } from '../hooks/useHeldImportWaiting';
import type { WaitingHeldImport } from '../lib/heldImport';

const PLACE_KEYS = {
  webdav: 'backup.heldKeyPlaceWebdav',
  googleDrive: 'backup.heldKeyPlaceGoogleDrive',
  icloud: 'backup.heldKeyPlaceIcloud',
  local: 'backup.heldKeyPlacePhone',
  folder: 'backup.heldKeyPlaceFolder',
} as const;

function useWaitingText(waiting: WaitingHeldImport) {
  const { t } = useTranslation();
  const placeKey =
    waiting.carrierId && waiting.carrierId in PLACE_KEYS
      ? PLACE_KEYS[waiting.carrierId as keyof typeof PLACE_KEYS]
      : undefined;
  return {
    body: waiting.day
      ? t('backup.heldKeyBody', { date: formatFullDate(waiting.day) })
      : t('backup.heldKeyBodyUndated'),
    place: placeKey ? t(placeKey) : null,
  };
}

/** The feed card. Nothing draws while no backup waits. */
export function HeldKeyCard() {
  const { waiting, enterKey, discard } = useHeldImportWaiting();
  if (!waiting) return null;
  return <HeldKeyCardView waiting={waiting} onEnterKey={enterKey} onDiscard={discard} />;
}

interface ViewProps {
  waiting: WaitingHeldImport;
  onEnterKey: () => void;
  onDiscard: () => void;
}

export function HeldKeyCardView({ waiting, onEnterKey, onDiscard }: ViewProps) {
  const { t } = useTranslation();
  const text = useWaitingText(waiting);
  return (
    <OfferCard
      testID="held-key-card"
      icon="key-outline"
      title={t('backup.heldKeyTitle')}
      dismiss={{
        testID: 'held-key-discard',
        label: t('backup.discardImport'),
        onPress: onDiscard,
      }}
      actions={[{ testID: 'held-key-enter', label: t('backup.heldKeyEnter'), onPress: onEnterKey }]}
    >
      <OfferLine testID="held-key-body">{text.body}</OfferLine>
      {text.place ? <OfferLine>{text.place}</OfferLine> : null}
    </OfferCard>
  );
}

/** The Backup & restore row, drawn inside that screen's card. Nothing draws while none waits. */
export function HeldKeyRow() {
  const { waiting, enterKey, discard } = useHeldImportWaiting();
  if (!waiting) return null;
  return <HeldKeyRowView waiting={waiting} onEnterKey={enterKey} onDiscard={discard} />;
}

export function HeldKeyRowView({ waiting, onEnterKey, onDiscard }: ViewProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const text = useWaitingText(waiting);
  return (
    <>
      <RowDivider />
      <Row testID="held-key-row">
        <Icon
          name="key-outline"
          size={iconSize.lg}
          color={isDark ? darkColors.textSecondary : colors.textSecondary}
        />
        <View style={backupStyles.fill}>
          <Txt testID="held-key-row-body" role="body">
            {text.body}
          </Txt>
          {text.place ? (
            <Txt role="caption" tone="secondary">
              {text.place}
            </Txt>
          ) : null}
          <ButtonRow
            actions={[
              {
                testID: 'held-key-row-enter',
                label: t('backup.heldKeyEnter'),
                variant: 'secondary',
                size: 'sm',
                onPress: onEnterKey,
              },
              {
                testID: 'held-key-row-discard',
                label: t('backup.discardImport'),
                variant: 'ghost',
                size: 'sm',
                onPress: onDiscard,
              },
            ]}
          />
        </View>
      </Row>
    </>
  );
}
