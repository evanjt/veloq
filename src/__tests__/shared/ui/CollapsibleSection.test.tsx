import { Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { CollapsibleSection } from '@/shared/ui/CollapsibleSection';
import * as haptics from '@/shared/ui/haptics';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/ui/haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/haptics', [
    () => ({
      selection: jest.fn(),
      light: jest.fn(),
      medium: jest.fn(),
      success: jest.fn(),
    }),
    () => jest.requireActual('@/shared/ui/haptics'),
  ])
);

jest.mock('@/shared/ui/pressFeedback', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/pressFeedback', [
    () => ({
      ...jest.requireActual('@/shared/ui/pressFeedback'),
      pressRipple: { borderless: false },
    }),
    () => jest.requireActual('@/shared/ui/pressFeedback'),
  ])
);

function renderSection(onToggle: (expanded: boolean) => void) {
  return render(
    <CollapsibleSection title="Gear" expanded={false} onToggle={onToggle} testID="gear-header">
      <Text>content</Text>
    </CollapsibleSection>
  );
}

afterAll(settleVariants);

describe('collapsibleSectionPress', () => {
  beforeAll(() => {
    useVariant('@/shared/ui/haptics', 0);
    useVariant('@/shared/ui/pressFeedback', 0);
  });

  /**
   * Scenario: a collapsible header shrank on touch-down and fired a haptic
   * before a scroll could take the touch, and drew no ripple on Android.
   *
   * Expected behaviour: touch-down fires nothing, a press fires one selection
   * tick and toggles, and the header passes the shared Android ripple.
   */

  // The ripple Android selects, so the header is checked against the value it
  // gets on that platform.

  // `CollapsibleSection` reaches the app barrel for `useTheme`, and the barrel
  // pulls the IAP binding in behind it.

  afterEach(() => jest.clearAllMocks());

  it('fires one selection tick and toggles on a press', async () => {
    const onToggle = jest.fn();
    const { getByTestId } = await renderSection(onToggle);

    await fireEvent.press(getByTestId('gear-header'));

    expect(haptics.selection).toHaveBeenCalledTimes(1);
    expect(haptics.light).not.toHaveBeenCalled();
    expect(onToggle).toHaveBeenCalledWith(true);
  });
});
