import React from 'react';
import { render } from '@testing-library/react-native';

import { SectionPopup } from '@/features/maps/components/regional/SectionPopup';
import type { FrequentSection } from '@/types';

let mockMetric = true;

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => mockMetric,
}));

const SECTION = {
  id: 's1',
  sectionType: 'auto',
  name: 'Hill',
  sportTypes: ['Run'],
  polyline: [],
  distanceMeters: 4210,
  activityIds: ['a1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
} as FrequentSection;

async function textOf(section: FrequentSection): Promise<string> {
  const { toJSON } = await render(
    <SectionPopup section={section} bottom={0} onClose={() => undefined} />
  );
  const texts: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === 'string') texts.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') walk((node as { children?: unknown }).children);
  };
  walk(toJSON());
  return texts.join('');
}

beforeEach(() => {
  mockMetric = true;
});

// Scenario: an athlete on imperial units taps a 4210 m section on the map.
// Expected behaviour: the popup shows miles, not metres.
describe('SectionPopup distance', () => {
  it('shows miles under imperial units', async () => {
    mockMetric = false;
    expect(await textOf(SECTION)).toContain('2.6');
    expect(await textOf(SECTION)).not.toContain('4210');
  });

  it('shows kilometres under metric units', async () => {
    mockMetric = true;
    expect(await textOf(SECTION)).toContain('4.2');
  });
});

// Scenario: an athlete taps a section last ridden on 14 November 2023.
// Expected behaviour: the popup subtitle reads distance, traversals, then that day.
describe('SectionPopup last traversal', () => {
  vaultIt('shows the last traversal day after the traversals count', async () => {
    const text = await textOf({ ...SECTION, lastDate: Date.UTC(2023, 10, 14) / 1000 });
    expect(text).toMatch(/sections\.traversalsCount.*Nov/);
    expect(text).toContain('14');
  });

  vaultIt('shows no date for a section with no included traversal', async () => {
    const text = await textOf({ ...SECTION, lastDate: null });
    expect(text).not.toMatch(/Nov|Jan|Dec/);
    expect(text).toBe('Hill4.2 km · sections.traversalsCount');
  });
});
