import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { settings } from 'veloqrs';

import { navigateTo } from '@/shared/app/navigation';
import { NavRow } from '@/shared/ui';
import { PURPOSES, subscribePurposeWritten } from '../lib/purposes';
import { SettingsCard } from './SettingsCard';

/**
 * The Display row for what the app is used for, which sets every screen's block layout. Its value
 * names the purpose and says whether the engine inferred it or screens were edited away from it.
 * The engine holds the choice, so this reads its state and keeps no copy of the rule; the choice
 * itself is made in the purpose sheet the row opens.
 */
export function PurposeChooser() {
  const { t } = useTranslation();
  const [state, setState] = useState(() => settings.getPurposeState());

  useEffect(() => subscribePurposeWritten(() => setState(settings.getPurposeState())), []);

  if (!state) return null;
  const label = PURPOSES.find((p) => p.name === state.purpose)?.label;
  const note = state.custom
    ? t('layout.purposeCustom')
    : state.inferred
      ? t('layout.purposeInferred')
      : null;
  const value = [label ? t(label) : state.purpose, note].filter(Boolean).join(' · ');

  return (
    <SettingsCard testID="purpose-card">
      <NavRow
        icon="tune-variant"
        title={t('layout.purposeTitle')}
        subtitle={value}
        onPress={() => navigateTo('/sheets/purpose')}
        testID="purpose-row"
      />
    </SettingsCard>
  );
}
