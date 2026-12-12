import React from 'react';
import { useTranslation } from 'react-i18next';

import { goBack } from '@/shared/app/navigation';
import { ExportPrivacyRow } from '@/features/settings';
import { SheetHeader, SheetScrollView } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/** The export home: its map, suggestion and radius controls, opened from the backup screen's Leave home out row. */
function HomePrivacySheetContent() {
  const { t } = useTranslation();
  return (
    <>
      <SheetHeader
        title={t('settings.exportPrivacyRowTitle', 'Leave home out')}
        onClose={() => goBack()}
        closeTestID="home-privacy-close"
      />
      <SheetScrollView>
        <ExportPrivacyRow />
      </SheetScrollView>
    </>
  );
}

export default withScreenBoundary(HomePrivacySheetContent, 'Home privacy');
