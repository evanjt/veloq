import React from 'react';
import { render } from '@testing-library/react-native';

import { SectionPRContent } from '@/features/insights/components/content/SectionPRContent';
import { badgePaint } from '@/shared/ui/Badge';
import type { Insight } from '@/types';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => `${key}:${JSON.stringify(values)}`,
  }),
}));
jest.mock('@/shared/native/useSectionDetail', () => ({
  useSectionDetail: () => ({ section: { id: 'rise', sportTypes: ['Ride'], activityPortions: [] } }),
}));
jest.mock('@/features/routes/hooks/useSectionPerformances', () => ({
  useSectionPerformances: () => ({
    records: [],
    bests: { forward: null, reverse: null, forwardIsPr: false, reverseIsPr: false },
    isLoading: false,
  }),
}));

const insight = {
  id: 'section',
  category: 'section_pr',
  supportingData: {
    sections: [
      {
        sectionId: 'rise',
        sectionName: 'Rise',
        bestTime: 300,
        sportType: 'Ride',
        standingCount: 4,
        percentileFaster: 75,
      },
    ],
  },
} as Insight;

// Scenario: the effort count and percentile beside a section record are marks, not
// hand-drawn pills. Expected behaviour: each is a neutral Badge carrying the shared fill.
it('draws the effort count and percentile as neutral badges', async () => {
  const { getByTestId } = await render(<SectionPRContent insight={insight} />);
  const paint = badgePaint('neutral', false);
  for (const id of ['section-pr-efforts-badge', 'section-pr-percentile-badge']) {
    const badge = getByTestId(id);
    const style = Object.assign({}, ...[badge.props.style].flat(3).filter(Boolean));
    expect(style.backgroundColor).toBe(paint.fill);
  }
});
