import React from 'react';
import { StyleSheet, View } from 'react-native';
import { spacing } from '@/theme';
import { Card } from './Card';
import { CardHeader } from './CardHeader';
import { ExplanationBody } from './ExplanationBody';
import type { Explanation } from './explanation';

export type { Explanation, ExplanationLink, ExplanationRow } from './explanation';

interface ExplanationCardProps extends Explanation {
  testID?: string | undefined;
}

/**
 * The card a tab ends with: how its numbers are found, what each kind means and
 * where they come from.
 */
export function ExplanationCard({ title, rows, links, testID }: ExplanationCardProps) {
  return (
    <View testID={testID} style={styles.frame}>
      <Card variant="flat">
        <CardHeader title={title} />
        <ExplanationBody explanation={{ title, rows, links }} />
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    marginBottom: spacing.md,
  },
});
