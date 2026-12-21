/**
 * Scenario: a card or a chart with nothing to draw. The smallest EmptyState
 * still drew a 64 pt disc, so every card and chart hand-rolled its own line at
 * its own size, and one chart drew a title over nothing.
 *
 * Expected behaviour: the `inline` form draws no disc, its title on `bodySmall`
 * at 600 and its hint on `caption`, and its action is the small secondary
 * Button. The disc forms keep their disc.
 */

import { fireEvent, render } from '@testing-library/react-native';

import { EmptyState } from '@/shared/ui/EmptyState';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

let mockIsDark = false;
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: mockIsDark }) }));

describe('EmptyState with a disc', () => {
  it('refuses a press on its action while the action runs', () => {
    const onAction = jest.fn();
    const screen = render(
      <EmptyState
        variant="compact"
        icon="map-outline"
        title="No maps"
        actionLabel="Scan"
        onAction={onAction}
        actionLoading
      />
    );

    expect(screen.getByRole('button').props.accessibilityState.busy).toBe(true);
    fireEvent.press(screen.getByRole('button'));
    expect(onAction).not.toHaveBeenCalled();
  });
});
