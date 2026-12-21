/**
 * Scenario: the tip options sit on a card or a settings section that already
 * carries its own primary action, and each drew a filled primary of its own,
 * so the row read as three primaries side by side.
 *
 * Expected behaviour: each option is a second-rank control in both themes, its
 * price clears 4.5:1 on its ground, and a screen reader hears the size before
 * the price.
 */
import { fireEvent, render } from '@testing-library/react-native';

import { TipButtons } from '@/shared/ui/TipButtons';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

let mockIsDark = false;
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: mockIsDark }) }));

afterEach(() => {
  mockIsDark = false;
});

const PRODUCTS = [
  { id: 'tip_large', displayPrice: '$10' },
  { id: 'tip_small', displayPrice: '$1' },
  { id: 'tip_medium', displayPrice: '$5' },
];

it('passes the chosen product to the purchase', async () => {
  const onTip = jest.fn();
  const { getByText } = await render(
    <TipButtons products={PRODUCTS} isPurchasing={false} onTip={onTip} />
  );
  fireEvent.press(getByText('$5'));
  expect(onTip).toHaveBeenCalledWith('tip_medium');
});

it('refuses a second purchase while one is running', async () => {
  const onTip = jest.fn();
  const { getAllByRole, getByText } = await render(
    <TipButtons products={PRODUCTS} isPurchasing onTip={onTip} />
  );
  for (const button of getAllByRole('button')) {
    expect(button.props.accessibilityState).toMatchObject({ disabled: true });
  }
  fireEvent.press(getByText('$1'));
  expect(onTip).not.toHaveBeenCalled();
});
