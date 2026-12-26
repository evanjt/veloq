import { FfiMayChange, FfiPlanOwner, FfiPlannedCategory, type FfiPlannedEvent } from 'veloqrs';

/** What the athlete may change of a session they made on the source. */
const OWN_SESSION_CHANGES = {
  moveDays: FfiMayChange.Yes,
  name: FfiMayChange.Yes,
  words: FfiMayChange.Yes,
  delete: FfiMayChange.AskFirst,
  pair: FfiMayChange.Yes,
};

/** A source's planned workout as the engine's calendar read returns it, with nothing to follow. */
export function plannedEvent(
  fields: Partial<FfiPlannedEvent> & Pick<FfiPlannedEvent, 'day'> & { id: number }
): FfiPlannedEvent {
  return {
    owner: FfiPlanOwner.Source,
    key: String(fields.id),
    name: '',
    sport: 'Ride',
    category: FfiPlannedCategory.Workout,
    lines: [],
    bar: [],
    lastDay: fields.day,
    forWeek: false,
    indoor: false,
    canTrainSports: [],
    tags: [],
    attachments: [],
    madeElsewhere: false,
    figures: [],
    changes: OWN_SESSION_CHANGES,
    ...fields,
  };
}
