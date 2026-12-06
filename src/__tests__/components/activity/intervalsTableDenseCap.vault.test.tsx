/**
 * Scenario: the intervals table holds fixed-width index and stat columns, so a doubled system text
 * size overlaps them.
 * Expected behaviour: every stat cell carries the dense cap.
 */

import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { FfiIntervalKind } from 'veloqrs';

import { IntervalsTable } from '@/features/activity/components/IntervalsTable';
import { initialiseI18n } from '@/i18n';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import type { ActivityInterval } from '@/types';

const interval = {
  id: 1,
  kind: FfiIntervalKind.Work,
  startIndex: 0,
  endIndex: 10,
  distance: 1000,
  movingTime: 120,
} as ActivityInterval;

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

describe('intervals table text scale', () => {
  it('caps the index and stat cells at the dense scale', async () => {
    await render(
      <IntervalsTable intervals={[interval]} activityType="Ride" isMetric isDark={false} />
    );
    const cells = [screen.getByText('1'), ...screen.getAllByLabelText('No data')];
    for (const cell of cells) {
      expect(cell.props.maxFontSizeMultiplier).toBe(DENSE_TEXT_SCALE);
    }
  });
});
