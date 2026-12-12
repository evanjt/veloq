import type { LinkWake } from '@/features/insights/light';

/**
 * Runs a link wake, loading the relay controller and the tray only now. A
 * headless task imports this entry and pays for the wake runtime only when a
 * push carries a wake.
 */
export async function runLinkWakeDeferred(wake: LinkWake, handedAt?: number): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- the relay controller loads only when a wake arrives.
  const { runLinkWake } = require('./linkWakeRuntime') as typeof import('./linkWakeRuntime');
  await runLinkWake(wake, handedAt);
}
