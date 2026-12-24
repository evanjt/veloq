import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import { AppState, Platform } from 'react-native';
import { updateWidgetSnapshot } from '@/features/home';
import { awaitActivityBody } from '@/features/insights/lib/awaitActivityBody';
import { presentActivityNotification } from '@/features/settings/lib/notifications/notificationService';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { appendTaskRun } from '@/features/insights/lib/taskRunLog';

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(() => ({
        setNotificationTemplates: (...args: unknown[]) => mockSetNotificationTemplates(...args),
        setSyncCredentials: jest.fn(),
        clearSyncCredentials: jest.fn(),
      })),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(() => ({
        setSyncCredentials: jest.fn(),
        clearSyncCredentials: jest.fn(),
      })),
    }),
  ])
);

jest.mock('expo-task-manager', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-task-manager', [
    () => ({
      ...jest.requireActual('expo-task-manager'),
      defineTask: jest.fn(),
    }),
    () => ({
      ...jest.requireActual('expo-task-manager'),
      defineTask: jest.fn(),
      isTaskRegisteredAsync: jest.fn(async () => false),
      unregisterTaskAsync: jest.fn(async () => undefined),
    }),
  ])
);

const mockWakeCalls: string[] = [];

function setAppState(state: string) {
  Object.defineProperty(AppState, 'currentState', { value: state, configurable: true });
}
jest.mock('@/shared/native/appGroup', () => ({
  ...jest.requireActual('@/shared/native/appGroup'),
  beginBackgroundTask: jest.fn(() => {
    mockWakeCalls.push('begin');
    return 1;
  }),
  endBackgroundTask: jest.fn(() => {
    mockWakeCalls.push('end');
  }),
  resumeEngineForWake: jest.fn(() => {
    mockWakeCalls.push('resume');
    return true;
  }),
  prepareEngineForSuspension: jest.fn(async () => true),
  releaseEngineWake: jest.fn(async () => {
    mockWakeCalls.push('stop');
    return true;
  }),
}));

jest.mock('@/features/insights/lib/taskRunLog', () => ({
  appendTaskRun: jest.fn(async () => undefined),
}));

jest.mock('@/features/insights/lib/awaitActivityBody', () => ({
  awaitActivityBody: jest.fn(async () => null),
}));

jest.mock('@/features/settings/lib/notifications/notificationService', () => ({
  presentActivityNotification: jest.fn(async () => undefined),
}));

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        settings: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).settings,
        sync: {
          ...require('@/__tests__/__shared__/veloqrsStub').sync,
          readyActivityBodies: jest.fn(async () => true),
        },
        activities: {
          hasActivity: jest.fn(() => false),
          activityNotification: jest.fn(() => null),
        },
        engine: {
          ...require('@/__tests__/__shared__/veloqrsStub').fetchCalls,
          ...require('@/__tests__/__shared__/veloqrsStub').pushCalls,
          triggerRefresh: jest.fn(),
        },
      }),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        sync: {
          ...require('@/__tests__/__shared__/veloqrsStub').sync,
          readyActivityBodies: (activityId: string) => mockReadyActivityBodies(activityId),
        },
        activities: { hasActivity: jest.fn(() => true), activityNotification: jest.fn(() => null) },
        sections: {
          indexNewActivity: jest.fn(() => ({ matchedSections: 0, insertedPortions: 0 })),
        },
        engine: {
          ...require('@/__tests__/__shared__/veloqrsStub').fetchCalls,
          ...require('@/__tests__/__shared__/veloqrsStub').pushCalls,
          triggerRefresh: jest.fn(),
        },
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        sync: {
          ...require('@/__tests__/__shared__/veloqrsStub').sync,
          pullGarminForActivity: (id: string) => mockPullGarminForActivity(id),
          readyActivityBodies: (activityId: string) => mockReadyActivityBodies(activityId),
        },
        activities: { hasActivity: jest.fn(() => true), activityNotification: jest.fn(() => null) },
        sections: {
          indexNewActivity: jest.fn(() => ({ matchedSections: 0, insertedPortions: 0 })),
        },
        engine: {
          ...require('@/__tests__/__shared__/veloqrsStub').fetchCalls,
          ...require('@/__tests__/__shared__/veloqrsStub').pushCalls,
          triggerRefresh: jest.fn(),
        },
      }),
  ])
);

jest.mock('@/features/home', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/home',
    [() => jest.requireActual('@/features/home'), () => ({ updateWidgetSnapshot: jest.fn() })],
    1
  )
);

const mockSetNotificationTemplates = jest.fn();

type TaskBody = (arg: { data: unknown; error: unknown }) => Promise<void>;

const activityPush = {
  data: { data: { event_type: 'ACTIVITY_UPLOADED', activity_id: 'i1234', athlete_id: '12345' } },
  error: null,
};

const mockReadyActivityBodies = jest.fn(async (_activityId: string) => true);

const mockAwaitActivityBody = awaitActivityBody as jest.MockedFunction<typeof awaitActivityBody>;

const mockAppendTaskRun = appendTaskRun as jest.MockedFunction<typeof appendTaskRun>;

function readiedEntries() {
  return mockAppendTaskRun.mock.calls.map(([entry]) => entry).filter((e) => e.stage === 'readied');
}

const mockPullGarminForActivity = jest.fn((_activityId: string) => true);

// The task module registers its body once, when it first loads; every block reads that body.
let loadedTaskBody: TaskBody | undefined;

function backgroundTaskBody(): TaskBody {
  if (!loadedTaskBody) {
    const defineTask = TaskManager.defineTask as jest.MockedFunction<typeof TaskManager.defineTask>;
    require('@/features/insights/backgroundInsightTask');
    loadedTaskBody = defineTask.mock.calls.find(
      (c) => c[0] === 'veloq-background-insight'
    )![1] as never;
  }
  return loadedTaskBody!;
}

afterAll(settleVariants);

describe('backgroundInsightTask', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-task-manager', 0);
    useVariant('veloqrs', 0);
    useVariant('@/features/home', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('backgroundTaskColdI18n', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 0);
      useVariant('veloqrs', 0);
      useVariant('@/features/home', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: an activity push wakes the task in a process that never ran the
     * launch path, so i18next holds no bundle. The athlete's saved language is
     * German.
     *
     * Expected behaviour: the task initialises i18next in the saved language before
     * it hands the notification templates to the engine, so the templates are
     * German text and no template is a key path.
     */

    describe('the push task on a cold start', () => {
      it('hands the engine templates in the saved language', async () => {
        jest.replaceProperty(Platform, 'OS', 'android');
        (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => {
          if (key === 'intervals_access_token') return 'token-abc';
          if (key === 'intervals_athlete_id') return '12345';
          return null;
        });
        await AsyncStorage.setItem('veloq-language-preference', 'de-DE');
        await AsyncStorage.setItem(
          'veloq-notification-preferences',
          JSON.stringify({ enabled: true, categories: { sectionPr: true, fitnessMilestone: true } })
        );

        let runTask!: TaskBody;
        jest.isolateModules(() => {
          require('@/features/insights/backgroundInsightTask');
          const defineTask = TaskManager.defineTask as jest.Mock;
          runTask = defineTask.mock.calls.find((c) => c[0] === 'veloq-background-insight')![1];
        });

        await runTask({
          data: {
            data: { event_type: 'ACTIVITY_UPLOADED', activity_id: 'i77', athlete_id: '12345' },
          },
          error: null,
        });

        expect(mockSetNotificationTemplates).toHaveBeenCalledTimes(1);
        const [locale, templates] = mockSetNotificationTemplates.mock.calls[0] as [
          string,
          { key: string; value: string }[],
        ];
        expect(locale).toBe('de-DE');
        expect(
          templates.find((t) => t.key === 'notifications.activityBody.sectionPrCount')?.value
        ).toBe('PR auf {{count}} Abschnitten');
        expect(templates.filter((t) => t.value === t.key)).toEqual([]);
      });
    });
  });

  describe('backgroundTaskWidgetRefresh', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 1);
      useVariant('veloqrs', 1);
      useVariant('@/features/home', 1);
    });

    /**
     * Scenario: a silent push for a new activity wakes the headless task while the
     * athlete has notifications switched off.
     *
     * Expected behaviour: the activity is still ingested and the widgets are
     * redrawn from it. Notification preferences gate the tray entry only.
     */

    describe('background insight task widget refresh', () => {
      let runTask: TaskBody;

      beforeAll(() => {
        runTask = backgroundTaskBody();
      });

      beforeEach(async () => {
        jest.clearAllMocks();
        await AsyncStorage.clear();
        (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => {
          if (key === 'intervals_access_token') return 'token-abc';
          if (key === 'intervals_athlete_id') return '12345';
          return null;
        });
      });

      it('ingests and redraws the widgets with notifications switched off', async () => {
        await AsyncStorage.setItem(
          'veloq-notification-preferences',
          JSON.stringify({ enabled: false })
        );

        await runTask(activityPush);

        expect(awaitActivityBody).toHaveBeenCalled();
        expect(updateWidgetSnapshot).toHaveBeenCalled();
        expect(presentActivityNotification).not.toHaveBeenCalled();
      });

      it('ingests and redraws the widgets when no preference was ever saved', async () => {
        await runTask(activityPush);

        expect(awaitActivityBody).toHaveBeenCalled();
        expect(updateWidgetSnapshot).toHaveBeenCalled();
        expect(presentActivityNotification).not.toHaveBeenCalled();
      });
    });
  });
});

describe('pushReadiesActivityBodies', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 1);
    useVariant('expo-task-manager', 1);
    useVariant('veloqrs', 2);
    useVariant('@/features/home', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: an activity push wakes the background task after the platform's
   * own push handler stored the detail and the track. Where that handler leaves
   * the streams and intervals owed, nothing else fetches them before the tap,
   * so the activity opens offline with every chart waiting on the network.
   *
   * Expected behaviour: once the detail has landed, the task asks the engine to
   * ready the activity's remaining bodies, waits for the answer within a
   * deadline, and records the outcome in its run log.
   */

  describe('the push task readying the pushed activity', () => {
    let runTask: TaskBody;

    beforeAll(() => {
      runTask = backgroundTaskBody();
    });

    beforeEach(async () => {
      jest.clearAllMocks();
      jest.replaceProperty(Platform, 'OS', 'ios');
      mockReadyActivityBodies.mockImplementation(async () => true);
      mockAwaitActivityBody.mockResolvedValue({
        id: 'i77',
        name: 'Harbour loop',
        sportType: 'Ride',
      } as never);
      (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => {
        if (key === 'intervals_access_token') return 'token-abc';
        if (key === 'intervals_athlete_id') return '12345';
        return null;
      });
      await AsyncStorage.setItem(
        'veloq-notification-preferences',
        JSON.stringify({ enabled: true, categories: { sectionPr: true, fitnessMilestone: true } })
      );
    });

    afterEach(() => {
      jest.restoreAllMocks();
      jest.useRealTimers();
    });

    function deliver(athleteId = '12345') {
      return runTask({
        data: {
          data: { event_type: 'ACTIVITY_UPLOADED', activity_id: 'i77', athlete_id: athleteId },
        },
        error: null,
      });
    }

    describe('on a suspended engine', () => {
      beforeEach(() => {
        mockWakeCalls.length = 0;
        setAppState('background');
        mockReadyActivityBodies.mockImplementation(async () => {
          mockWakeCalls.push('ready');
          return true;
        });
      });

      it('resumes the engine before readying and stops it before the task ends', async () => {
        await deliver();

        expect(mockWakeCalls).toEqual(['begin', 'resume', 'ready', 'stop', 'end']);
      });

      it('stops the engine when readying throws', async () => {
        mockReadyActivityBodies.mockImplementation(async () => {
          throw new Error('engine closed');
        });

        await deliver();

        expect(mockWakeCalls).toEqual(['begin', 'resume', 'stop', 'end']);
      });

      it('leaves the engine alone when the app is in front', async () => {
        setAppState('active');

        await deliver();

        expect(mockWakeCalls).toEqual(['ready']);
      });
    });

    it('readies the activity once its detail has landed and logs that it is ready', async () => {
      await deliver();

      expect(mockReadyActivityBodies).toHaveBeenCalledTimes(1);
      expect(mockReadyActivityBodies).toHaveBeenCalledWith('i77');
      expect(readiedEntries()).toEqual([
        expect.objectContaining({ activityId: 'i77', detail: expect.stringMatching(/^ready/) }),
      ]);
    });

    it('logs the bodies still owed when the engine could not fetch them all', async () => {
      mockReadyActivityBodies.mockImplementation(async () => false);

      await deliver();

      expect(readiedEntries()).toEqual([
        expect.objectContaining({
          activityId: 'i77',
          detail: expect.stringMatching(/^still owed/),
        }),
      ]);
    });

    it('does not ready an activity whose detail never landed', async () => {
      mockAwaitActivityBody.mockResolvedValue(null);

      await deliver();

      expect(mockReadyActivityBodies).not.toHaveBeenCalled();
      expect(readiedEntries()).toEqual([]);
    });

    it('does not ready an activity addressed to another athlete', async () => {
      await deliver('another-athlete');

      expect(mockReadyActivityBodies).not.toHaveBeenCalled();
    });

    it('ends the task at the deadline when the engine never answers', async () => {
      jest.useFakeTimers();
      mockReadyActivityBodies.mockImplementation(() => new Promise<boolean>(() => {}));

      const run = deliver();
      let settled = false;
      void run.finally(() => {
        settled = true;
      });
      for (let i = 0; i < 120 && !settled; i++) {
        await jest.advanceTimersByTimeAsync(500);
      }
      await run;

      expect(settled).toBe(true);
      expect(readiedEntries()).toEqual([
        expect.objectContaining({ activityId: 'i77', detail: expect.stringMatching(/^timed out/) }),
      ]);
    });

    it('logs a failure rather than ending the task when the engine throws', async () => {
      mockReadyActivityBodies.mockImplementation(async () => {
        throw new Error('engine closed');
      });

      await deliver();

      expect(readiedEntries()).toEqual([
        expect.objectContaining({ activityId: 'i77', detail: 'failed: engine closed' }),
      ]);
    });
  });
});

describe('pushStartsGarminPass', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 1);
    useVariant('expo-task-manager', 1);
    useVariant('veloqrs', 3);
    useVariant('@/features/home', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: a push names an activity whose detail has landed.
   *
   * Expected behaviour: the engine is asked once, with that activity's id,
   * whether it came from Garmin and starts a pass if so; an engine that throws
   * does not end the task before the activity is readied.
   */

  describe('the push task starting a Garmin pass', () => {
    let runTask: TaskBody;

    beforeAll(() => {
      runTask = backgroundTaskBody();
    });

    beforeEach(async () => {
      jest.clearAllMocks();
      jest.replaceProperty(Platform, 'OS', 'ios');
      (awaitActivityBody as jest.Mock).mockResolvedValue({ id: 'i77', name: 'Harbour loop' });
      (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => {
        if (key === 'intervals_access_token') return 'token-abc';
        if (key === 'intervals_athlete_id') return '12345';
        return null;
      });
      await AsyncStorage.setItem(
        'veloq-notification-preferences',
        JSON.stringify({ enabled: true, categories: { sectionPr: true, fitnessMilestone: true } })
      );
    });

    const deliver = () =>
      runTask({
        data: {
          data: { event_type: 'ACTIVITY_UPLOADED', activity_id: 'i77', athlete_id: '12345' },
        },
        error: null,
      });

    it('asks the engine once with the pushed activity id', async () => {
      await deliver();

      expect(mockPullGarminForActivity).toHaveBeenCalledTimes(1);
      expect(mockPullGarminForActivity).toHaveBeenCalledWith('i77');
    });

    it('still readies the activity when the engine throws', async () => {
      mockPullGarminForActivity.mockImplementationOnce(() => {
        throw new Error('engine closed');
      });

      await deliver();

      expect(mockReadyActivityBodies).toHaveBeenCalledWith('i77');
    });

    it('asks nothing for an activity whose detail never landed', async () => {
      (awaitActivityBody as jest.Mock).mockResolvedValue(null);

      await deliver();

      expect(mockPullGarminForActivity).not.toHaveBeenCalled();
    });
  });
});
