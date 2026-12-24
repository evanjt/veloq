import type { FfiLinkAnnouncement } from 'veloqrs';
import type { AnnouncedName, AnnouncedService } from '@/shared/native/serviceAnnouncer';

interface AnnouncementEngine {
  /** The service the engine announces, none while the direct listener is closed. */
  directAnnouncement(): FfiLinkAnnouncement | undefined;
}

interface Announcer {
  advertise(service: AnnouncedService): void;
  stop(): void;
}

interface NameAnnouncer {
  syncNames(names: AnnouncedName[]): void;
}

interface LinkAnnouncement {
  /**
   * Announce what the engine names while `wanted`, and nothing otherwise. A
   * changed service replaces the old one, and an unchanged one is left alone,
   * so this may be called on every poll.
   */
  sync(wanted: boolean): void;
}

function serviceOf(announced: FfiLinkAnnouncement): AnnouncedService {
  return {
    type: announced.serviceType,
    name: announced.name,
    port: announced.port,
    txt: Object.fromEntries(announced.txt.map(({ key, value }) => [key, value])),
  };
}

/**
 * The phone's announcement on the local network. The engine decides what it
 * says. This only keeps the platform's announcement in step with it.
 */
export function createLinkAnnouncement({
  engine,
  announcer,
}: {
  engine: AnnouncementEngine;
  announcer: Announcer;
}): LinkAnnouncement {
  let current: string | null = null;
  return {
    sync(wanted) {
      let service: AnnouncedService | null = null;
      if (wanted) {
        try {
          const announced = engine.directAnnouncement();
          service = announced ? serviceOf(announced) : null;
        } catch {
          service = null;
        }
      }
      const key = service === null ? null : JSON.stringify(service);
      if (key === current) return;
      if (current !== null) announcer.stop();
      current = key;
      if (service !== null) announcer.advertise(service);
    },
  };
}

/**
 * The private network names the engine lists, kept registered with the
 * system's responder while wanted and withdrawn otherwise. Where the engine
 * answers its names itself the announcer does nothing. An unchanged list is
 * left alone, so this may be called on every poll.
 */
export function createNameAnnouncement({
  engine,
  announcer,
}: {
  engine: AnnouncementEngine;
  announcer: NameAnnouncer;
}): LinkAnnouncement {
  let currentNames = '[]';
  return {
    sync(wanted) {
      let names: AnnouncedName[] = [];
      if (wanted) {
        try {
          names = (engine.directAnnouncement()?.names ?? []).map(({ name, address }) => ({
            name,
            address,
          }));
        } catch {
          names = [];
        }
      }
      const key = JSON.stringify(names);
      if (key === currentNames) return;
      currentNames = key;
      announcer.syncNames(names);
    },
  };
}
