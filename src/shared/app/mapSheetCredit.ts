/**
 * The credit a map detail screen's map hands to its sheet, one entry per host key.
 *
 * Where a sheet covers the map's foot, the credit is drawn by the sheet rather than as a bar over
 * the map, so it rides the sheet frame by frame: right-aligned beside the grabber in the handle
 * row when it fits there, else as a line under the grabber. The map knows the text and the sheet
 * draws it: the map writes here and the sheet reads. Nothing here is persisted.
 */
import { spacing } from '@/theme';
import { create } from 'zustand';

interface MapSheetCreditState {
  credits: Readonly<Record<string, string>>;
  set: (hostKey: string, text: string) => void;
  clear: (hostKey: string) => void;
}

export const useMapSheetCreditStore = create<MapSheetCreditState>((set) => ({
  credits: {},
  set: (hostKey, text) =>
    set((state) =>
      state.credits[hostKey] === text ? state : { credits: { ...state.credits, [hostKey]: text } }
    ),
  clear: (hostKey) =>
    set((state) => {
      if (!(hostKey in state.credits)) return state;
      const { [hostKey]: _gone, ...rest } = state.credits;
      return { credits: rest };
    }),
}));

/** The credit text the map has published for a host, or an empty string. */
export function useMapSheetCredit(hostKey: string): string {
  return useMapSheetCreditStore((state) => state.credits[hostKey] ?? '');
}

/** Where a sheet draws its credit: in the handle row beside the grabber, or under the grabber. */
type MapSheetCreditPlacement = 'beside' | 'under';

/**
 * `beside` when the credit, laid out in the room beside the grabber, is no taller than the handle
 * row, and `under` otherwise.
 */
export function mapSheetCreditPlacement({
  textHeightBeside,
  rowHeight,
}: {
  textHeightBeside: number;
  rowHeight: number;
}): MapSheetCreditPlacement {
  return textHeightBeside <= rowHeight ? 'beside' : 'under';
}

/**
 * The width beside a centred grabber, at the sheet's trailing side: half the sheet less half the
 * bar, a gap and the side padding. A control at the trailing edge takes its width off the end.
 */
export function mapSheetCreditRoom({
  sheetWidth,
  barWidth,
  trailingControl = 0,
}: {
  sheetWidth: number;
  barWidth: number;
  trailingControl?: number;
}): number {
  return Math.max(0, sheetWidth / 2 - barWidth / 2 - spacing.sm - spacing.md - trailingControl);
}
