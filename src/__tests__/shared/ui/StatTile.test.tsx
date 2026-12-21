import { StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { initialiseI18n } from '@/i18n';
import { StatTile } from '@/shared/ui/StatTile';
import { colors } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: mockIsDark }),
    }),
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    ],
    1
  )
);

let mockIsDark = false;

let mockOrigin = { intervals: true, garmin: false };

jest.mock('@/shared/app/source/useLibraryOrigin', () => ({
  ...jest.requireActual('@/shared/app/source/useLibraryOrigin'),
  useLibraryOrigin: () => mockOrigin,
}));

const flat = (node: { props: { style?: unknown } }): Record<string, unknown> =>
  (StyleSheet.flatten(node.props.style as never) as Record<string, unknown>) ?? {};

afterAll(settleVariants);

describe('StatTile', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: a value over a label was drawn by hand at each site, each with its own
   * size, weight, colour and figure style, and a change stated by colour alone.
   *
   * Expected behaviour: one `StatTile` draws the value, its unit, the label, a delta
   * and a caption from props. The delta carries a glyph and words beside its tone, the
   * value is a standalone figure in proportional digits, and every line takes the dense
   * cap and wraps rather than clipping.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  afterEach(() => {
    mockIsDark = false;
  });

  describe('StatTile', () => {
    it('is one button when it takes a press, its label in the secondary ink', async () => {
      const onPress = jest.fn();
      const view = await render(
        <StatTile testID="tile" label="Activities" value="490" onPress={onPress} />
      );
      const tile = view.getByTestId('tile');

      expect(tile.props.accessibilityRole).toBe('button');
      expect(tile.props.accessibilityLabel).toBe('Activities, 490');
      expect(flat(view.getByText('Activities')).color).toBe(colors.textSecondary);
      fireEvent.press(tile);
      expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('draws a disabled press as a plain label that takes no press', async () => {
      const onPress = jest.fn();
      const view = await render(
        <StatTile testID="tile" label="Routes" value="–" onPress={onPress} disabled />
      );

      expect(flat(view.getByText('Routes')).color).toBe(colors.textSecondary);
      fireEvent.press(view.getByTestId('tile'));
      expect(onPress).not.toHaveBeenCalled();
    });
  });
});
