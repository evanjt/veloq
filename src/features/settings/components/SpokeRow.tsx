import React from 'react';
import { useTranslation } from 'react-i18next';
import { NavRow } from '@/shared/ui';
import { navigateTo } from '@/shared/app/navigation';
import { SCREEN_HEADERS, headerTitleOf } from '@/shared/app/screenHeaders';

/** The root-stack screens the settings hub and its developer group open. */
type SpokeRoute =
  | 'display-settings'
  | 'map-settings'
  | 'summary-card-settings'
  | 'athlete-thresholds'
  | 'recording-settings'
  | 'sensor-settings'
  | 'notification-settings'
  | 'plan-settings'
  | 'detection-settings'
  | 'backup-settings'
  | 'linked-devices'
  | 'app-lock-settings'
  | 'import-collection'
  | 'cache-settings'
  | 'experimental';

interface SpokeRowProps {
  /** The root-stack route the row opens, which is also where its title comes from. */
  route: SpokeRoute;
  icon: React.ComponentProps<typeof NavRow>['icon'];
  subtitle?: string | undefined;
  /** `danger` draws the icon and subtitle in the error tone, for a state that blocks a backup. */
  tone?: 'danger' | undefined;
  testID: string;
}

/**
 * A hub row titled from the header of the screen it opens, so the row and the
 * screen cannot carry two names for one place.
 */
export function SpokeRow({ route, icon, subtitle, tone, testID }: SpokeRowProps) {
  const { t } = useTranslation();
  return (
    <NavRow
      icon={icon}
      title={headerTitleOf(SCREEN_HEADERS[route], t)}
      subtitle={subtitle}
      tone={tone}
      onPress={() => navigateTo(`/${route}`)}
      testID={testID}
    />
  );
}
