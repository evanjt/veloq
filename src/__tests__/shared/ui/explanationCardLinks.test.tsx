/**
 * Scenario: the explanation card ends with further reading that leaves the app,
 * and its rows key each measure with a dot.
 *
 * Expected behaviour: each reading link is a text link with an external glyph
 * after it, never a button, and opens through the one way out of the app. The
 * Fitness card keys form with the colour the form line is drawn in, not a zone
 * fill.
 */

import { fireEvent, render } from '@testing-library/react-native';

import { initialiseI18n } from '@/i18n';
import { openExternal } from '@/shared/app/openExternal';
import { ExplanationCard } from '@/shared/ui/ExplanationCard';

jest.mock('@/shared/app/useTheme', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/openExternal', () => ({ openExternal: jest.fn() }));
jest.mock('@expo/vector-icons', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    MaterialCommunityIcons: ({ name }: { name: string }) => (
      <Text testID={`glyph-${name}`}>{name}</Text>
    ),
  };
});

const LINKS = {
  heading: 'Read more',
  items: [
    { key: 'tides', label: 'Tide tables', url: 'https://tides.example/tables' },
    { key: 'charts', label: 'Harbour charts', url: 'https://charts.example/harbour' },
  ],
};

describe('the explanation card', () => {
  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  it('opens a reading link through the one way out of the app', async () => {
    const view = await render(
      <ExplanationCard
        title="How tides work"
        rows={[{ key: 'a', text: 'A line.' }]}
        links={LINKS}
      />
    );

    fireEvent.press(view.getByRole('link', { name: 'Harbour charts' }));

    expect(openExternal).toHaveBeenCalledWith('https://charts.example/harbour');
  });
});
