import React from 'react';
import { useTranslation } from 'react-i18next';

import { useLanguageStore } from '@/shared/app/LanguageStore';
import { goBack } from '@/shared/app/navigation';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { LanguageList, SheetHeader, SheetScrollView } from '@/shared/ui';

/** The app language, a sheet route the Display row opens. A chosen language is stored and the sheet is left. */

function LanguageSheetContent() {
  const { t } = useTranslation();
  const language = useLanguageStore((s) => s.language);
  const setLanguage = useLanguageStore((s) => s.setLanguage);

  return (
    <SheetScrollView testID="language-sheet">
      <SheetHeader
        title={t('settings.language')}
        onCancel={() => goBack()}
        cancelTestID="language-sheet-cancel"
      />
      <LanguageList
        language={language}
        onSelect={async (value) => {
          await setLanguage(value);
          goBack();
        }}
      />
    </SheetScrollView>
  );
}

export default withScreenBoundary(LanguageSheetContent, 'Language');
