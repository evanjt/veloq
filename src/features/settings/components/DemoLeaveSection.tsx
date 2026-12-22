import React from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { useAuthStore } from '@/shared/app/AuthStore';
import { sourceFor } from '@/shared/app/source';
import { colors, darkColors, iconSize } from '@/theme';
import { confirmAction } from '@/shared/ui/dialog';
import { Icon } from '@/shared/ui/Icon';
import { Row } from '@/shared/ui/Row';
import { Txt } from '@/shared/ui/Txt';
import { useEndSession } from '../hooks/useEndSession';
import { settingsStyles } from './settingsStyles';
import { SettingsCard } from './SettingsCard';

/**
 * Leave demo, in a card of its own at the foot of the account page. It is drawn only in a demo,
 * whose confirm says nothing from the demo is kept, so the library is wiped with the session.
 */
export function DemoLeaveSection() {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const authMethod = useAuthStore((state) => state.authMethod);
  const finishLogout = useEndSession();

  if (sourceFor({ authMethod })?.id !== 'demo') return null;

  const handleLeaveDemo = () => {
    confirmAction({
      title: t('alerts.leaveDemoTitle'),
      message: t('alerts.leaveDemoMessage'),
      confirmLabel: t('alerts.leaveDemoConfirm'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: () => {
        finishLogout(true);
      },
    });
  };

  return (
    <SettingsCard testID="settings-demo-leave-section">
      <Row
        testID="settings-logout-button"
        behaviour="act"
        onPress={handleLeaveDemo}
        accessibilityLabel={t('settings.leaveDemo')}
      >
        <Icon
          name="logout"
          size={iconSize.lg}
          color={isDark ? darkColors.textSecondary : colors.textSecondary}
        />
        <Txt style={settingsStyles.actionRowFill}>{t('settings.leaveDemo')}</Txt>
      </Row>
    </SettingsCard>
  );
}
