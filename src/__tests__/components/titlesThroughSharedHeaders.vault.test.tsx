/**
 * Scenario: the explanation card and the section lap list drew their titles
 * from a hand-spread type role.
 * Expected behaviour: each title is the shared header's heading, at its type
 * size, found by the header role.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';

import type { SectionPerformanceRecord } from '@/features/routes/hooks/useSectionPerformances';
import { SectionLapList } from '@/features/routes/components/section/SectionLapList';
import { ExplanationCard } from '@/shared/ui/ExplanationCard';
import { typography } from '@/theme';

jest.mock('@/shared/app/useTheme', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTo: jest.fn(),
}));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}));

it('titles the explanation card through the card header', async () => {
  const { getByRole } = await render(
    <ExplanationCard title="Tide tables" rows={[{ key: 'a', text: 'Water rises' }]} />
  );
  const heading = getByRole('header');
  expect(heading.props.children).toBe('Tide tables');
  expect(StyleSheet.flatten(heading.props.style).fontSize).toBe(typography.cardTitle.fontSize);
});

const lappedRecord = {
  activityId: 'a',
  activityName: 'Ride a',
  activityDate: new Date('2026-08-01T00:00:00Z'),
  laps: [
    {
      id: 'a-10',
      activityId: 'a',
      time: 120,
      pace: 3,
      distance: 300,
      direction: 'same',
      startIndex: 10,
      endIndex: 40,
      avgHr: null,
      avgPower: null,
      excluded: false,
      isRecord: false,
      estimated: false,
    },
    {
      id: 'a-50',
      activityId: 'a',
      time: 120,
      pace: 3,
      distance: 300,
      direction: 'same',
      startIndex: 50,
      endIndex: 80,
      avgHr: null,
      avgPower: null,
      excluded: false,
      isRecord: false,
      estimated: false,
    },
  ],
  lapCount: 2,
  bestTime: 120,
  bestPace: 3,
  avgTime: 120,
  avgPace: 3,
  direction: 'same',
} as SectionPerformanceRecord;

it('titles the lap list through the card header with its controls beside it', async () => {
  const { getByTestId, getByRole } = await render(
    <SectionLapList
      isDark={false}
      records={[lappedRecord]}
      onExcludeLap={jest.fn()}
      onIncludeLap={jest.fn()}
    />
  );
  const heading = getByRole('header');
  expect(heading.props.children).toBe('sections.laps');
  expect(StyleSheet.flatten(heading.props.style).fontSize).toBe(typography.cardTitle.fontSize);
  expect(getByTestId('section-lap-header')).toContainElement(getByTestId('section-lap-edit'));
});
