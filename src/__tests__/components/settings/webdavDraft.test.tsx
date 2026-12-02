/**
 * Scenario: the athlete edits the WebDAV server fields, then presses Done,
 * presses Cancel or tests the connection, with a server already stored or not.
 *
 * Expected behaviour: a field's blur stores nothing, the fields are a draft
 * until Done, Done stores the complete details once, Cancel puts back the
 * stored details without storing anything, and Test Connection checks the
 * draft without storing it.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { WebdavConfigForm } from '@/features/settings/components/WebdavConfigForm';

const stored = { url: 'https://old.example/dav/', username: 'keeper', password: 'lighthouse' };
let mockStored: typeof stored | null = null;
const mockSave = jest.fn();
const mockTest = jest.fn();

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/features/settings/lib/autobackup', () => ({
  getWebdavConfig: () => mockStored,
  setWebdavConfig: (...args: unknown[]) => mockSave(...args),
  clearWebdavConfig: jest.fn(async () => {}),
  testWebdavConnection: (...args: unknown[]) => mockTest(...args),
  webdavUrlProblem: () => null,
}));
jest.mock('@/features/settings/components/NextcloudQrScanner', () => ({
  NextcloudQrScanner: () => null,
}));

beforeEach(() => {
  mockStored = null;
  mockSave.mockReset();
  mockSave.mockResolvedValue(undefined);
  mockTest.mockReset();
  mockTest.mockResolvedValue({ kind: 'ok' });
});

function typeDraft() {
  fireEvent.changeText(screen.getByTestId('backup-webdav-url'), 'https://x.example/dav/');
  fireEvent.changeText(screen.getByTestId('backup-webdav-username'), 'keeper');
  fireEvent.changeText(screen.getByTestId('backup-webdav-password'), 'lighthouse');
}

it('stores nothing when a field loses focus', () => {
  const onConfigChange = jest.fn();
  render(<WebdavConfigForm onConfigChange={onConfigChange} onRemoved={jest.fn()} />);
  typeDraft();
  fireEvent(screen.getByTestId('backup-webdav-password'), 'blur');

  expect(mockSave).not.toHaveBeenCalled();
  expect(onConfigChange).not.toHaveBeenCalled();
});

it('stores the complete details once when Done is pressed', async () => {
  const onConfigChange = jest.fn();
  render(<WebdavConfigForm onConfigChange={onConfigChange} onRemoved={jest.fn()} />);
  typeDraft();
  fireEvent.press(screen.getByTestId('backup-webdav-done'));

  await waitFor(() =>
    expect(mockSave).toHaveBeenCalledWith('https://x.example/dav/', 'keeper', 'lighthouse')
  );
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(onConfigChange).toHaveBeenCalledTimes(1);
});

it('puts back the stored details and stores nothing when Cancel is pressed', async () => {
  mockStored = stored;
  render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
  fireEvent.changeText(screen.getByTestId('backup-webdav-username'), 'someone-else');
  fireEvent.press(screen.getByTestId('backup-webdav-cancel'));

  expect(screen.getByTestId('backup-webdav-username').props.value).toBe('keeper');
  expect(screen.queryByTestId('backup-webdav-done')).toBeNull();
  expect(mockSave).not.toHaveBeenCalled();
});

it('tests the draft without storing it', async () => {
  render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
  typeDraft();
  fireEvent.press(screen.getByText('backup.testConnection'));

  await waitFor(() =>
    expect(mockTest).toHaveBeenCalledWith({
      url: 'https://x.example/dav/',
      username: 'keeper',
      password: 'lighthouse',
    })
  );
  expect(mockSave).not.toHaveBeenCalled();
});
