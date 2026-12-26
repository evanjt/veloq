/**
 * Scenario: the engine set the library aside and rebuilt it.
 *
 * Expected behaviour: no dialog or modal is ever raised. A rebuild that lost
 * nothing the athlete owns says nothing. One that lost owned rows leaves one
 * entry in the notification panel that names only the loss and the way back.
 */
import { Alert } from 'react-native';
import * as Notifications from 'expo-notifications';

import {
  captureQuarantineReport,
  warnWhenLibraryReplaced,
} from '@/features/settings/lib/backup/quarantineReport';
import { initialiseI18n } from '@/i18n';

const mockTake = jest.fn();

jest.mock('@/shared/native/engine', () => ({
  getEngine: () => ({ takeQuarantineReport: () => mockTake() }),
  getRouteDbPath: () => null,
  isEngineReady: () => true,
}));

const mockOpenedId = jest.fn();
jest.mock('@/shared/native/libraryId', () => ({ readLibraryId: () => mockOpenedId() }));

jest.mock('expo-notifications', () => ({
  ...jest.requireActual('expo-notifications'),
  AndroidImportance: { DEFAULT: 3 },
  scheduleNotificationAsync: jest.fn().mockResolvedValue('id'),
  setNotificationChannelAsync: jest.fn().mockResolvedValue(undefined),
  getPermissionsAsync: jest.fn(),
}));

const mocked = Notifications as jest.Mocked<typeof Notifications>;

const none = {
  history: 0,
  geometry: 0,
  pins: 0,
  sections: 0,
  intents: 0,
  recordings: 0,
  routeNames: 0,
  ridesCarried: 0,
  ridesLost: 0,
  settings: 0,
  settingsUnread: false,
  historyUnread: 0,
  geometryUnread: 0,
  pinsUnread: 0,
  sectionsUnread: 0,
  intentsUnread: 0,
  recordingsUnread: 0,
  routeNamesUnread: 0,
  activityDetailsUnread: 0,
  liftsUnread: 0,
  filesUnread: 0,
  othersUnread: 0,
  unrefillableUnread: 0,
  anythingLost: false,
};

function allowNotifications(granted: boolean) {
  mocked.getPermissionsAsync.mockResolvedValue({
    status: granted ? 'granted' : 'denied',
    granted,
    canAskAgain: !granted,
    expires: 'never',
  } as never);
}

async function capture(report: unknown) {
  mockTake.mockReturnValue(report);
  captureQuarantineReport();
  await new Promise((resolve) => setImmediate(resolve));
}

function posted(): { identifier?: string; content: { title: string; body: string } }[] {
  return mocked.scheduleNotificationAsync.mock.calls.map(([request]) => request as never);
}

let alertSpy: jest.SpyInstance;

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

beforeEach(() => {
  jest.clearAllMocks();
  allowNotifications(true);
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

afterEach(() => alertSpy.mockRestore());

describe('a rebuilt library', () => {
  it('raises nothing when no owned row was lost, whatever else came across', async () => {
    await capture({ ...none, sections: 14, history: 92, ridesCarried: 3 });

    expect(alertSpy).not.toHaveBeenCalled();
    expect(posted()).toEqual([]);
  });

  it('raises nothing when the engine reports no quarantine', async () => {
    await capture(null);
    expect(alertSpy).not.toHaveBeenCalled();
    expect(posted()).toEqual([]);
  });

  it('posts one warning naming two lost sections and holds no kept count', async () => {
    await capture({ ...none, sections: 14, sectionsUnread: 2, anythingLost: true });

    expect(alertSpy).not.toHaveBeenCalled();
    const [warning, ...rest] = posted();
    expect(rest).toEqual([]);
    expect(warning.content.body).toContain('2 of your own sections');
    expect(warning.content.body).toContain('backup');
    expect(warning.content.body).not.toMatch(/14|kept/i);
  });

  it('names every kind of loss in one entry', async () => {
    await capture({
      ...none,
      ridesLost: 1,
      recordingsUnread: 2,
      routeNamesUnread: 3,
      pinsUnread: 4,
      settingsUnread: true,
      anythingLost: true,
    });

    expect(posted()).toHaveLength(1);
    const { body } = posted()[0].content;
    for (const count of ['1 activity', '2 recordings', '3 named routes', '4 pinned']) {
      expect(body).toContain(count);
    }
    expect(body).toContain('export and backup choices');
  });

  it('names lost activity edits, lifts, kept files and other records', async () => {
    await capture({
      ...none,
      activityDetailsUnread: 2,
      liftsUnread: 1,
      filesUnread: 3,
      othersUnread: 4,
      unrefillableUnread: 5,
      anythingLost: true,
    });

    expect(posted()).toHaveLength(1);
    const { body } = posted()[0].content;
    for (const text of [
      '2 activity edits',
      '1 strength record',
      '3 kept original files',
      '4 other saved records',
      '5 days or plans from files that no sync brings back',
    ]) {
      expect(body).toContain(text);
    }
  });

  it('leaves the panel alone when notifications are not allowed', async () => {
    allowNotifications(false);
    await capture({ ...none, sectionsUnread: 1, anythingLost: true });

    expect(alertSpy).not.toHaveBeenCalled();
    expect(posted()).toEqual([]);
  });
});

describe('a library the device remembered that did not open', () => {
  async function launch(mirrored: string | null, opened: string | null, tookReport = false) {
    mockOpenedId.mockReturnValue(opened);
    warnWhenLibraryReplaced(mirrored, tookReport);
    await new Promise((resolve) => setImmediate(resolve));
  }

  it('posts one panel notice when the mirrored id is not the opened one', async () => {
    await launch('a', 'b');

    expect(alertSpy).not.toHaveBeenCalled();
    expect(posted()).toHaveLength(1);
    expect(posted()[0].content.body).toContain('backup');
  });

  it.each([
    ['no mirror: a fresh install or an upgrade that wrote none', null, 'b', false],
    ['the same id: a relaunch, or a sign-out and back in', 'a', 'a', false],
    ['a wipe: the mirror was forgotten', null, 'c', false],
    ['a rebuild report, which posts its own warning', 'a', 'b', true],
    ['an opened library that names no id', 'a', null, false],
  ])('posts nothing for %s', async (_name, mirrored, opened, tookReport) => {
    await launch(mirrored, opened, tookReport);
    expect(posted()).toEqual([]);
  });
});
