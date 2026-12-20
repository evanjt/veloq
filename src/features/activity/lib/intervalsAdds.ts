import { openSheet } from '@/shared/app/sheetRequest';

/** Opens what intervals.icu would add to the library, the sheet a figure only it supplies links to. */
export function openIntervalsAdds(): void {
  void openSheet('sheets/intervals-adds', null);
}
