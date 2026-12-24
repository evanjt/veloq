import React, { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { settings } from 'veloqrs';

import { goBack } from '@/shared/app/navigation';
import { Button, Row, SheetHeader, SheetScrollView, Txt } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { PURPOSES, writePurpose } from '@/features/settings';
import { runSettingCommand } from '@/shared/storage/settingsStorage';
import { layout, spacing } from '@/theme';

/**
 * What the app is used for, a sheet route the Display row opens. The engine holds the choice, so a
 * press writes it through the engine command and the sheet reads the state back. While a screen
 * is edited away from the purpose, Reset writes the current purpose again, which the engine takes
 * as a reset of those screens.
 */
function PurposeSheetContent() {
  const { t } = useTranslation();
  const [state, setState] = useState(() => settings.getPurposeState());

  const write = useCallback((name: string) => {
    if (!runSettingCommand(() => writePurpose(name))) return;
    setState(settings.getPurposeState());
  }, []);

  if (!state) return null;

  return (
    <SheetScrollView testID="purpose-sheet" contentContainerStyle={styles.body}>
      <SheetHeader
        title={t('layout.purposeTitle')}
        onCancel={() => goBack()}
        cancelTestID="purpose-sheet-cancel"
      />
      {PURPOSES.map(({ name, label, description }) => (
        <Row
          key={name}
          behaviour="select"
          testID={`purpose-${name}`}
          selected={state.purpose === name}
          accessibilityLabel={`${t(label)}, ${t(description)}`}
          onPress={() => write(name)}
        >
          <View style={styles.text}>
            <Txt>{t(label)}</Txt>
            <Txt role="bodySmall" tone="secondary">
              {t(description)}
            </Txt>
          </View>
        </Row>
      ))}
      {state.custom ? (
        <Button
          testID="purpose-reset"
          label={t('layout.purposeReset')}
          variant="ghost"
          onPress={() => write(state.purpose)}
          style={styles.reset}
        />
      ) : null}
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding },
  text: { flex: 1 },
  reset: { marginTop: spacing.md, alignSelf: 'flex-start' },
});

export default withScreenBoundary(PurposeSheetContent, 'Purpose');
