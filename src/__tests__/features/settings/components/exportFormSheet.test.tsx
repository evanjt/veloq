/**
 * Scenario: the athlete taps Export and chooses what kind of file to write.
 *
 * Expected behaviour: the sheet opens with the encrypted form selected and
 * marked recommended. Choosing the decrypted form shows the warning that
 * keeping the files safe is theirs, and a link to the page on opening an
 * export. Confirming hands the chosen form on, and dismissing hands on nothing.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { ExportFormSheet } from '@/features/settings/components/ExportFormSheet';
import { openExternal } from '@/shared/app/openExternal';
import { VELOQ_OPEN_EXPORT_URL } from '@/shared/app/supportLinks';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/openExternal', () => ({ openExternal: jest.fn() }));

function open() {
  const onExport = jest.fn();
  const onCancel = jest.fn();
  render(<ExportFormSheet onExport={onExport} onCancel={onCancel} />);
  return { onExport, onCancel };
}

describe('the export form sheet', () => {
  it('opens with encrypted selected and recommended, and no warning', () => {
    open();
    expect(screen.getByTestId('export-form-encrypted').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('export-form-decrypted').props.accessibilityState).toMatchObject({
      selected: false,
    });
    expect(screen.getByText('backup.exportRecommended')).toBeTruthy();
    expect(screen.queryByTestId('export-form-warning')).toBeNull();
    expect(screen.queryByTestId('export-form-guide')).toBeNull();
  });

  it('warns on decrypted and links to the page on opening an export', () => {
    open();
    fireEvent.press(screen.getByTestId('export-form-decrypted'));

    expect(screen.getByTestId('export-form-warning')).toBeTruthy();
    expect(screen.getByTestId('export-form-decrypted').props.accessibilityState).toMatchObject({
      selected: true,
    });
    fireEvent.press(screen.getByTestId('export-form-guide'));
    expect(openExternal).toHaveBeenCalledWith(VELOQ_OPEN_EXPORT_URL);
  });

  it('hands on encrypted when confirmed untouched', () => {
    const { onExport } = open();
    fireEvent.press(screen.getByTestId('export-form-confirm'));
    expect(onExport).toHaveBeenCalledWith('encrypted');
  });

  it('hands on the form chosen, and the warning leaves when encrypted is chosen back', () => {
    const { onExport } = open();
    fireEvent.press(screen.getByTestId('export-form-decrypted'));
    fireEvent.press(screen.getByTestId('export-form-encrypted'));
    expect(screen.queryByTestId('export-form-warning')).toBeNull();
    fireEvent.press(screen.getByTestId('export-form-decrypted'));
    fireEvent.press(screen.getByTestId('export-form-confirm'));
    expect(onExport).toHaveBeenCalledWith('decrypted');
  });

  it('hands on nothing when dismissed', () => {
    const { onExport, onCancel } = open();
    fireEvent.press(screen.getByTestId('export-form-cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onExport).not.toHaveBeenCalled();
  });

  it('opens on encrypted again after a decrypted choice was dismissed', () => {
    const onCancel = jest.fn();
    const { unmount } = render(<ExportFormSheet onExport={jest.fn()} onCancel={onCancel} />);
    fireEvent.press(screen.getByTestId('export-form-decrypted'));
    unmount();
    render(<ExportFormSheet onExport={jest.fn()} onCancel={onCancel} />);
    expect(screen.getByTestId('export-form-encrypted').props.accessibilityState).toMatchObject({
      selected: true,
    });
  });
});
