import React from 'react';
import { useTranslation } from 'react-i18next';

import { SettingsCard, settingsStyles } from '@/features/settings';
import { VELOQ_PRIVACY_URL } from '@/shared/app/supportLinks';
import { ExternalLinkRow, RowGroup, ScreenSafeAreaView, ScreenScrollView } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { Txt } from '@/shared/ui/Txt';
import { spacing } from '@/theme';

/**
 * The Health Connect data-use text, which the permission intents open with nobody signed in, and
 * the privacy policy beneath it. The data-use text is paragraphs separated by a blank line.
 */
function HealthDataScreenContent() {
  const { t } = useTranslation();
  return (
    <ScreenSafeAreaView testID="health-data-screen">
      <ScreenScrollView contentContainerStyle={settingsStyles.scrollContent}>
        <SettingsCard testID="health-data-text" padding="md" gap={spacing.sm}>
          {[...t('healthData.dataUse').split('\n\n'), t('healthData.policy')].map(
            (paragraph, index) => (
              <Txt key={index} tone="secondary">
                {paragraph}
              </Txt>
            )
          )}
        </SettingsCard>
        <SettingsCard>
          <RowGroup>
            <ExternalLinkRow
              testID="health-data-link-privacy"
              icon="shield-lock"
              label={t('about.veloqPrivacy')}
              url={VELOQ_PRIVACY_URL}
            />
          </RowGroup>
        </SettingsCard>
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(HealthDataScreenContent, 'HealthData');
