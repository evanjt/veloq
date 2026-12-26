import type { TFunction } from 'i18next';
import type { RouteHistoryPage } from 'veloqrs';

export type RouteHistoryEvent = RouteHistoryPage['events'][number];

/** The fields the words read, as the phone's read and the linked browser's answer both carry them. */
interface ChangeCopyEvent {
  kind: string;
  quietCount: number;
  countBefore?: number | null | undefined;
  countAfter?: number | null | undefined;
  activitiesIn: readonly unknown[];
  activitiesOut: readonly unknown[];
  routes: readonly { name?: string | null | undefined }[];
  referenceAfter?: { name?: string | null | undefined } | null | undefined;
}

/** What a route change says: its headline, and whether it is drawn muted. */
interface RouteChangeCopy {
  headline: string;
  muted: boolean;
}

/** The routes a change names, by name, or the words for another route when none is stored. */
function routeNames(t: TFunction, event: ChangeCopyEvent): string {
  const names = event.routes.map((route) => route.name?.trim() || t('routeHistory.otherRoute'));
  return names.length > 0 ? names.join(', ') : t('routeHistory.otherRoute');
}

/**
 * The words for one line of a route's history. The engine says what changed and by how much, and
 * this only picks the sentence: a folded run of quiet changes is one muted line.
 */
export function routeChangeCopy(t: TFunction, event: ChangeCopyEvent): RouteChangeCopy {
  if (event.quietCount > 0) {
    return { headline: t('routeHistory.quiet', { count: event.quietCount }), muted: true };
  }
  const from = event.countBefore ?? 0;
  const to = event.countAfter ?? 0;
  const name = routeNames(t, event);
  const told = (headline: string): RouteChangeCopy => ({ headline, muted: false });
  switch (event.kind) {
    case 'formed':
      return told(t('routeHistory.formed', { count: to }));
    case 'joined':
      return told(
        event.routes.length > 0
          ? t('routeHistory.joinedFrom', { count: event.activitiesIn.length, name })
          : t('routeHistory.joined', { count: event.activitiesIn.length })
      );
    case 'left':
      return told(
        event.routes.length > 0
          ? t('routeHistory.leftTo', { count: event.activitiesOut.length, name })
          : t('routeHistory.left', { count: event.activitiesOut.length })
      );
    case 'absorbed':
      return told(t('routeHistory.absorbed', { name, from, to }));
    case 'merged':
      return told(t('routeHistory.merged', { name }));
    case 'split':
      return told(t('routeHistory.split', { name, from, to }));
    case 'dissolved':
      return told(t('routeHistory.dissolved'));
    case 'reference_moved': {
      const reference = event.referenceAfter?.name?.trim();
      return told(
        reference
          ? t('routeHistory.referenceMoved', { name: reference })
          : t('routeHistory.referenceMovedUnnamed')
      );
    }
    case 'renamed':
      return told(t('routeHistory.renamed'));
    case 'excluded':
      return told(t('routeHistory.excluded'));
    case 'included':
      return told(t('routeHistory.included'));
    case 'reference_set':
      return told(t('routeHistory.referenceSet'));
    case 'reference_reset':
      return told(t('routeHistory.referenceReset'));
    default:
      return told(t('routeHistory.changed'));
  }
}
