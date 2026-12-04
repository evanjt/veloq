/**
 * Scenario: an athlete taps a section last ridden on 14 November 2023.
 * Expected behaviour: the popup subtitle reads distance, traversals, then that day.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import { SectionPopup } from '@/features/maps/components/regional/SectionPopup';
import type { FrequentSection } from '@/types';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides());
jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
}));

const BASE = {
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

function textOf(section: FrequentSection): string {
  const { toJSON } = render(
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

describe('SectionPopup last traversal', () => {
  it('shows the last traversal day after the traversals count', () => {
    const text = textOf({ ...BASE, lastDate: Date.UTC(2023, 10, 14) / 1000 });
    expect(text).toMatch(/sections\.traversalsCount.*Nov/);
    expect(text).toContain('14');
  });

  it('shows no date for a section with no included traversal', () => {
    const text = textOf({ ...BASE, lastDate: null });
    expect(text).not.toMatch(/Nov|Jan|Dec/);
    expect(text).toBe('Hill4.2 km · sections.traversalsCount');
  });
});
