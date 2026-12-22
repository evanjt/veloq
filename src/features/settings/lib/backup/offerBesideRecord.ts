/**
 * A record was restored: offer what its carrier holds beside it. Every restore of a record that
 * came from a carrier goes through here.
 */

import { getEngine } from '@/shared/native/engine';
import { useWhatsNewStore, type RestoredPackOffer } from '../../stores/WhatsNewStore';
import type { BackupBackend } from '../autobackup/backends/types';
import { acceptPackOffer, declineHeldPacks, offerRestoredPacks, type PackOfferEngine } from './restorePackOffer';

type PackCarrier = Pick<BackupBackend, 'id' | 'listObjects' | 'fetchObject'>;

/** Never rejects: the record is restored already. */
export async function offerBesideRestoredRecord(args: {
  carrier: PackCarrier;
  entryId: string;
  /** The restored record on this device, which holds the key its packs open with. */
  recordPath: string;
  /** Takes the offer in place of the store, for a screen that restores it itself. */
  show?: (offer: RestoredPackOffer) => void;
}): Promise<void> {
  const { show, ...record } = args;
  const engine = getEngine();
  if (!engine) return;
  try {
    const pending = await offerRestoredPacks({
      engine: engine as unknown as PackOfferEngine,
      ...record,
    });
    if (pending) {
      (show ?? useWhatsNewStore.getState().showPackOffer)({
        carrier: args.carrier,
        entryId: args.entryId,
        pending,
      });
    }
  } catch {
    // empty-on-error: a pack offer that cannot be read is no offer.
  }
}

/** Change the run on show, unless the offer has been cleared since it started. */
function updateRun(change: Partial<NonNullable<RunState>>): void {
  const { packOffer } = useWhatsNewStore.getState();
  if (packOffer) useWhatsNewStore.setState({ packOffer: { ...packOffer, ...change } });
}

type RunState = ReturnType<typeof useWhatsNewStore.getState>['packOffer'];

/** Run the offer on show, one run at a time. */
export async function acceptShownPackOffer(): Promise<void> {
  const run = useWhatsNewStore.getState().packOffer;
  const engine = getEngine();
  if (!run || run.running || !engine) return;
  updateRun({ running: true });
  try {
    const summary = await acceptPackOffer({
      engine: engine as unknown as PackOfferEngine,
      carrier: run.offer.carrier,
      entryId: run.offer.entryId,
      pending: run.offer.pending,
      onProgress: (progress) => updateRun({ progress }),
    });
    updateRun({ summary });
  } catch {
    // empty-on-error: the card stays with its offer, to be accepted again.
  } finally {
    updateRun({ running: false });
  }
}

/** Turn the offer on show down. One a held pack run came from lets those rides go. */
export function declineShownPackOffer(): void {
  declineHeldPacks();
  useWhatsNewStore.getState().clearPackOffer();
}
