import { buildPushMessages, pushDataFor, silentPush } from '../../../oauth-proxy/src/pushMessages';
import { wakeMessage } from '../../../oauth-proxy/src/link/wake';
import { athleteKey, tokenOwnerKey } from '../../../oauth-proxy/src/keys';
import { readFileSync } from 'fs';
import { join } from 'path';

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

    vaultIt('carries no title or body to Android, which is what the OS would draw', () => {
      for (const message of messages('android')) {
        expect(message.title).toBeUndefined();
        expect(message.body).toBeUndefined();
      }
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

    vaultIt('keeps the silent push identical on Android to what it was', () => {
      const silent = messages('android')[0];
      expect(silent).toEqual({
        to: TOKEN,
        data: { activity_id: 'a-1' },
        priority: 'high',
        _contentAvailable: true,
      });
    });

    vaultIt('sends an unknown platform the silent push alone', () => {
      const sent = messages(undefined);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toEqual({
        to: TOKEN,
        data: { activity_id: 'a-1' },
        priority: 'high',
        _contentAvailable: true,
      });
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

    vaultIt('sends Android no visible push at all, so there is none to mark', () => {
      expect(messages('android')).toHaveLength(1);
    });

    vaultIt('leaves the silent push alone: a mutable content-available push is not a thing', () => {
      const sent = messages('ios');
      const silent = sent[sent.length - 1];
      expect(silent._contentAvailable).toBe(true);
      expect(silent.mutableContent).toBeUndefined();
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

    vaultIt('omits the deep link when the event names no activity', () => {
      const [visible] = buildPushMessages(TOKEN, {}, VISIBLE, 'ios');
      expect(visible.data).toEqual({});
    });
  });
});

describe('push payload fields', () => {
  // Scenario: the worker builds the data object every device receives, which
  // passes through Expo and, on iOS, Apple.
  //
  // Expected behaviour: it holds exactly the event type, the athlete id the
  // device checks against its signed-in athlete, and the activity id. No send
  // timestamp or other field rides along, because the privacy page lists what
  // the push carries.

  const TOKEN = 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]';
  const EVENT = { type: 'ACTIVITY_UPLOADED', athlete_id: 'i123', activity: { id: 'a-1' } };

  describe('the push data', () => {
    it('holds only the event type, athlete id and activity id', () => {
      expect(Object.keys(pushDataFor(EVENT)).sort()).toEqual([
        'activity_id',
        'athlete_id',
        'event_type',
      ]);
    });

    vaultIt('carries a null activity id when the event has no activity', () => {
      expect(pushDataFor({ type: 'X', athlete_id: 'i123' }).activity_id).toBeNull();
    });

    vaultIt('adds only the tap keys to the iOS visible push and nothing to the silent one', () => {
      const data = pushDataFor(EVENT);
      const [visible, silent] = buildPushMessages(TOKEN, data, { title: 't', body: 'b' }, 'ios');
      expect(Object.keys(visible.data as object).sort()).toEqual([
        'activityId',
        'activity_id',
        'athlete_id',
        'event_type',
        'route',
      ]);
      expect(Object.keys(silent.data as object).sort()).toEqual([
        'activity_id',
        'athlete_id',
        'event_type',
      ]);
    });
  });

  describe('the privacy page', () => {
    const page = readFileSync(join(__dirname, '../../../site/static/privacy/index.html'), 'utf8');
    const athleteWord: Record<string, RegExp> = {
      en: /athlete ID/,
      es: /ID de atleta/,
      fr: /ID d'athlète/,
    };
    const pushListKeys = ['thirdParty.expo.item2', 'pushNotifications.howItWorks.item2'];

    vaultIt('names the athlete id in every sentence that lists what the push carries', () => {
      const sentences = pushListKeys.flatMap((key) => {
        const markup = page.match(new RegExp(`data-i18n="${key}">([^<]*)<`));
        const table = [...page.matchAll(new RegExp(`"${key}": "((?:[^"\\\\]|\\\\.)*)"`, 'g'))];
        return [markup?.[1], ...table.map((m) => m[1])].map((text) => ({ key, text }));
      });
      expect(sentences).toHaveLength(pushListKeys.length * 4);
      for (const { key, text } of sentences) {
        expect({
          key,
          text,
          named: Object.values(athleteWord).some((re) => re.test(text ?? '')),
        }).toEqual({
          key,
          text,
          named: true,
        });
      }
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
