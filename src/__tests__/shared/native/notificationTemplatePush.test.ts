/**
 * Scenario: a push arrives with the app killed. The native handler builds the
 * body in Rust, and the crate holds no locale bundles of its own.
 *
 * Expected behaviour: whatever locale the app was last running in, the seventeen
 * resolved templates are already in the engine, and a bundle that has not
 * loaded yet is never the thing that gets stored.
 */

import { initialiseI18n, changeLanguage, i18n } from '@/i18n';
import {
  NOTIFICATION_DATE_KEYS,
  NOTIFICATION_TEMPLATE_KEYS,
  pushNotificationTemplates,
} from '@/i18n/notificationTemplates';

const setNotificationTemplates = jest.fn();

let mockEngine: { setNotificationTemplates: jest.Mock } | null = null;

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => mockEngine,
}));

beforeAll(async () => {
  await initialiseI18n('en-AU');
});

beforeEach(async () => {
  setNotificationTemplates.mockClear();
  mockEngine = { setNotificationTemplates };
  await changeLanguage('en-AU');
});

describe('pushNotificationTemplates', () => {
  it('stores every key the body builder formats with', () => {
    pushNotificationTemplates();

    expect(setNotificationTemplates).toHaveBeenCalledTimes(1);
    const [locale, templates] = setNotificationTemplates.mock.calls[0];
    expect(locale).toBe('en-AU');
    expect(templates.map((pair: { key: string }) => pair.key)).toEqual([
      ...NOTIFICATION_TEMPLATE_KEYS,
      ...Object.values(NOTIFICATION_DATE_KEYS),
      'names.routeWord',
      'names.sectionWord',
    ]);
  });

  vaultIt('stores the locale short date a record names its day with', async () => {
    const pattern = (key: string) => {
      const [, templates] = setNotificationTemplates.mock.calls.at(-1);
      const pair = templates.find((p: { key: string }) => p.key === key);
      return JSON.parse(pair.value) as { parts: { type: string }[]; months: string[] };
    };

    pushNotificationTemplates();
    const monthDay = pattern(NOTIFICATION_DATE_KEYS.monthDay);
    expect(monthDay.parts.map((p) => p.type)).toEqual(['day', 'literal', 'month']);
    expect(monthDay.months).toHaveLength(12);
    expect(pattern(NOTIFICATION_DATE_KEYS.monthDayYear).parts.map((p) => p.type)).toContain('year');

    await changeLanguage('en-US');
    pushNotificationTemplates();
    expect(pattern(NOTIFICATION_DATE_KEYS.monthDay).parts.map((p) => p.type)).toEqual([
      'month',
      'literal',
      'day',
    ]);
  });

  vaultIt('stores the resolved sentence, not the key', () => {
    pushNotificationTemplates();

    const [, templates] = setNotificationTemplates.mock.calls[0];
    const byKey = new Map<string, string>(
      templates.map((pair: { key: string; value: string }) => [pair.key, pair.value])
    );
    expect(byKey.get('notifications.activityBody.fasterOnRoute')).toBe(
      'Quicker than usual on route {{name}}'
    );
    expect(byKey.get('notifications.activityBody.routePrDelta')).toBe(
      'Route PR on {{name}} ({{delta}} faster)'
    );
  });

  vaultIt('keeps the placeholders for Rust to substitute', () => {
    pushNotificationTemplates();

    const [, templates] = setNotificationTemplates.mock.calls[0];
    const delta = templates.find(
      (pair: { key: string }) => pair.key === 'notifications.activityBody.sectionPrDelta'
    );
    expect(delta.value).toContain('{{name}}');
    expect(delta.value).toContain('{{delta}}');
  });

  it('follows a locale change', async () => {
    await changeLanguage('ja');
    pushNotificationTemplates();

    const [locale, templates] = setNotificationTemplates.mock.calls[0];
    expect(locale).toBe('ja');
    const fasterOnRoute = templates.find(
      (pair: { key: string }) => pair.key === 'notifications.activityBody.fasterOnRoute'
    );
    expect(fasterOnRoute.value).not.toBe('Quicker than usual on route {{name}}');
    expect(fasterOnRoute.value).not.toBe('notifications.activityBody.fasterOnRoute');
  });

  it('writes nothing when there is no engine', () => {
    mockEngine = null;

    expect(() => pushNotificationTemplates()).not.toThrow();
    expect(setNotificationTemplates).not.toHaveBeenCalled();
  });

  it('keeps the stored bundle when a key resolves as itself', () => {
    const resolve = jest.spyOn(i18n, 't').mockImplementation(((key: string) => key) as never);

    pushNotificationTemplates();

    expect(setNotificationTemplates).not.toHaveBeenCalled();
    resolve.mockRestore();
  });
});

// Every other locale is held to the reference one in translations.test.ts.
describe('the reference locale', () => {
  vaultIt('carries every template key', () => {
    const fs = require('fs');
    const path = require('path');
    const bundle = JSON.parse(
      fs.readFileSync(path.join(__dirname, '../../../i18n/locales/en-GB.json'), 'utf8')
    );
    for (const key of NOTIFICATION_TEMPLATE_KEYS) {
      const value = key
        .split('.')
        .reduce<unknown>(
          (node, part) =>
            node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined,
          bundle
        );
      expect(`${key} is ${typeof value}`).toBe(`${key} is string`);
    }
  });
});
