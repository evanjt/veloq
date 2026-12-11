/**
 * Scenario: a feed card draws its distance, time and climb through the hero stat row
 * but is itself one spoken element, with its own colours over a map or a surface.
 *
 * Expected behaviour: the row takes the card's text and divider styles, keeps each
 * stat's test id, and leaves the accessibility tree when the card speaks for it.
 */

import React from 'react';
import { render, screen } from '@testing-library/react-native';

import { HeroStatsRow } from '@/shared/ui';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

const stats = [
  { text: '42.0 km', label: 'Distance: 42.0 km' },
  { text: '1:30:00', label: 'Duration: 1:30:00' },
  null,
];

describe('HeroStatsRow inside a card', () => {
  it('applies the card text and divider styles and keeps stat test ids', async () => {
    await render(
      <HeroStatsRow
        stats={stats}
        statTestIDs={['card-distance', 'card-duration']}
        statStyle={{ color: '#123456' }}
        dividerStyle={{ color: '#654321' }}
      />
    );

    expect(screen.getByTestId('card-distance')).toHaveStyle({ color: '#123456' });
    expect(screen.getByTestId('card-duration').props.children).toBe('1:30:00');
    expect(screen.getByText('·', { includeHiddenElements: true })).toHaveStyle({
      color: '#654321',
    });
  });

  it('leaves the accessibility tree when the card speaks for it', async () => {
    await render(<HeroStatsRow testID="row" stats={stats} spokenByParent />);

    const row = screen.getByTestId('row', { includeHiddenElements: true });
    expect(row.props.accessible).toBeFalsy();
    expect(row.props.accessibilityLabel).toBeUndefined();
    expect(row.props.accessibilityElementsHidden).toBe(true);
    expect(row.props.importantForAccessibility).toBe('no-hide-descendants');
  });
});
