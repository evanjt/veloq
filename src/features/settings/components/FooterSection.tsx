import React from 'react';
import { useTranslation } from 'react-i18next';
import { navigateTo } from '@/shared/app/navigation';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { NavRow, RowGroup, SectionTitle } from '@/shared/ui';
import { SettingsCard } from './SettingsCard';
import { settingsStyles } from './settingsStyles';

export function FooterSection() {
  const { t } = useTranslation();

  return (
    <>
      <SectionTitle level="group" testID="settings-group-about" style={settingsStyles.groupLabel}>
        {t('settings.groupAbout')}
      </SectionTitle>
      <SettingsCard>
        <RowGroup>
          <NavRow
            testID="settings-app-tour"
            icon="compass-outline"
            title={t('settings.appTour')}
            onPress={() => useWhatsNewStore.getState().startTour('tutorial')}
          />
          <NavRow
            testID="settings-release-notes"
            icon="newspaper-variant-outline"
            title={t('settings.releaseNotes')}
            onPress={() => useWhatsNewStore.getState().startTour('whatsNew')}
          />
          <NavRow
            testID="settings-about"
            icon="information-outline"
            title={t('about.title')}
            onPress={() => navigateTo('/about')}
          />
        </RowGroup>
      </SettingsCard>
    </>
  );
}
