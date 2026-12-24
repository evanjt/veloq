import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button, Row, Txt } from '@/shared/ui';
import { confirmAction, inform } from '@/shared/ui/dialog';
import { errorMessage } from '@/shared/format/errorMessage';
import {
  deleteRetiredAnyway,
  getRetiredRidesBack,
  readRetirementHolds,
  type RetirementHold,
} from '@/features/settings/lib/autobackup';
import { carrierName } from '@/features/settings/lib/backup/restorePoints';
import { backupStyles as styles } from './backupStyles';

/**
 * One plain line for each destination that keeps a retired key's set, with how many activities
 * hold it there, and the two ways out: restore those activities from the old packs, or delete the
 * old set anyway.
 */
export function RetiredKeyHolds() {
  const { t } = useTranslation();
  const [holds, setHolds] = useState<RetirementHold[]>(() => readRetirementHolds());
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => setHolds(readRetirementHolds()), []);

  const act = useCallback(
    async (work: () => Promise<unknown>) => {
      setBusy(true);
      try {
        await work();
      } catch (error) {
        inform({ title: t('backup.retiredHoldFailed'), message: errorMessage(error) });
      } finally {
        setBusy(false);
        refresh();
      }
    },
    [refresh, t]
  );

  if (holds.length === 0) return null;
  return (
    <View testID="backup-retired-holds">
      {holds.map((hold) => {
        const id = `${hold.keyId}-${hold.destination}`;
        const destination = carrierName(t, hold.destination);
        return (
          <Row key={id} testID={`backup-retired-hold-${id}`}>
            <View style={styles.fill}>
              <Txt testID={`backup-retired-hold-line-${id}`} role="caption" tone="secondary">
                {hold.reason === 'unreadable'
                  ? t('backup.retiredHoldUnreadable', { destination })
                  : t('backup.retiredHold', { count: hold.count, destination })}
              </Txt>
              <View style={styles.actions}>
                <Button
                  testID={`backup-retired-get-back-${id}`}
                  label={t('backup.retiredGetBack')}
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onPress={() =>
                    void act(async () => {
                      if (!(await getRetiredRidesBack(hold.keyId, hold.destination))) {
                        inform({
                          title: t('backup.retiredHoldFailed'),
                          message: t('backup.retiredGetBackFailed', { destination }),
                        });
                      }
                    })
                  }
                />
                <Button
                  testID={`backup-retired-delete-anyway-${id}`}
                  label={t('backup.retiredDeleteAnyway')}
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onPress={() =>
                    confirmAction({
                      title: t('backup.retiredDeleteAnywayTitle'),
                      message: t('backup.retiredDeleteAnywayMessage', { destination }),
                      confirmLabel: t('backup.retiredDeleteAnyway'),
                      cancelLabel: t('common.cancel'),
                      destructive: true,
                      onConfirm: () =>
                        void act(() => deleteRetiredAnyway(hold.keyId, hold.destination)),
                    })
                  }
                />
              </View>
            </View>
          </Row>
        );
      })}
    </View>
  );
}
