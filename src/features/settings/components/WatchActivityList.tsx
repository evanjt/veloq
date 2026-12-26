/**
 * The activities the watch holds that Veloq lacks, newest first, with Import all and a pick of
 * single ones. Files the library probably holds are counted on their own line, never in Import
 * all's number. The engine decides which are new, and this only renders and hands them back.
 */

import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { FfiWatchFile } from 'veloqrs';

import { Button, Row } from '@/shared/ui';

interface Props {
  /** The watch's own name, which the screen shows above the list. */
  watchName: string | null;
  fresh: readonly FfiWatchFile[];
  probablyHeld: number;
  busy: boolean;
  /** Called with exactly the files to copy and scan. */
  onImport: (files: readonly FfiWatchFile[]) => void;
}

export function WatchActivityList({ watchName, fresh, probablyHeld, busy, onImport }: Props) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());

  const toggle = useCallback((name: string) => {
    setPicked((now) => {
      const next = new Set(now);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  }, []);

  const importPicked = useCallback(
    () => onImport(fresh.filter((f) => picked.has(f.file.name))),
    [fresh, picked, onImport]
  );

  return (
    <View testID="watch-activity-list">
      {watchName ? <Text variant="titleMedium">{watchName}</Text> : null}
      <Text variant="labelLarge">{t('watchImport.listTitle')}</Text>
      {fresh.length === 0 ? <Text>{t('watchImport.nothingNew')}</Text> : null}
      {fresh.map((answer) => (
        <Row key={`${answer.file.folder}/${answer.file.name}`}>
          <Button
            testID={`watch-pick-${answer.file.name}`}
            label={answer.file.name}
            accessibilityLabel={t('watchImport.pick', { name: answer.file.name })}
            variant={picked.has(answer.file.name) ? 'primary' : 'ghost'}
            size="sm"
            disabled={busy}
            onPress={() => toggle(answer.file.name)}
          />
        </Row>
      ))}
      {probablyHeld > 0 ? (
        <Text testID="watch-probably-held">
          {t('watchImport.probablyHeld', { count: probablyHeld })}
        </Text>
      ) : null}
      {fresh.length > 0 ? (
        <Button
          testID="watch-import-all"
          label={t('watchImport.importAll', { count: fresh.length })}
          onPress={() => onImport(fresh)}
          disabled={busy}
        />
      ) : null}
      {picked.size > 0 ? (
        <Button
          testID="watch-import-picked"
          label={t('watchImport.importPicked', { count: picked.size })}
          onPress={importPicked}
          disabled={busy}
          variant="ghost"
        />
      ) : null}
    </View>
  );
}
