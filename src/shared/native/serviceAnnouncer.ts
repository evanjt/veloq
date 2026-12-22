import { requireOptionalNativeModule } from 'expo';

/** A DNS-SD service to announce on the local network. */
export interface AnnouncedService {
  /** The service type, as `_name._udp`. */
  type: string;
  name: string;
  port: number;
  txt: Record<string, string>;
}

/** A private network name and the IPv4 address it resolves to. */
export interface AnnouncedName {
  name: string;
  address: string;
}

interface VeloqDiscoveryModule {
  syncNames(names: AnnouncedName[]): void;
  advertise(type: string, name: string, port: number, txt: Record<string, string>): void;
  stop(): void;
  holdMulticast(hold: boolean): void;
  registrationFailed(): boolean;
}

/**
 * Announces one service at a time through the platform's own service
 * discovery: Network Service Discovery on Android, Bonjour on iOS. A build
 * without the native module announces nothing.
 */
export const serviceAnnouncer = {
  advertise(service: AnnouncedService): void {
    const native = requireOptionalNativeModule<VeloqDiscoveryModule>('VeloqDiscovery');
    native?.advertise(service.type, service.name, service.port, service.txt);
  },
  stop(): void {
    requireOptionalNativeModule<VeloqDiscoveryModule>('VeloqDiscovery')?.stop();
  },
  /**
   * Make the system's responder answer exactly these names, registering each
   * new one and withdrawing each that is gone. Where the engine answers its
   * names itself this does nothing.
   */
  syncNames(names: AnnouncedName[]): void {
    requireOptionalNativeModule<VeloqDiscoveryModule>('VeloqDiscovery')?.syncNames(names);
  },
  /**
   * Whether the system reported an error for the announcement made last. On
   * iOS that is how a refused local network permission shows, so it is read
   * without telling its causes apart. Android reports none here.
   */
  registrationFailed(): boolean {
    return (
      requireOptionalNativeModule<VeloqDiscoveryModule>(
        'VeloqDiscovery'
      )?.registrationFailed?.() === true
    );
  },
  /**
   * Hold or let go of the Wi-Fi multicast lock, without which Android may drop
   * the questions the engine answers its private names to. iOS answers the
   * names through its own responder and holds nothing.
   */
  holdMulticast(hold: boolean): void {
    requireOptionalNativeModule<VeloqDiscoveryModule>('VeloqDiscovery')?.holdMulticast(hold);
  },
};
