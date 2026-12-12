/**
 * Scenario: the recovery key is handed to the platform's save-password prompt.
 *
 * Expected behaviour: the module's answer is passed on as saved, cancelled or refused; a
 * dismissal is never read as a refusal, and a missing module, an unknown answer or a throw is a
 * refusal, which is the only answer that sends the caller to the share sheet.
 */

import { Platform } from 'react-native';
import { savePasswordCredential } from '@/shared/native/passwordManager';

const mockSave = jest.fn();
let mockModule: { savePasswordCredential?: jest.Mock } | null = null;

jest.mock('expo-modules-core', () => ({
  ...jest.requireActual('expo-modules-core'),
  requireOptionalNativeModule: () => mockModule,
}));

const setPlatform = (os: string) => {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
};

beforeEach(() => {
  mockSave.mockReset();
  mockModule = { savePasswordCredential: mockSave };
  setPlatform('android');
});

describe.each(['android', 'ios'])('savePasswordCredential on %s', (os) => {
  beforeEach(() => setPlatform(os));

  it('reports saved when the prompt saved the credential', async () => {
    mockSave.mockResolvedValueOnce('saved');
    await expect(savePasswordCredential('name', 'secret')).resolves.toBe('saved');
    expect(mockSave).toHaveBeenCalledWith('name', 'secret');
  });

  it('reports cancelled when the athlete dismissed the prompt', async () => {
    mockSave.mockResolvedValueOnce('cancelled');
    await expect(savePasswordCredential('name', 'secret')).resolves.toBe('cancelled');
  });

  it('reports refused when the platform refused the prompt', async () => {
    mockSave.mockResolvedValueOnce('refused');
    await expect(savePasswordCredential('name', 'secret')).resolves.toBe('refused');
  });

  it('reports refused for an unknown answer, a throw and a missing call', async () => {
    mockSave.mockResolvedValueOnce(true);
    await expect(savePasswordCredential('name', 'secret')).resolves.toBe('refused');
    mockSave.mockRejectedValueOnce(new Error('no activity'));
    await expect(savePasswordCredential('name', 'secret')).resolves.toBe('refused');
    mockModule = {};
    await expect(savePasswordCredential('name', 'secret')).resolves.toBe('refused');
    mockModule = null;
    await expect(savePasswordCredential('name', 'secret')).resolves.toBe('refused');
  });
});

it('reports refused on a platform with no prompt, without calling the module', async () => {
  setPlatform('web');
  await expect(savePasswordCredential('name', 'secret')).resolves.toBe('refused');
  expect(mockSave).not.toHaveBeenCalled();
});
