import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { SheetHeader } from '@/shared/ui/SheetHeader';
import { layout } from '@/theme';
import { WebdavConfigForm } from './WebdavConfigForm';

interface WebdavSheetProps {
  /** Leaves the sheet. The form keeps its own Done, Cancel and Remove for the details. */
  onClose: () => void;
}

// The page behind the sheet reads the stored server when the sheet closes.
const noop = () => {};

/** The WebDAV server form with its scan and connection test, the body of the WebDAV sheet route. */
export function WebdavSheet({ onClose }: WebdavSheetProps) {
  const { t } = useTranslation();
  return (
    <View testID="webdav-sheet">
      <SheetHeader
        title={t('backupDestinations.webdav')}
        onClose={onClose}
        closeTestID="webdav-sheet-close"
      />
      <View style={styles.body}>
        <WebdavConfigForm onConfigChange={noop} onRemoved={noop} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingBottom: layout.screenPadding },
});
