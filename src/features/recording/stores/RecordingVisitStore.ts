import { create } from 'zustand';

/**
 * What the record screen has raised on this visit, for the battery line. Session
 * only, never persisted: a visit ends when the screen leaves, and the next one
 * starts clear.
 */
interface RecordingVisitState {
  /** Veloq raised a system permission dialog during this visit. */
  dialogRaised: boolean;
  /** An interrupted ride is held and offered on this visit. */
  interruptedHeld: boolean;
  raiseDialog: () => void;
  setInterruptedHeld: (held: boolean) => void;
  endVisit: () => void;
}

export const useRecordingVisitStore = create<RecordingVisitState>((set) => ({
  dialogRaised: false,
  interruptedHeld: false,
  raiseDialog: () => set({ dialogRaised: true }),
  setInterruptedHeld: (interruptedHeld) => set({ interruptedHeld }),
  endVisit: () => set({ dialogRaised: false }),
}));
