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
      'names.strengthSession',
    ]);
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
