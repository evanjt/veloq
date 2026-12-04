/**
 * Scenario: the delete glyph on each named corridor drew the light error red in
 * both themes, while every text line in the same row switched to the dark
 * palette, so in the dark theme the glyph was a dark red on the dark card.
 *
 * Expected behaviour: the delete glyph takes the error colour of the active
 * theme.
 */

import React from 'react';
import { render, screen } from '@testing-library/react-native';

import NamedCorridorsScreen from '@/app/named-corridors';
import { ChromeIcon } from '@/shared/ui/ChromeIcon';
import { colors, darkColors } from '@/theme';

let mockIsDark = false;

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('@expo/vector-icons', () => {
  const { createElement } = require('react');
  return {
    MaterialCommunityIcons: (props: Record<string, unknown>) => createElement('Icon', props),
  };
});
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));

jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: mockIsDark }),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

jest.mock('@/features/routes/hooks/useNamedCorridors', () => ({
  useNamedCorridors: () => ({
    state: 'ready',
    remove: () => true,
    corridors: [
      {
        intentId: 'intent-1',
        name: 'The river climb',
        footprint: [
          { latitude: 46.5, longitude: 7.1 },
          { latitude: 46.6, longitude: 7.2 },
        ],
        sportType: 'Ride',
        createdAt: '2026-08-01 09:00:00',
        sectionId: 'sec-1',
        coverage: 0.82,
        primary: true,
        dormant: false,
      },
    ],
  }),
}));
jest.mock('@/features/routes/hooks/useSectionDisplayNames', () => ({
  useSectionDisplayNames: () => ({ 'sec-1': 'Section 4' }),
}));
jest.mock('@/shared/native/engine', () => ({
  getEngine: () => ({ subscribe: () => () => undefined }),
  isEngineReady: () => true,
}));

const THEMES = [
  { name: 'light', isDark: false, error: colors.errorText },
  { name: 'dark', isDark: true, error: darkColors.errorText },
] as const;

afterEach(() => {
  mockIsDark = false;
});

describe('the named corridor delete glyph', () => {
  it.each(THEMES)('draws the error colour of the $name theme', ({ isDark, error }) => {
    mockIsDark = isDark;
    render(<NamedCorridorsScreen />);

    const glyph = screen.getByTestId('named-corridor-intent-1-delete').findByType(ChromeIcon);

    expect(glyph.props.color).toBe(error);
  });
});
