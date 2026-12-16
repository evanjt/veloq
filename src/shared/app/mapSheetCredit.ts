/**
 * The credit a map detail screen's map hands to its sheet, one entry per host key.
 *
 * Where a sheet covers the map's foot, the credit is drawn by the sheet rather than as a bar over
 * the map, so it rides the sheet frame by frame: one centred line across the sheet's top, above
 * the grabber, growing the handle row by each further line. The map knows the text and the sheet
 * draws it: the map writes here and the sheet reads. Nothing here is persisted.
 */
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
