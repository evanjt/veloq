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

describe('privacyDeclarationGaps', () => {
  it('refuses a permission added to app.json with no declaration, on both stores', () => {
    expect(
      privacyDeclarationGaps(withPermission('CAMERA'), greenhouseRecord(), greenhouseBindings)
    ).toEqual([
      'appStore: permission:CAMERA is in app.json but neither declared nor listed as not collected',
      'play: permission:CAMERA is in app.json but neither declared nor listed as not collected',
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

  it('refuses "cannot be deleted" on Play when the server can delete what it keeps', () => {
    const record = greenhouseRecord();
    record.play.deletion = { userCanRequest: false, paths: [] };
    expect(privacyDeclarationGaps(greenhouseApp, record, greenhouseBindings)).toEqual([
      'play: says data cannot be deleted, but growerId, alertToken can be ' +
        '(turning alerts off; expiry after a week)',
    ]);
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
});
