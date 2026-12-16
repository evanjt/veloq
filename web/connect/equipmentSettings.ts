// The equipment setup as the settings pane edits it: the fields as typed, and
// the write they make. Pure, so a test drives it without a browser. Weights are
// in the athlete's unit, as the phone answers and takes them.

import { parseDecimalInput } from '@/shared/format/decimalInput';

import type { Methods } from './schema';

export type Equipment = NonNullable<Methods['strength.equipment']['result']['setup']>;
export type BarKind = Equipment['bars'][number]['kind'];
export type FixedKind = Equipment['fixed'][number]['kind'];

type Typed = { weight: string; count: string };
export type EquipmentDraft = {
  bars: (Typed & { kind: BarKind })[];
  plates: Typed[];
  fixed: (Typed & { kind: FixedKind })[];
};

export const NO_EQUIPMENT: Equipment = { bars: [], plates: [], fixed: [] };

const typed = <P extends { weight: number; count: number }>(piece: P) => ({
  ...piece,
  weight: String(piece.weight),
  count: String(piece.count),
});

export const draftOf = (setup: Equipment): EquipmentDraft => ({
  bars: setup.bars.map(typed),
  plates: setup.plates.map(typed),
  fixed: setup.fixed.map(typed),
});

export type EquipmentError = 'weight' | 'count';

/**
 * The setup the fields hold, or the first field that is not a number. The phone
 * judges the rest, a count of zero and a size listed twice among them.
 */
export function equipmentOf(
  draft: EquipmentDraft
): { ok: true; setup: Equipment } | { ok: false; error: EquipmentError } {
  let error: EquipmentError | null = null;
  const read = <P extends Typed>(piece: P) => {
    const weight = parseDecimalInput(piece.weight);
    const count = /^\d+$/.test(piece.count.trim()) ? Number(piece.count) : null;
    if (weight === null || weight <= 0) error ??= 'weight';
    else if (count === null) error ??= 'count';
    return { ...piece, weight: weight ?? 0, count: count ?? 0 };
  };
  const setup = {
    bars: draft.bars.map(read),
    plates: draft.plates.map(read),
    fixed: draft.fixed.map(read),
  };
  return error ? { ok: false, error } : { ok: true, setup };
}
