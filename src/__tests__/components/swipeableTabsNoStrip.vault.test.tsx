/**
 * Scenario: a pager that pages on its own, a card carousel with its own dots, draws no strip of
 * tabs. Expected behaviour: with the strip off no tab, indicator or measuring row is drawn, and
 * the pages and the active page's exposure are unchanged.
 */
import React from 'react';
import { Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { SwipeableTabs } from '@/shared/ui/SwipeableTabs';

const tabs = [
  { key: 'a', label: 'Alpha', icon: 'star' as const },
  { key: 'b', label: 'Beta', icon: 'star' as const },
];

describe('SwipeableTabs without its strip', () => {
  it('draws the pages and no tabs', () => {
    render(
      <SwipeableTabs
        tabs={tabs}
        activeTab="b"
        onTabChange={jest.fn()}
        isDark={false}
        showTabBar={false}
      >
        {[<Text key="a">first page</Text>, <Text key="b">second page</Text>]}
      </SwipeableTabs>
    );
    expect(screen.getByTestId('tab-page-a', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('tab-page-b')).toBeTruthy();
    expect(screen.queryByTestId('tab-a')).toBeNull();
    expect(screen.queryByTestId('tab-indicator')).toBeNull();
    expect(screen.queryByTestId('tab-measure-row')).toBeNull();
  });

  it('keeps the strip by default', () => {
    render(
      <SwipeableTabs tabs={tabs} activeTab="a" onTabChange={jest.fn()} isDark={false}>
        {[<Text key="a">first page</Text>, <Text key="b">second page</Text>]}
      </SwipeableTabs>
    );
    expect(screen.getByTestId('tab-indicator')).toBeTruthy();
  });
});
