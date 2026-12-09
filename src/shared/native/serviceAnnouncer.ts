import { requireOptionalNativeModule } from 'expo-modules-core';

/** A DNS-SD service to announce on the local network. */
export interface AnnouncedService {
  /** The service type, as `_name._udp`. */
  type: string;
  name: string;
  port: number;
  txt: Record<string, string>;
}

interface VeloqDiscoveryModule {
  advertise(type: string, name: string, port: number, txt: Record<string, string>): void;
  stop(): void;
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
};
