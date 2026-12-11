// Mock split: react-i18next is the real instance
/**
 * Scenario: an athlete taps a section that 26 traversals have taken, nine
 * activities among them, on the regional map.
 * Expected behaviour: the card reads the distance and the traversals once each,
 * with no activities count, and names the routes only when the section belongs
 * to one.
 */

import React from 'react';
import { render, screen } from '@testing-library/react-native';

import { SectionPopup } from '@/features/maps/components/regional/SectionPopup';
import { initialiseI18n } from '@/i18n';
import type { FrequentSection } from '@/types';

jest.mock('@/shared/app', () => ({
  useMetricSystem: () => true,
  useTheme: () => ({ isDark: false }),
}));

const SECTION = {
  id: 'orchard-drag',
  sectionType: 'auto',
  name: 'Orchard drag',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9'],
  routeIds: ['r1'],
  visitCount: 26,
  createdAt: '2026-01-01T00:00:00Z',
} as FrequentSection;

const renderPopup = (section: FrequentSection) =>
  render(<SectionPopup section={section} bottom={0} onClose={jest.fn()} />);

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

describe('section popup counts', () => {
  it('reads the distance and the traversals once, with no activities count', async () => {
    await renderPopup(SECTION);
    expect(screen.getByText('1.2 km · 26 traversals')).toBeTruthy();
    expect(screen.queryByText(/activit/i)).toBeNull();
  });

  it('names the routes once the section belongs to one', async () => {
    await renderPopup(SECTION);
    expect(screen.getByText('1 route')).toBeTruthy();
  });

  it('names no routes when the section belongs to none', async () => {
    await renderPopup({ ...SECTION, routeIds: [] });
    expect(screen.queryByText(/route/i)).toBeNull();
  });
});
