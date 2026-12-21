/**
 * Scenario: the athlete's wellness smoothing choice is kept on the device and
 * read back when the fitness tab opens again.
 *
 * Expected behaviour: a stored window comes back as itself, a value the window
 * list does not hold reads as Auto, and a written choice is stored under the
 * settings key the backup and restore path carries.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  parseSmoothingWindow,
  readWellnessSmoothing,
  writeWellnessSmoothing,
} from '@/features/fitness/lib/wellnessSmoothingPreference';

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe('parseSmoothingWindow', () => {
  it('reads a value the window list does not hold as Auto', () => {
    expect(parseSmoothingWindow('5')).toBe('auto');
    expect(parseSmoothingWindow('')).toBe('auto');
  });
});

describe('readWellnessSmoothing and writeWellnessSmoothing', () => {
  it('keeps a written choice for the next read', async () => {
    await writeWellnessSmoothing(21);
    await expect(readWellnessSmoothing()).resolves.toBe(21);
  });
});
