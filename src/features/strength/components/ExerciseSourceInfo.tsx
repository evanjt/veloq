import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Trans, useTranslation } from 'react-i18next';

import { openExternal } from '@/shared/app/openExternal';
import { InlineLink, Txt } from '@/shared/ui';
import { layout, spacing } from '@/theme';

export interface ExerciseSourceInfoInput {
  /** The profile carries a sex, so the body type is read from it rather than defaulted. */
  hasSex: boolean;
  /** The body type's name as shown, already translated. */
  bodyType: string;
}

// The dataset the muscle groups come from. Its name is the project's own and
// reads the same in every language.
const EXERCISE_DATASET = {
  name: 'free-exercise-db',
  url: 'https://github.com/yuhonas/free-exercise-db',
} as const;

/** The two sentences on where the muscle groups and the body type come from. */
export function ExerciseSourceInfo({ hasSex, bodyType }: ExerciseSourceInfoInput) {
  const { t } = useTranslation();
  return (
    <View style={styles.body}>
      <Txt role="bodyCompact" tone="secondary">
        <Trans
          t={t}
          i18nKey="strength.muscleSource"
          components={{
            source: (
              <InlineLink
                accessibilityLabel={EXERCISE_DATASET.name}
                onPress={() => {
                  void openExternal(EXERCISE_DATASET.url);
                }}
              >
                {''}
              </InlineLink>
            ),
          }}
        />
      </Txt>
      <Txt role="bodyCompact" tone="secondary">
        <Trans
          t={t}
          i18nKey={hasSex ? 'strength.bodyTypeFromProfile' : 'strength.bodyTypeDefault'}
          values={{ bodyType }}
          components={{ type: <Txt role="captionBold">{''}</Txt> }}
        />
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, gap: spacing.sm },
});
