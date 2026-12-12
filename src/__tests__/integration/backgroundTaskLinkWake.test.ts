/**
 * Scenario: a link wake push reaches the background task. It names a wake id
 * and a kind and no athlete, and it is not for any signed-in library.
 *
 * Expected behaviour: the wake is handed to the link wake handler before the
 * athlete check and the task does nothing else for it: it is not dropped as a
 * push for an athlete not signed in, and nothing is synced or registered. An
 * activity push is handled as before.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as TaskManager from 'expo-task-manager';

import { runLinkWake } from '@/features/settings/lib/deviceLink/linkWakeRuntime';
import { appendTaskRun } from '@/features/insights/lib/taskRunLog';
import { useAuthStore } from '@/shared/app/AuthStore';

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(() => null),
}));
jest.mock('expo-task-manager', () => ({
  ...jest.requireActual('expo-task-manager'),
  defineTask: jest.fn(),
}));
jest.mock('@/features/insights/lib/taskRunLog', () => ({
  appendTaskRun: jest.fn(async () => undefined),
}));
jest.mock('@/features/settings/lib/deviceLink/linkWakeRuntime', () => ({
  runLinkWake: jest.fn(async () => undefined),
}));
jest.mock('@/features/settings/lib/notifications/pushTokenRegistration', () => ({
  refreshPushTokenRegistration: jest.fn(async () => undefined),
}));

type TaskBody = (arg: { data: unknown; error: unknown }) => Promise<void>;

describe('background task on a link wake', () => {
  let runTask: TaskBody;

  beforeAll(() => {
    require('@/features/insights/backgroundInsightTask');
    const defineTask = TaskManager.defineTask as jest.Mock;
    runTask = defineTask.mock.calls.find((call) => call[0] === 'veloq-background-insight')[1];
  });

  beforeEach(async () => {
    await AsyncStorage.clear();
    useAuthStore.setState({ athleteId: 'i1', isLoading: false });
    jest.mocked(runLinkWake).mockClear();
    jest.mocked(appendTaskRun).mockClear();
  });

  const bailed = () =>
    jest
      .mocked(appendTaskRun)
      .mock.calls.map(([run]) => run.detail ?? '')
      .join('|');

  it('hands a wake with no athlete to the wake handler and is not dropped at the athlete check', async () => {
    await runTask({
      data: { data: { event_type: 'LINK_WAKE', wake: 'w1', kind: 'visible' } },
      error: null,
    });

    expect(runLinkWake).toHaveBeenCalledWith({ id: 'w1', kind: 'visible' }, expect.any(Number));
    expect(bailed()).not.toContain('push athlete not signed in');
  });

  it('handles a wake with no one signed in, since a link needs no intervals.icu account', async () => {
    useAuthStore.setState({ athleteId: null, isLoading: false });
    await runTask({
      data: { data: { body: JSON.stringify({ event_type: 'LINK_WAKE', wake: 'w1' }) } },
      error: null,
    });

    expect(runLinkWake).toHaveBeenCalledWith({ id: 'w1', kind: 'quiet' }, expect.any(Number));
  });

  it('still drops an activity push for another athlete, and hands it to no wake handler', async () => {
    await runTask({
      data: { data: { event_type: 'ACTIVITY_UPLOADED', athlete_id: 'other', activity_id: 'a1' } },
      error: null,
    });

    expect(runLinkWake).not.toHaveBeenCalled();
    expect(bailed()).toContain('push athlete not signed in');
  });

  it('does not take a wake that names no id for one', async () => {
    await runTask({ data: { data: { event_type: 'LINK_WAKE', kind: 'visible' } }, error: null });

    expect(runLinkWake).not.toHaveBeenCalled();
  });
});
