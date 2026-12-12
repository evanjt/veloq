import { settings } from 'veloqrs';

/** The purposes the engine knows, in the order they are offered, with their copy keys. */
export const PURPOSES = [
  { name: 'lean', label: 'layout.purposeLean', description: 'layout.purposeLeanDescription' },
  { name: 'racer', label: 'layout.purposeRacer', description: 'layout.purposeRacerDescription' },
  {
    name: 'endurance',
    label: 'layout.purposeEndurance',
    description: 'layout.purposeEnduranceDescription',
  },
  {
    name: 'commuter',
    label: 'layout.purposeCommuter',
    description: 'layout.purposeCommuterDescription',
  },
  {
    name: 'strength',
    label: 'layout.purposeStrength',
    description: 'layout.purposeStrengthDescription',
  },
  {
    name: 'pool_and_track',
    label: 'layout.purposePoolAndTrack',
    description: 'layout.purposePoolAndTrackDescription',
  },
  { name: 'data', label: 'layout.purposeData', description: 'layout.purposeDataDescription' },
] as const;

type Listener = () => void;
const listeners = new Set<Listener>();

/** Calls `listener` after the purpose is written, so a row showing it reads the engine again. */
export function subscribePurposeWritten(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyPurposeWritten(): void {
  listeners.forEach((listener) => listener());
}

/** Stores the purpose, then tells the rows that show it to read the engine again. */
export function writePurpose(name: string): void {
  settings.setPurpose(name);
  notifyPurposeWritten();
}
