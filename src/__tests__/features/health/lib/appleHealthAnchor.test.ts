/**
 * Scenario: workouts read before the read carried every series were stored
 * without an original, and their anchor is already past them.
 *
 * Expected behaviour: an anchor stored by an earlier read is not handed back,
 * so the next read starts from the whole history; an anchor saved now is
 * handed back as it was given.
 */
import { appleHealthAnchorStore } from '@/features/health/lib/appleHealthAnchor';

const mockSettings = new Map<string, string>();
jest.mock('@/shared/storage', () => ({
  getSetting: async (key: string) => mockSettings.get(key) ?? null,
  setSetting: async (key: string, value: string) => void mockSettings.set(key, value),
  removeSetting: async (key: string) => void mockSettings.delete(key),
}));

describe('the Apple Health anchor', () => {
  beforeEach(() => mockSettings.clear());

  it('starts from the whole history when the stored anchor predates the series read', async () => {
    mockSettings.set('apple_health.anchor', 'YnBsaXN0');
    expect(await appleHealthAnchorStore.load()).toBeNull();
  });

  it('hands back an anchor it saved', async () => {
    await appleHealthAnchorStore.save('YnBsaXN0');
    expect(await appleHealthAnchorStore.load()).toBe('YnBsaXN0');
  });

  it('forgets the oldest workout with the anchor', async () => {
    await appleHealthAnchorStore.saveOldest?.(1000);
    expect(await appleHealthAnchorStore.loadOldest?.()).toBe(1000);
    await appleHealthAnchorStore.clear();
    expect(await appleHealthAnchorStore.loadOldest?.()).toBeNull();
  });

  it('reads nothing once cleared', async () => {
    await appleHealthAnchorStore.save('YnBsaXN0');
    await appleHealthAnchorStore.clear();
    expect(await appleHealthAnchorStore.load()).toBeNull();
  });
});
