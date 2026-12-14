import React from 'react';
import { ScreenSafeAreaView } from '@/shared/ui';
import { useSportPreference, type PrimarySport } from '@/features/fitness';
import { useLanguageStore } from '@/shared/app/LanguageStore';
import {
  setThemePreference,
  useThemePreferenceStore,
  type ThemePreference,
} from '@/shared/app/ThemeProvider';
import { useUnitPreference, type UnitPreference } from '@/shared/app/UnitPreferenceStore';
import { DisplaySettings, PurposeChooser, SettingsScreen } from '@/features/settings';
import { useFormDisplay, type FormDisplay } from '@/features/settings/hooks/useFormDisplay';
import { useComputedFigures } from '@/features/settings/hooks/useComputedFigures';
import { useAthlete } from '@/shared/app/useAthlete';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function DisplaySettingsScreenContent() {
  const themePreference = useThemePreferenceStore((s) => s.preference);
  const primarySport = useSportPreference((s) => s.primarySport);
  const setPrimarySport = useSportPreference((s) => s.setPrimarySport);
  const language = useLanguageStore((s) => s.language);
  const unitPreference = useUnitPreference((s) => s.unitPreference);
  const setUnitPreference = useUnitPreference((s) => s.setUnitPreference);
  const resolvedUnitSystem = useUnitPreference((s) => s.resolvedUnitSystem);
  const [formDisplay, setFormDisplay] = useFormDisplay();
  const [computedFigures, setComputedFigures] = useComputedFigures();
  const { data: athlete } = useAthlete();

  return (
    <ScreenSafeAreaView testID="display-settings-screen">
      <SettingsScreen>
        <DisplaySettings
          themePreference={themePreference}
          onThemeChange={(v) => setThemePreference(v as ThemePreference)}
          unitPreference={unitPreference}
          onUnitChange={(v) => setUnitPreference(v as UnitPreference)}
          formDisplay={formDisplay}
          onFormDisplayChange={(v) => void setFormDisplay(v as FormDisplay)}
          computedFigures={computedFigures}
          onComputedFiguresChange={(v) => void setComputedFigures(v)}
          profileFormAsPercent={athlete?.formAsPercent ?? null}
          resolvedUnitSystem={resolvedUnitSystem}
          primarySport={primarySport}
          onSportChange={(v) => setPrimarySport(v as PrimarySport)}
          language={language ?? 'en-GB'}
        />
        <PurposeChooser />
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

export default withScreenBoundary(DisplaySettingsScreenContent, 'DisplaySettings');
