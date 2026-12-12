import React from 'react';
import { Alert, type AlertButton } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { LibraryRebuiltNotice } from '@/features/settings/components/LibraryRebuiltNotice';
import { WhatsNewModal } from '@/features/settings/components/whatsNew/WhatsNewModal';
import { MapPreferencesProvider } from '@/features/settings/stores/MapPreferencesContext';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import {
  captureQuarantineReport,
  clearQuarantineReport,
} from '@/features/settings/lib/backup/quarantineReport';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/features/settings/hooks/useGarminOffer', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/hooks/useGarminOffer',
    [
      () => ({ useUsesGarmin: () => false }),
      () => jest.requireActual('@/features/settings/hooks/useGarminOffer'),
    ]
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => {
      const actual = jest.requireActual('@/shared/native/engine');
      return {
        ...actual,
        isEngineReady: () => true,
        getEngine: () => {
          const engine = actual.getEngine();
          return new Proxy(engine ?? {}, {
            get: (target, key) =>
              key === 'takeQuarantineReport' ? () => mockTake() : Reflect.get(target, key),
          });
        },
        getRouteDbPath: () => null,
      };
    },
    () => ({
      getEngine: () => ({ takeQuarantineReport: () => mockTake() }),
      getRouteDbPath: () => null,
      isEngineReady: () => true,
    }),
  ])
);

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      getSetting: jest.fn().mockResolvedValue(null),
      setSetting: jest.fn().mockResolvedValue(undefined),
      removeSetting: jest.fn().mockResolvedValue(undefined),
    }),
    () => jest.requireActual('@/shared/storage'),
  ])
);

jest.mock('@/features/settings/components/whatsNew/WhatsNewSlide', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/components/whatsNew/WhatsNewSlide',
    [
      () => ({
        WhatsNewSlide: () => null,
      }),
      () => jest.requireActual('@/features/settings/components/whatsNew/WhatsNewSlide'),
    ]
  )
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, vars?: Record<string, unknown>) => {
          if (vars && typeof vars.count === 'number') return `${key}:${vars.count}`;
          if (vars && typeof vars.kept === 'string') return `${key}(${vars.kept})`;
          return key;
        },
      }),
    }),
  ])
);

const mockTake = jest.fn();

const rebuilt = {
  history: 0,
  geometry: 0,
  pins: 0,
  sections: 3,
  intents: 0,
  recordings: 0,
  routeNames: 0,
};

let alertSpy: jest.SpyInstance;

function launch() {
  return render(
    <MapPreferencesProvider>
      <LibraryRebuiltNotice />
      <WhatsNewModal />
    </MapPreferencesProvider>
  );
}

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
};

function lastAlert() {
  const [title, body, buttons, options] = alertSpy.mock.calls[alertSpy.mock.calls.length - 1] as [
    string,
    string,
    AlertButton[],
    { cancelable?: boolean; onDismiss?: () => void },
  ];
  return { title, body, buttons, options };
}

afterAll(settleVariants);

describe('launchOneModal', () => {
  beforeAll(() => {
    useVariant('@/features/settings/hooks/useGarminOffer', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/features/settings/components/whatsNew/WhatsNewSlide', 0);
    useVariant('react-i18next', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the engine rebuilt the library on a first load, or on a launch after
   * an update with What's New to show.
   *
   * Expected behaviour: one modal per launch, and it is the notice. No tour opens
   * on its own: the first-run tour and What's New are both offered by feed cards,
   * so the tour stays unseen until the athlete answers one.
   */

  beforeEach(() => {
    mockTake.mockReset().mockReturnValue(null);
    clearQuarantineReport();
    useWhatsNewStore.setState({ launchModal: null, restoreOffer: null });
    useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });

  afterEach(() => alertSpy.mockRestore());

  describe('one modal per launch', () => {
    vaultIt(
      'raises the notice and opens no tour on a first load with a rebuilt library',
      async () => {
        useWhatsNewStore.setState({ isLoaded: true, lastSeenVersion: null, tourState: null });
        mockTake.mockReturnValue(rebuilt);
        captureQuarantineReport();
        await launch();

        expect(alertSpy).toHaveBeenCalledTimes(1);
        expect(useWhatsNewStore.getState().tourState).toBeNull();
        expect(useWhatsNewStore.getState().lastSeenVersion).toBeNull();
      }
    );

    it('raises the notice after an update and opens What’s New on no launch', async () => {
      useWhatsNewStore.setState({ isLoaded: true, lastSeenVersion: '0.0.1', tourState: null });
      mockTake.mockReturnValue(rebuilt);
      captureQuarantineReport();
      const first = await launch();

      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(useWhatsNewStore.getState().tourState).toBeNull();
      expect(useWhatsNewStore.getState().lastSeenVersion).toBe('0.0.1');

      await act(async () => {
        clearQuarantineReport();
      });
      expect(useWhatsNewStore.getState().tourState).toBeNull();
      await first.unmount();

      useWhatsNewStore.setState({ launchModal: null, restoreOffer: null });
      await launch();
      expect(useWhatsNewStore.getState().tourState).toBeNull();
      expect(useWhatsNewStore.getState().lastSeenVersion).toBe('0.0.1');
      expect(alertSpy).toHaveBeenCalledTimes(1);
    });

    vaultIt(
      'opens no tour on a first sign-in, before the notice is answered or after',
      async () => {
        useAuthStore.setState({ isAuthenticated: false, isDemoMode: false });
        useWhatsNewStore.setState({ isLoaded: true, lastSeenVersion: null, tourState: null });
        mockTake.mockReturnValue(rebuilt);
        captureQuarantineReport();
        const first = await launch();
        expect(alertSpy).toHaveBeenCalledTimes(1);

        await act(async () => {
          useAuthStore.setState({ isAuthenticated: true });
        });
        expect(useWhatsNewStore.getState().tourState).toBeNull();
        await first.unmount();

        await act(async () => {
          clearQuarantineReport();
        });
        useWhatsNewStore.setState({ launchModal: null });
        await launch();
        expect(useWhatsNewStore.getState().tourState).toBeNull();
        expect(useWhatsNewStore.getState().lastSeenVersion).toBeNull();
      }
    );
  });
});

describe('libraryRebuiltNotice', () => {
  beforeAll(() => {
    useVariant('@/features/settings/hooks/useGarminOffer', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/storage', 1);
    useVariant('@/features/settings/components/whatsNew/WhatsNewSlide', 1);
    useVariant('react-i18next', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the launch after a quarantine. `takeQuarantineReport` answers once
   * and clears itself, so anything that reads it twice loses the message.
   *
   * Expected behaviour: each engine open reads it once, the platform alert shows
   * for every quarantine, naming what was kept when anything was, and dismisses
   * for good.
   */

  beforeEach(() => {
    mockTake.mockReset().mockReturnValue(null);
    clearQuarantineReport();
    // A launch past the first, so the notice is the one modal the launch raises.
    useWhatsNewStore.setState({ isLoaded: true, lastSeenVersion: '0.0.1', tourState: null });
    useWhatsNewStore.setState({ launchModal: null, restoreOffer: null });
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });

  afterEach(() => alertSpy.mockRestore());

  describe('LibraryRebuiltNotice', () => {
    it('shows nothing when this launch opened the file it was given', async () => {
      await render(<LibraryRebuiltNotice />);
      expect(alertSpy).not.toHaveBeenCalled();
    });

    it('says the library was rebuilt when the rebuild rescued nothing', async () => {
      mockTake.mockReturnValue(none);
      captureQuarantineReport();
      await render(<LibraryRebuiltNotice />);

      expect(alertSpy).toHaveBeenCalledTimes(1);
      const { title, body, buttons } = lastAlert();
      expect(title).toBe('engine.quarantine.title');
      expect(body).toBe('engine.quarantine.keptNothing\nengine.quarantine.resyncing');
      expect(buttons.map((b) => b.text)).toEqual(['engine.quarantine.dismiss']);
    });

    it('names what was kept when something came across', async () => {
      mockTake.mockReturnValue({ ...none, sections: 14, history: 92 });
      captureQuarantineReport();
      await render(<LibraryRebuiltNotice />);

      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(lastAlert().body).toContain('engine.quarantine.kept.sections:14');
      expect(lastAlert().body).toContain('engine.quarantine.resyncing');
      expect(lastAlert().body).not.toContain('engine.quarantine.keptNothing');
    });

    it('names the rides carried and says which were lost and how to bring them back', async () => {
      mockTake.mockReturnValue({ ...none, ridesCarried: 3, ridesLost: 2 });
      captureQuarantineReport();
      await render(<LibraryRebuiltNotice />);

      expect(lastAlert().body).toBe(
        'engine.quarantine.kept.lead(engine.quarantine.kept.ridesCarried:3)\n' +
          'engine.quarantine.ridesLost:2\n' +
          'engine.quarantine.resyncing'
      );
    });

    it('speaks once however often it rerenders, and the engine is asked once per open', async () => {
      mockTake.mockReturnValue({ ...none, sections: 1 });
      captureQuarantineReport();
      const { rerender } = await render(<LibraryRebuiltNotice />);
      await rerender(<LibraryRebuiltNotice />);
      await rerender(<LibraryRebuiltNotice />);
      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(mockTake).toHaveBeenCalledTimes(1);
    });

    it('clears the report from the button and from an Android dismiss', async () => {
      mockTake.mockReturnValue({ ...none, sections: 1 });
      captureQuarantineReport();
      const { rerender } = await render(<LibraryRebuiltNotice />);
      expect(lastAlert().options.cancelable).toBe(true);

      await act(() => lastAlert().buttons[0].onPress?.());
      expect(useEngineStatus.getState().quarantineReport).toBeNull();
      await rerender(<LibraryRebuiltNotice />);
      expect(alertSpy).toHaveBeenCalledTimes(1);

      mockTake.mockReturnValueOnce({ ...none, sections: 2 });
      await act(() => captureQuarantineReport());
      expect(alertSpy).toHaveBeenCalledTimes(2);
      await act(() => lastAlert().options.onDismiss?.());
      expect(useEngineStatus.getState().quarantineReport).toBeNull();
    });

    it('survives an engine that is not there', async () => {
      mockTake.mockImplementation(() => {
        throw new Error('not initialised');
      });
      captureQuarantineReport();
      await render(<LibraryRebuiltNotice />);
      expect(alertSpy).not.toHaveBeenCalled();
    });

    it('shows a quarantine from an engine opened after the notice mounted', async () => {
      await render(<LibraryRebuiltNotice />);
      expect(alertSpy).not.toHaveBeenCalled();
      mockTake.mockReturnValueOnce({ ...none, sections: 2 });
      await act(() => captureQuarantineReport());
      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(mockTake).toHaveBeenCalledTimes(1);
    });

    it('stays quiet when a later engine open has no quarantine', async () => {
      await render(<LibraryRebuiltNotice />);
      await act(() => captureQuarantineReport());
      expect(alertSpy).not.toHaveBeenCalled();
    });
  });
});
