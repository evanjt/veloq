import { useEffect } from 'react';
import { AppState } from 'react-native';
import { remote } from 'veloqrs';
import { serviceAnnouncer } from '@/shared/native/serviceAnnouncer';
import { createLinkAnnouncement } from '../lib/deviceLink/linkAnnouncement';

/** How often the engine's announcement is read again, so a new port is followed. */
const POLL_MS = 2_000;

/**
 * Announces the public service of the phone on the local network for as long as the calling screen
 * is mounted and the app is in front, so a computer on the same network finds
 * it; the private names are kept by the app's remote link, not here. Only Link a device calls this: announcing is what asks iOS for local
 * network access, so the prompt comes where the athlete is linking a device.
 */
export function useLinkAnnouncement(): void {
  useEffect(() => {
    const announcement = createLinkAnnouncement({ engine: remote, announcer: serviceAnnouncer });
    let inFront = AppState.currentState !== 'background';
    const sync = () => announcement.sync(inFront);
    sync();
    const poll = setInterval(sync, POLL_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      inFront = state !== 'background';
      sync();
    });
    return () => {
      clearInterval(poll);
      subscription.remove();
      announcement.sync(false);
    };
  }, []);
}
