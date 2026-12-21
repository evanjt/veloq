import AsyncStorage from '@react-native-async-storage/async-storage';

import { appendTaskRun, readTaskRuns } from '@/features/insights/lib/taskRunLog';

describe('taskRunLog', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.restoreAllMocks();
  });

  it('returns [] on corrupt stored JSON', async () => {
    await AsyncStorage.setItem('veloq-insight-task-runs', '{not json');
    expect(await readTaskRuns()).toEqual([]);
  });

  it('swallows storage write failures', async () => {
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk full'));
    await expect(appendTaskRun({ stage: 'error' })).resolves.toBeUndefined();
  });
});
