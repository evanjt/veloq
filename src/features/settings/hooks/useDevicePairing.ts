import { useCallback, useEffect, useRef, useState } from 'react';
import { remote, type FfiPairingAsk, type FfiPairingRoom } from 'veloqrs';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import type { PairingAnswer } from '../components/PairingAskSheet';
import { requestDeviceApproval, type DeviceApproval } from '../lib/deviceApproval';
import { remoteLink } from '../lib/deviceLink/remoteLinkSession';

/**
 * Starts pairing from an invitation the opening link carried. Nothing happens
 * for a missing or empty code; the invitation goes through `read` exactly as
 * a scanned one does, and a refusal leaves the screen as it was.
 */
function pairFromLink(
  code: string | undefined,
  read: (qr: string) => Promise<boolean>
): Promise<boolean> {
  if (!code) return Promise.resolve(false);
  return read(code);
}

type PairingPhase = 'idle' | 'scanning' | 'waiting' | 'expired';

const POLL_MS = 500;
/** A little past the invitation's two minutes, so the engine refuses first. */
const GIVE_UP_MS = 130_000;

/**
 * Linking a device: scan its code, wait in its room for it to prove the
 * secret, then ask the athlete in the pairing ask sheet with the kind and
 * rights it asks. Only an accept pins it, holding the rights the athlete left
 * on. Dismissing the sheet declines.
 */
export function useDevicePairing(
  onLinked: (once: boolean) => void,
  inviteCode?: string | undefined
) {
  const [phase, setPhase] = useState<PairingPhase>('idle');
  const room = useRef<string | null>(null);
  // What the invitation in progress says it is, `browser` or `computer`.
  const [kind, setKind] = useState('browser');
  const openSheet = useSheetOpener();
  // Held while the ask sheet is open, so a poll restarted under it never opens a second one.
  const asking = useRef(false);

  const leaveRoom = useCallback(() => {
    if (room.current) remoteLink.leave(room.current);
    room.current = null;
  }, []);

  // The code the athlete typed for the pairing in progress; null for a scan or a link.
  const typed = useRef<string | null>(null);

  // The device lock's approval for the pairing in progress. One approval covers one pairing, and
  // it is held here so it outlives the lock's own screen taking the app to the background.
  const approval = useRef<DeviceApproval | null>(null);

  /** Asks the device lock, then opens the camera. A refusal leaves the screen as it was. */
  const scan = useCallback(async () => {
    const approved = await requestDeviceApproval('pairing');
    if (approved === null) return;
    approval.current = approved;
    setPhase('scanning');
  }, []);

  // True while the engine derives the key for a code, so a second read cannot start beside it.
  const [busy, setBusy] = useState(false);
  const opening = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const begin = useCallback(async (qr: string, approved: DeviceApproval | null) => {
    if (approved === null || opening.current) return false;
    opening.current = true;
    setBusy(true);
    let opened: FfiPairingRoom;
    try {
      opened = await remote.beginPairing(qr);
    } catch {
      return false;
    } finally {
      opening.current = false;
      if (mounted.current) setBusy(false);
    }
    // The screen left while the key was derived, so the pairing it opened is closed again.
    if (!mounted.current) {
      remote.cancelPairing();
      return false;
    }
    approval.current = null;
    typed.current = null;
    room.current = opened.room;
    setKind(opened.kind);
    remoteLink.join(opened.room, { direct: opened.direct, onlyDirect: opened.onlyDirect });
    setPhase('waiting');
    return true;
  }, []);

  /** Reads a scanned code under the approval `scan` took. */
  const read = useCallback((qr: string) => begin(qr, approval.current), [begin]);

  /** Pairs from a code the athlete typed, under an approval taken before it was read. */
  const readTyped = useCallback(
    async (text: string, approved: DeviceApproval | null) => {
      const code = text.trim();
      if (code === '' || !(await begin(code, approved))) return false;
      typed.current = code;
      return true;
    },
    [begin]
  );

  // The opening link's invitation is read once, when the screen first mounts.
  const invited = useRef(false);
  useEffect(() => {
    if (invited.current) return;
    invited.current = true;
    if (inviteCode) {
      void requestDeviceApproval('pairing').then((approved) => {
        if (room.current === null) void pairFromLink(inviteCode, (code) => begin(code, approved));
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);

  const cancel = useCallback(() => {
    approval.current = null;
    if (room.current) remote.cancelPairing();
    leaveRoom();
    setPhase('idle');
  }, [leaveRoom]);

  const answer = useCallback(
    (answered: PairingAnswer) => {
      // The screen left mid-ask has already cancelled the pairing and left the room.
      if (room.current === null) return;
      // A link for one sitting never renews or sits beside another, so it wins over `asNew`.
      if (answered.accept && answered.once) remote.confirmPairingOnce(answered.granted);
      else if (answered.accept && answered.asNew) remote.confirmPairingAsNew(answered.granted);
      else remote.confirmPairingGranting(answered.accept, answered.accept ? answered.granted : []);
      leaveRoom();
      setPhase('idle');
      if (answered.accept) onLinked(answered.once);
    },
    [leaveRoom, onLinked]
  );

  const ask = useCallback(
    async (asked: FfiPairingAsk) => {
      asking.current = true;
      const result = await openSheet(
        'sheets/pairing-ask',
        typed.current === null ? asked : { ...asked, code: typed.current }
      );
      asking.current = false;
      answer(result.kind === 'selected' ? result.value : { accept: false });
    },
    [openSheet, answer]
  );

  useEffect(() => {
    if (phase !== 'waiting') return undefined;
    const giveUp = setTimeout(() => {
      clearInterval(poll);
      remote.cancelPairing();
      leaveRoom();
      setPhase('expired');
    }, GIVE_UP_MS);
    const poll = setInterval(() => {
      if (asking.current) return;
      const asked = remote.pairingAsk();
      if (asked === null) return;
      clearInterval(poll);
      clearTimeout(giveUp);
      void ask(asked);
    }, POLL_MS);
    return () => {
      clearInterval(poll);
      clearTimeout(giveUp);
    };
  }, [phase, leaveRoom, ask]);

  // Leaving the screen mid-pairing ends it rather than leaving a room open.
  useEffect(
    () => () => {
      if (room.current) {
        remote.cancelPairing();
        remoteLink.leave(room.current);
        room.current = null;
      }
    },
    []
  );

  return {
    phase,
    busy,
    kind,
    scan,
    read,
    readTyped,
    cancel,
  };
}
