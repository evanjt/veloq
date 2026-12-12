import React from 'react';
import { View, StyleSheet } from 'react-native';

import { useTheme } from '@/shared/app';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { ExplanationBody, SheetHeader, SheetScrollView } from '@/shared/ui';
import { Txt } from '@/shared/ui/Txt';
import { goBack } from '@/shared/app/navigation';
import { layout, spacing, themedStyles } from '@/theme';

/** An explanation of how something works, a sheet route opened with `openExplainer` that returns nothing. */

function ExplainerSheetContent() {
  const { isDark } = useTheme();
  const styles = themedStyles(makeStyles, isDark);
  const { input } = useSheetRequest<'sheets/explainer'>();
  if (!input) return null;

  const paragraphs = (input.body ?? '')
    .split(/\n\s*\n/)
    .filter((paragraph) => paragraph.trim() !== '');

  return (
    <SheetScrollView testID="explainer-sheet" contentContainerStyle={styles.sheet}>
      <SheetHeader
        title={input.title}
        onClose={() => goBack()}
        closeTestID="explainer-sheet-close"
      />
      <View style={styles.body}>
        {input.explanation ? (
          <ExplanationBody explanation={input.explanation} />
        ) : (
          paragraphs.map((paragraph, i) => <Txt key={i}>{paragraph.trim()}</Txt>)
        )}
      </View>
    </SheetScrollView>
  );
}

export default withScreenBoundary(ExplainerSheetContent, 'Explainer');

const makeStyles = () =>
  StyleSheet.create({
    sheet: {
      paddingBottom: layout.screenPadding,
    },
    body: {
      paddingHorizontal: layout.screenPadding,
      gap: spacing.sm,
    },
  });
