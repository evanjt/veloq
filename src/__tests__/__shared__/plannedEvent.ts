import { FfiPlanOwner, FfiPlannedCategory, type FfiPlannedEvent } from 'veloqrs';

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
    ...fields,
  };
}
