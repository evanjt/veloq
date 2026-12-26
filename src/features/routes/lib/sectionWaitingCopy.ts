/**
 * The words for what a section's line is waiting on: a redraw its pin holds
 * back, or a change still being confirmed. The engine says what waits and how
 * far along it is; this only picks the sentence and fills it in.
 */

import type { TFunction } from 'i18next';
import type { FfiSectionWaiting } from 'veloqrs';
import { formatDistance } from '@/shared/format/format';

/** A length change shorter than this reads as the line drawn differently. */
const SAME_LENGTH_M = 50;

/** One line of the notice, and whether it offers to let go of the pin. */
interface SectionWaitingLine {
  key: string;
  held: boolean;
  text: string;
}

function lengthChange(row: FfiSectionWaiting): 'longer' | 'shorter' | 'moved' {
  const delta = (row.lengthMeters ?? row.currentLengthMeters) - row.currentLengthMeters;
  if (Math.abs(delta) < SAME_LENGTH_M) return 'moved';
  return delta > 0 ? 'longer' : 'shorter';
}

function confirmed(row: FfiSectionWaiting, t: TFunction): string {
  if (row.confirmations == null || row.needed == null) return '';
  return ` ${t('sections.waitingConfirmed', { done: row.confirmations, count: row.needed })}`;
}

const RECUT_KEYS = {
  longer: {
    start: 'sections.waitingRecutLongerStart',
    end: 'sections.waitingRecutLongerEnd',
    either: 'sections.waitingRecutLonger',
  },
  shorter: {
    start: 'sections.waitingRecutShorterStart',
    end: 'sections.waitingRecutShorterEnd',
    either: 'sections.waitingRecutShorter',
  },
} as const;

function recutKey(row: FfiSectionWaiting) {
  const change = lengthChange(row);
  if (change === 'moved') return 'sections.waitingRecutMoved' as const;
  const keys = RECUT_KEYS[change];
  if (row.ends === 'start') return keys.start;
  if (row.ends === 'end') return keys.end;
  return keys.either;
}

/** The notice's lines, held ones first as the engine lists them. A kind it cannot word draws none. */
export function sectionWaitingLines(
  rows: readonly FfiSectionWaiting[],
  t: TFunction,
  isMetric: boolean
): SectionWaitingLine[] {
  const lines: SectionWaitingLine[] = [];
  for (const row of rows) {
    const from = formatDistance(row.currentLengthMeters, isMetric);
    const to = formatDistance(row.lengthMeters ?? row.currentLengthMeters, isMetric);
    switch (row.kind) {
      case 'held_redraw': {
        const change = lengthChange(row);
        const distance = formatDistance(
          Math.abs((row.lengthMeters ?? row.currentLengthMeters) - row.currentLengthMeters),
          isMetric
        );
        const key =
          change === 'longer'
            ? 'sections.waitingHeldLonger'
            : change === 'shorter'
              ? 'sections.waitingHeldShorter'
              : 'sections.waitingHeldMoved';
        lines.push({ key: row.kind, held: true, text: t(key, { distance }) });
        break;
      }
      case 'held_ground':
        lines.push({ key: row.kind, held: true, text: t('sections.waitingHeldGround') });
        break;
      case 'pending_recut':
        lines.push({
          key: row.kind,
          held: false,
          text: `${t(recutKey(row), { from, to })}${confirmed(row, t)}`,
        });
        break;
      case 'pending_removal':
        lines.push({
          key: row.kind,
          held: false,
          text: `${t('sections.waitingRemoval')}${confirmed(row, t)}`,
        });
        break;
      default:
        break;
    }
  }
  return lines;
}
