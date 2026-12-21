import { buildPushMessages, pushDataFor, silentPush } from '../../../oauth-proxy/src/pushMessages';
import { wakeMessage } from '../../../oauth-proxy/src/link/wake';
import { athleteKey, tokenOwnerKey } from '../../../oauth-proxy/src/keys';

describe('android push carries no placeholder', () => {
  // Scenario: an activity is uploaded and the worker pushes to every registered
  // device. On Android the FCM SDK draws a visible push itself while the app is
  // in the background, before any code of ours runs.
  //
  // Expected behaviour: an Android token gets the silent data push alone. The
  // native worker posts the enriched entry under its own `activity-<id>` tag and
  // cannot replace the placeholder, so a visible push to Android leaves two
  // entries in the tray for one ride. iOS keeps the visible push: its service
  // extension rewrites it in place, and a silent push does not wake a force-quit
  // app there.

  const TOKEN = 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]';
  const VISIBLE = { title: 'Activity recorded', body: 'New activity received' };

  function messages(platform?: string) {
    return buildPushMessages(TOKEN, { activity_id: 'a-1' }, VISIBLE, platform);
  }

  describe('the placeholder the server sends', () => {
    it('sends an Android token the silent push alone', () => {
      const sent = messages('android');
      expect(sent).toHaveLength(1);
      expect(sent[0]._contentAvailable).toBe(true);
    });

    it('still sends iOS both, since the extension rewrites the visible one', () => {
      const sent = messages('ios');
      expect(sent).toHaveLength(2);
      expect(sent[0].title).toBe(VISIBLE.title);
      expect(sent[1]._contentAvailable).toBe(true);
    });

    it('gives the iOS visible push of one activity the same collapse id for every event', () => {
      const visibleFor = (activityId: string) =>
        buildPushMessages(TOKEN, { activity_id: activityId, event_type: 'x' }, VISIBLE, 'ios')[0];
      expect(visibleFor('a-1').collapseId).toBe('activity-a-1');
      expect(visibleFor('a-1').threadId).toBe('activity-a-1');
      expect(visibleFor('a-2').collapseId).not.toBe(visibleFor('a-1').collapseId);
    });

    it('sets no collapse id on iOS when the event names no activity', () => {
      const visible = buildPushMessages(TOKEN, {}, VISIBLE, 'ios')[0];
      expect(visible.collapseId).toBeUndefined();
    });
  });
});

describe('push mutable content', () => {
  // Scenario: the worker sends an iOS device two pushes, a visible one the OS
  // draws and a silent one that wakes the background task, and an Android device
  // the silent one alone.
  //
  // Expected behaviour: the visible one carries `mutableContent`. APNs never
  // invokes a Notification Service Extension without it, and on iOS that
  // extension is the only thing woken deterministically by a visible push, a
  // force-quit included. Without the field every native iOS enrichment path is
  // unreachable, and it fails as "the extension never ran" with nothing naming
  // the cause.

  const TOKEN = 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]';
  const VISIBLE = { title: 'Activity recorded', body: 'New activity received' };

  function messages(platform?: string, visible = VISIBLE as typeof VISIBLE | null) {
    return buildPushMessages(TOKEN, { activity_id: 'a-1' }, visible, platform);
  }

  describe('the messages one device gets', () => {
    it('marks the visible push mutable, so an iOS extension can rewrite it', () => {
      const [visible] = messages('ios');
      expect(visible.mutableContent).toBe(true);
    });

    it('sends only the silent push when there is no visible content', () => {
      const sent = messages('ios', null);
      expect(sent).toHaveLength(1);
      expect(sent[0]._contentAvailable).toBe(true);
    });

    it('keeps the silent push free of anything that would make it a notification', () => {
      const sent = messages('android');
      const silent = sent[sent.length - 1];
      for (const field of ['title', 'body', 'channelId', 'sound']) {
        expect(silent[field]).toBeUndefined();
      }
    });

    it('drops the silent push to normal priority on iOS, which APNs requires', () => {
      expect(messages('ios').at(-1)?.priority).toBe('normal');
      expect(messages('android').at(-1)?.priority).toBe('high');
    });

    it('carries the deep link on the visible push, so a tap lands on the activity', () => {
      const [visible] = messages('ios');
      expect(visible.data).toMatchObject({ activityId: 'a-1', route: '/activity/a-1' });
    });
  });
});

describe('push payload fields', () => {
  const EVENT = { type: 'ACTIVITY_UPLOADED', athlete_id: 'i123', activity: { id: 'a-1' } };

  describe('the push data', () => {
    it('holds only the event type, athlete id and activity id', () => {
      expect(Object.keys(pushDataFor(EVENT)).sort()).toEqual([
        'activity_id',
        'athlete_id',
        'event_type',
      ]);
    });
  });
});

describe('the silent push shape has one owner', () => {
  const TOKEN = 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]';

  it('is the message the event push and the wake push both send', () => {
    const data = { event_type: 'LINK_WAKE' };
    const event = buildPushMessages(TOKEN, data, { title: 't', body: 'b' }, 'android');
    expect(event).toEqual([silentPush(TOKEN, data, 'android')]);
    const wake = wakeMessage({ token: TOKEN, platform: 'ios' }, 'w', 'quiet');
    expect(wake).toMatchObject({
      to: TOKEN,
      priority: 'normal',
      _contentAvailable: true,
    });
    expect(silentPush(TOKEN, {}, 'ios')).toEqual({
      to: TOKEN,
      data: {},
      priority: 'normal',
      _contentAvailable: true,
    });
  });

  it('builds the DEVICE_TOKENS keys in one place', () => {
    expect(athleteKey('42')).toBe('athlete:42');
    expect(tokenOwnerKey('tok')).toBe('token:tok');
  });
});
