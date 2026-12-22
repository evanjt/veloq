import { settings, type FitCourseFile, type GpxFile } from 'veloqrs';

/**
 * The GPX file for one stored activity, read by its id so the engine writes
 * each point's elevation, the name, the sport and the start, through the
 * export privacy trim. Null when the activity has no stored track or the trim
 * leaves too little to be a track. Throws when the engine is not open.
 */
export function buildActivityGpxFile(activityId: string): GpxFile | null {
  return settings.buildActivityGpxFile(activityId);
}

/**
 * The FIT file for one stored activity, written by the engine from its stored
 * samples through the export privacy trim. Null when the library holds no
 * samples for it or the trim leaves too little of its track. The engine's
 * bytes are returned unchanged.
 */
export function buildActivityFitFile(activityId: string): FitCourseFile | null {
  return settings.buildActivityFitFile(activityId);
}

/**
 * The FIT file for a recording with no stored activity, read by the path of
 * its file and written by the engine through the export privacy trim. Null
 * when the file holds no samples or the trim leaves too little of its track.
 * Throws when the file cannot be read.
 */
export function buildRecordingFitFile(path: string, name: string): FitCourseFile | null {
  return settings.buildRecordingFitFile(path, name);
}

/**
 * The GPX file for a route's representative track, read by the route's id so
 * the engine writes each point's elevation and the name the route is shown
 * under. Null when the trim leaves too little to be a track. Throws when the
 * engine is not open.
 */
export function buildRouteGpxFile(groupId: string, sport: string | undefined): GpxFile | null {
  return settings.buildRouteGpxFile(groupId, sport);
}

/**
 * The GPX file for a section's stored line, read by the section's id so the
 * engine writes each point's elevation and the name the section is shown
 * under. Null when the trim leaves too little to be a track. Throws when the
 * engine is not open.
 */
export function buildSectionGpxFile(sectionId: string, sport: string | undefined): GpxFile | null {
  return settings.buildSectionGpxFile(sectionId, sport);
}

/**
 * The FIT course file for a route's representative line, read by the route's
 * id through the same export privacy trim as the GPX file. Null when the trim
 * leaves too little to be a line. The engine's bytes are returned unchanged.
 */
export function buildRouteFitFile(
  groupId: string,
  sport: string | undefined
): FitCourseFile | null {
  return settings.buildRouteFitCourse(groupId, sport);
}

/**
 * The FIT course file for a section's stored line, read by the section's id
 * through the same export privacy trim as the GPX file. Null when the trim
 * leaves too little to be a line. The engine's bytes are returned unchanged.
 */
export function buildSectionFitFile(
  sectionId: string,
  sport: string | undefined
): FitCourseFile | null {
  return settings.buildSectionFitCourse(sectionId, sport);
}
