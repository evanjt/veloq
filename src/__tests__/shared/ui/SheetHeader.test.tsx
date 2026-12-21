/**
 * Scenario: a sheet that edits or confirms something carries a Cancel and a confirming action,
 * and each platform puts them in its own place.
 *
 * Expected behaviour: the title is a heading on both platforms. On iOS Cancel leads the title row
 * and the confirm trails it in bold, and nothing is drawn below the content. On Android the title
 * row carries no control at all, and the actions are a bottom row of a ghost Cancel then the
 * primary confirm. An Android sheet with nothing to confirm has no dismiss control of its own,
 * since drag, scrim and back dismiss it.
 */

import { Platform, View } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { SheetActions, SheetHeader, type SheetHeaderProps } from '@/shared/ui/SheetHeader';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

const realOS = Platform.OS;

afterEach(() => {
  Platform.OS = realOS;
});

async function renderSheet(props: Partial<SheetHeaderProps> = {}) {
  const onCancel = jest.fn();
  const onConfirm = jest.fn();
  const header: SheetHeaderProps = {
    title: 'Edit distance',
    testID: 'sheet-header',
    onCancel,
    cancelTestID: 'sheet-cancel',
    confirm: { label: 'Save', onPress: onConfirm, testID: 'sheet-confirm' },
    ...props,
  };
  await render(
    <View>
      <SheetHeader {...header} />
      <View testID="sheet-body" />
      <SheetActions {...header} testID="sheet-actions" />
    </View>
  );
  return { onCancel, onConfirm };
}

describe('SheetHeader', () => {
  it.each(['ios', 'android'] as const)('refuses a disabled confirm on %s', async (os) => {
    Platform.OS = os;
    const onConfirm = jest.fn();
    await renderSheet({
      confirm: { label: 'Save', onPress: onConfirm, disabled: true, testID: 'sheet-confirm' },
    });

    const confirm = screen.getByTestId('sheet-confirm');
    expect(confirm.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
