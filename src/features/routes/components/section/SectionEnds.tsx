/**
 * Why each end of a section stops where it does, as the engine kept it from the last detect:
 * how many rides begin or stop there and how many carry on, with the section beyond one tap
 * away. An end with no reason draws no line, and a section with neither draws nothing.
 */

import React from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { FfiChangeReason } from 'veloqrs';
import { Button } from '@/shared/ui/Button';
import { Txt } from '@/shared/ui/Txt';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { sectionEndLine } from '@/shared/ledger/sectionChangeCopy';
import { spacing } from '@/theme';

interface SectionEndsProps {
  start?: FfiChangeReason | null | undefined;
  end?: FfiChangeReason | null | undefined;
}

export function SectionEnds({ start, end }: SectionEndsProps) {
  const { t } = useTranslation();
  const openDetail = useOpenDetail();
  const lines = [
    { which: 'start' as const, line: sectionEndLine(t, 'start', start) },
    { which: 'end' as const, line: sectionEndLine(t, 'end', end) },
  ];
  if (lines.every(({ line }) => line === null)) return null;
  return (
    <View testID="section-ends" style={{ gap: spacing.xs }}>
      {lines.map(({ which, line }) =>
        line === null ? null : (
          <View key={which} testID={`section-ends-${which}`} style={{ gap: spacing.xs }}>
            <Txt role="bodySmall">
              {line.label}: {line.text}
            </Txt>
            {line.next ? (
              <Button
                testID={`section-ends-${which}-next`}
                label={t('sectionEnds.next', { name: line.next.name })}
                variant="ghost"
                size="sm"
                onPress={() => openDetail({ kind: 'section', id: line.next?.id ?? '' })}
              />
            ) : null}
          </View>
        )
      )}
    </View>
  );
}
