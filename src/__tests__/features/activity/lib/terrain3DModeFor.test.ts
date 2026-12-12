import { terrain3DModeFor } from '@/features/activity/lib/terrain3DModeFor';
import type { ActivityType, Terrain3DMode } from '@/types';

const byType: Partial<Record<string, Terrain3DMode>> = { Other: 'off', Ride: 'always' };
const read = (type: ActivityType): Terrain3DMode => byType[type] ?? 'smart';

describe('terrain3DModeFor', () => {
  vaultIt('reads Other for a missing sport', () => {
    expect(terrain3DModeFor(read, { id: 'a' })).toBe('off');
    expect(terrain3DModeFor(read, { id: 'a', sportType: '' })).toBe('off');
    expect(terrain3DModeFor(read, { id: 'a', sportType: null })).toBe('off');
  });

  it('reads Other for a sport the app does not know', () => {
    expect(terrain3DModeFor(read, { id: 'a', sportType: 'Foo' })).toBe('off');
  });

  it('reads the sport itself when it is known', () => {
    expect(terrain3DModeFor(read, { id: 'a', sportType: 'Ride' })).toBe('always');
  });

  it('passes the activity id so a per-activity override applies', () => {
    const spy = jest.fn(() => 'smart' as Terrain3DMode);
    terrain3DModeFor(spy, { id: 'act-9', sportType: 'Ride' });
    expect(spy).toHaveBeenCalledWith('Ride', 'act-9');
  });
});
