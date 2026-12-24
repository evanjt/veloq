import type { TFunction } from 'i18next';
import { FfiPullTrigger, FfiSourceKind, engine, settings } from 'veloqrs';

import { connectAppleHealth, requestHealthConnectAccess } from '@/features/health';
import { askThenRequestHealth } from '@/features/settings/light';
import { sourceFailureNotice } from '@/features/settings/lib/sourceFailure';
import { inform } from '@/shared/ui/dialog';
import { pullSources } from '@/shared/native/pullSources';
import { useEngineStatus } from '@/shared/native/engineStatus';

/** Resolves once the library is open: at once when it is, else on the next open. */
function whenLibraryOpen(): Promise<void> {
  if (engine.ready) return Promise.resolve();
  return new Promise((resolve) => {
    const unsubscribe = useEngineStatus.subscribe((state, previous) => {
      if (state.readyNonce === previous.readyNonce) return;
      unsubscribe();
      resolve();
    });
  });
}

/**
 * The start that takes the phone's health store as the library's first source.
 * The caller has entered the library; this waits for it to open, asks for the
 * store's access and, once granted, adds the source and pulls it. A refusal
 * or failure is said in a dialog and leaves the library as it is, with the
 * Sources page to add the store later.
 */
export async function connectStoreAfterEntry(t: TFunction, store: FfiSourceKind): Promise<void> {
  try {
    await whenLibraryOpen();
    if (store === FfiSourceKind.AppleHealth) {
      if (await askThenRequestHealth(t, store, connectAppleHealth)) {
        pullSources(FfiPullTrigger.Connected);
      }
      return;
    }
    // The screen that asked has gone by now, so a refusal is said in a dialog.
    const refusable = async () => {
      const granted = await requestHealthConnectAccess();
      if (!granted) inform({ title: t('sources.accessRefused') });
      return granted;
    };
    if (await askThenRequestHealth(t, store, refusable)) {
      settings.addLibrarySource(FfiSourceKind.HealthConnect, null, null);
      pullSources(FfiPullTrigger.Connected, { askForRoutes: true });
    }
  } catch (e) {
    inform({ title: sourceFailureNotice(t, e) });
  }
}
