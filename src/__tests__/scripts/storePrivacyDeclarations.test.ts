/**
 * Scenario: the App Store and Play privacy labels are set by hand in two
 * consoles, from a record in the tree. A permission added to `app.json`, or a
 * console answer changed on one store only, used to leave the labels saying
 * something the app does not do.
 *
 * Expected behaviour: every capability `app.json` grants is declared or listed
 * as not collected with a reason, on each store; both stores declare the same
 * server-held items; an item filed under the athlete is linked on the App
 * Store; and Play's deletion answer is yes whenever the server can delete
 * what it keeps.
 */

import {
  appJsonCarriers,
  loadAppJson,
  loadPrivacyRecord,
  loadWranglerBindings,
  privacyDeclarationGaps,
  type StorePrivacyRecord,
} from '../../../scripts/store/store-privacy-declarations';

const greenhouseApp = {
  expo: {
    ios: { infoPlist: { UIBackgroundModes: ['remote-notification'] } },
    android: { permissions: ['INTERNET', 'android.permission.POST_NOTIFICATIONS'] },
    plugins: ['./src/plugins/with-greenhouse-sensors', ['expo-notifications', { icon: 'x' }]],
  },
};

const greenhouseBindings = ['GROWER_STORE', 'ADDRESS_LIMIT'];

const notifyCarriers = [
  'backgroundMode:remote-notification',
  'permission:POST_NOTIFICATIONS',
  'plugin:expo-notifications',
];

function greenhouseRecord(): StorePrivacyRecord {
  const removable = ['turning alerts off', 'expiry after a week'];
  return {
    serverHeld: [
      {
        id: 'growerId',
        what: 'grower account id',
        source: 'server',
        ephemeral: false,
        linkedToAthlete: true,
        deletion: removable,
        bindings: ['GROWER_STORE'],
      },
      {
        id: 'alertToken',
        what: 'alert token',
        source: 'server',
        ephemeral: false,
        linkedToAthlete: true,
        deletion: removable,
        bindings: ['GROWER_STORE'],
      },
      {
        id: 'requestCounter',
        what: 'address counter',
        source: 'server',
        ephemeral: true,
        linkedToAthlete: false,
        deletion: [],
        bindings: ['ADDRESS_LIMIT'],
      },
    ],
    noUserData: [{ carriers: ['permission:INTERNET'], note: 'transport only' }],
    appStore: {
      tracking: false,
      dataTypes: [
        {
          category: 'Identifiers',
          type: 'User ID',
          purposes: ['App Functionality'],
          linked: true,
          tracking: false,
          holds: ['growerId'],
          carriers: notifyCarriers,
        },
        {
          category: 'Identifiers',
          type: 'Device ID',
          purposes: ['App Functionality'],
          linked: true,
          tracking: false,
          holds: ['alertToken'],
          carriers: notifyCarriers,
        },
      ],
      notCollected: [],
    },
    play: {
      encryptedInTransit: true,
      deletion: { userCanRequest: true, paths: removable },
      dataTypes: [
        {
          category: 'Personal info',
          type: 'User IDs',
          purposes: ['App functionality'],
          optional: true,
          shared: false,
          ephemeral: false,
          holds: ['growerId'],
          carriers: notifyCarriers,
        },
        {
          category: 'Device or other IDs',
          type: 'Device or other IDs',
          purposes: ['App functionality'],
          optional: true,
          shared: false,
          ephemeral: false,
          holds: ['alertToken'],
          carriers: notifyCarriers,
        },
      ],
      notCollected: [],
    },
  };
}

function withPermission(permission: string) {
  return {
    expo: {
      ...greenhouseApp.expo,
      android: { permissions: [...greenhouseApp.expo.android.permissions, permission] },
    },
  };
}

describe('appJsonCarriers', () => {
  vaultIt('names permissions, background modes, prompts and package plugins', () => {
    const app = {
      expo: {
        ios: {
          infoPlist: {
            UIBackgroundModes: ['location'],
            NSCameraUsageDescription: 'scan a seed packet',
            CFBundleDevelopmentRegion: 'en',
          },
        },
        android: { permissions: ['android.permission.CAMERA', 'VIBRATE'] },
        plugins: ['expo-camera', ['expo-location', {}], './src/plugins/with-local-thing'],
      },
    };
    expect(appJsonCarriers(app)).toEqual([
      'backgroundMode:location',
      'permission:CAMERA',
      'permission:VIBRATE',
      'plugin:expo-camera',
      'plugin:expo-location',
      'usageDescription:NSCameraUsageDescription',
    ]);
  });

  vaultIt('names nothing for an app.json that grants nothing', () => {
    expect(appJsonCarriers({})).toEqual([]);
    expect(appJsonCarriers({ expo: {} })).toEqual([]);
  });
});

describe('privacyDeclarationGaps', () => {
  vaultIt('passes a record that accounts for everything', () => {
    expect(privacyDeclarationGaps(greenhouseApp, greenhouseRecord(), greenhouseBindings)).toEqual(
      []
    );
  });

  it('refuses a permission added to app.json with no declaration, on both stores', () => {
    expect(
      privacyDeclarationGaps(withPermission('CAMERA'), greenhouseRecord(), greenhouseBindings)
    ).toEqual([
      'appStore: permission:CAMERA is in app.json but neither declared nor listed as not collected',
      'play: permission:CAMERA is in app.json but neither declared nor listed as not collected',
    ]);
  });

  vaultIt('refuses a permission accounted for on one store only', () => {
    const record = greenhouseRecord();
    record.appStore.notCollected.push({
      what: 'seed packet scan',
      carriers: ['permission:CAMERA'],
      reason: 'onDevice',
      note: 'read on the device',
    });
    expect(privacyDeclarationGaps(withPermission('CAMERA'), record, greenhouseBindings)).toEqual([
      'play: permission:CAMERA is in app.json but neither declared nor listed as not collected',
    ]);
  });

  vaultIt('accepts a permission listed as not collected with a reason', () => {
    const record = greenhouseRecord();
    for (const store of ['appStore', 'play'] as const) {
      record[store].notCollected.push({
        what: 'seed packet scan',
        carriers: ['permission:CAMERA'],
        reason: 'onDevice',
        note: 'read on the device',
      });
    }
    expect(privacyDeclarationGaps(withPermission('CAMERA'), record, greenhouseBindings)).toEqual(
      []
    );
  });

  vaultIt('refuses a not-collected entry whose reason is none of the three', () => {
    const record = greenhouseRecord();
    for (const store of ['appStore', 'play'] as const) {
      record[store].notCollected.push({
        what: 'seed packet scan',
        carriers: ['permission:CAMERA'],
        reason: 'unimportant' as never,
        note: '',
      });
    }
    expect(privacyDeclarationGaps(withPermission('CAMERA'), record, greenhouseBindings)).toEqual([
      'appStore: seed packet scan gives no reason it is not collected',
      'play: seed packet scan gives no reason it is not collected',
    ]);
  });

  vaultIt('refuses a record entry for a capability app.json no longer grants', () => {
    const record = greenhouseRecord();
    record.noUserData.push({ carriers: ['permission:VIBRATE'], note: 'haptics' });
    expect(privacyDeclarationGaps(greenhouseApp, record, greenhouseBindings)).toEqual([
      'appStore: permission:VIBRATE is in the record but not in app.json',
      'play: permission:VIBRATE is in the record but not in app.json',
    ]);
  });

  it('refuses an identifier declared on one store and not the other', () => {
    const record = greenhouseRecord();
    record.play.dataTypes = record.play.dataTypes.filter((d) => d.type !== 'User IDs');
    expect(privacyDeclarationGaps(greenhouseApp, record, greenhouseBindings)).toEqual([
      'play: does not declare growerId, which appStore declares',
    ]);
  });

  it('refuses a kept item neither store declares', () => {
    const record = greenhouseRecord();
    record.serverHeld.push({
      id: 'greenhouseName',
      what: 'name',
      source: 'server',
      ephemeral: false,
      linkedToAthlete: true,
      deletion: [],
      bindings: ['GROWER_STORE'],
    });
    expect(privacyDeclarationGaps(greenhouseApp, record, greenhouseBindings)).toEqual([
      'appStore: does not declare greenhouseName, which the server keeps',
      'play: does not declare greenhouseName, which the server keeps',
    ]);
  });

  it('refuses a binding in the worker that no entry names', () => {
    expect(
      privacyDeclarationGaps(greenhouseApp, greenhouseRecord(), [
        ...greenhouseBindings,
        'SPARE_STORE',
      ])
    ).toEqual(['wrangler binding SPARE_STORE is held by no entry in the record']);
  });

  vaultIt('refuses an entry that names a binding the worker does not declare', () => {
    const record = greenhouseRecord();
    record.serverHeld[0].bindings = ['RETIRED_STORE'];
    expect(privacyDeclarationGaps(greenhouseApp, record, greenhouseBindings)).toEqual([
      'growerId names RETIRED_STORE, which wrangler.toml does not declare',
    ]);
  });

  vaultIt('refuses a no-data entry filed under the athlete account', () => {
    const record = greenhouseRecord();
    record.serverHeld.push({
      id: 'roomAlarm',
      what: 'alarm that closes a room',
      source: 'server',
      ephemeral: true,
      linkedToAthlete: true,
      deletion: [],
      bindings: ['ADDRESS_LIMIT'],
      noData: 'holds only the alarm',
    });
    expect(privacyDeclarationGaps(greenhouseApp, record, greenhouseBindings)).toEqual([
      "roomAlarm says it holds no data, but is filed under the athlete's account",
    ]);
  });

  vaultIt('refuses an entry that names no binding', () => {
    const record = greenhouseRecord();
    record.serverHeld[2].bindings = [];
    expect(privacyDeclarationGaps(greenhouseApp, record, greenhouseBindings)).toEqual([
      'wrangler binding ADDRESS_LIMIT is held by no entry in the record',
      'requestCounter names no wrangler binding',
    ]);
  });

  vaultIt('refuses a declaration of something the server does not hold', () => {
    const record = greenhouseRecord();
    record.appStore.dataTypes[0].holds.push('soilReadings');
    expect(privacyDeclarationGaps(greenhouseApp, record, greenhouseBindings)).toEqual([
      'appStore: declares soilReadings, which the server does not hold',
    ]);
  });

  vaultIt('asks nothing of an ephemeral item', () => {
    const record = greenhouseRecord();
    expect(record.serverHeld.some((i) => i.ephemeral)).toBe(true);
    expect(privacyDeclarationGaps(greenhouseApp, record, greenhouseBindings)).toEqual([]);
  });

  vaultIt('refuses "not linked" for an item filed under the account', () => {
    const record = greenhouseRecord();
    record.appStore.dataTypes[1].linked = false;
    expect(privacyDeclarationGaps(greenhouseApp, record, greenhouseBindings)).toEqual([
      "appStore: Device ID is declared not linked, but alertToken is filed under the athlete's account",
    ]);
  });

  it('refuses "cannot be deleted" on Play when the server can delete what it keeps', () => {
    const record = greenhouseRecord();
    record.play.deletion = { userCanRequest: false, paths: [] };
    expect(privacyDeclarationGaps(greenhouseApp, record, greenhouseBindings)).toEqual([
      'play: says data cannot be deleted, but growerId, alertToken can be ' +
        '(turning alerts off; expiry after a week)',
    ]);
  });

  vaultIt('accepts "cannot be deleted" when nothing kept has a deletion path', () => {
    const record = greenhouseRecord();
    for (const item of record.serverHeld) item.deletion = [];
    record.play.deletion = { userCanRequest: false, paths: [] };
    expect(privacyDeclarationGaps(greenhouseApp, record, greenhouseBindings)).toEqual([]);
  });
});

describe('the record in the tree', () => {
  it('accounts for app.json and agrees across the two stores', () => {
    expect(
      privacyDeclarationGaps(loadAppJson(), loadPrivacyRecord(), loadWranglerBindings())
    ).toEqual([]);
  });

  it('declares the Apple Health data on the App Store as used for the app, not linked, not tracked', () => {
    const healthAndFitness = loadPrivacyRecord().appStore.dataTypes.filter(
      (dataType) => dataType.category === 'Health and Fitness'
    );
    expect(healthAndFitness.map((dataType) => dataType.type).sort()).toEqual(['Fitness', 'Health']);
    for (const dataType of healthAndFitness) {
      expect(dataType).toEqual(
        expect.objectContaining({
          purposes: ['App Functionality'],
          linked: false,
          tracking: false,
        })
      );
    }
  });

  vaultIt('declares the Android Drive backup on Play as going to the athlete only', () => {
    const record = loadPrivacyRecord();
    const drive = (entries: StorePrivacyRecord['play']['notCollected']) =>
      entries.filter((entry) => entry.what === 'Google Drive backups');
    expect(drive(record.play.notCollected)).toEqual([
      expect.objectContaining({ reason: 'athletesOwnAccount' }),
    ]);
    expect(drive(record.appStore.notCollected)).toEqual([]);
  });

  vaultIt(
    'says in both halves that the iOS build writes only names, sections and settings to iCloud Drive',
    () => {
      const record = loadPrivacyRecord();
      const icloud = (entries: StorePrivacyRecord['play']['notCollected']) =>
        entries.filter((entry) => entry.what === 'iCloud Drive backups');
      const metadataOnly = expect.objectContaining({
        note: expect.stringMatching(/writes names, sections and settings only/),
      });
      expect(icloud(record.appStore.notCollected)).toEqual([metadataOnly]);
      expect(icloud(record.play.notCollected)).toEqual([metadataOnly]);
    }
  );

  vaultIt(
    'names the Garmin key on both stores and says Google Drive can hold activity data',
    () => {
      const record = loadPrivacyRecord();
      for (const { notCollected } of [record.appStore, record.play]) {
        const note = (what: string) => notCollected.find((entry) => entry.what === what)?.note;
        expect(note('Sign-in tokens')).toMatch(/Garmin key/);
        expect(note('Garmin connection')).toMatch(/No server of ours/);
      }
      const drive = record.play.notCollected.find((entry) => entry.what === 'Google Drive backups');
      expect(drive?.note).toMatch(/activity data and wellness/);
    }
  );
});
