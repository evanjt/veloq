/**
 * The map stores and helpers other features read without loading its
 * components: the saved 3D camera per activity, which the map preferences write
 * beside the activity's 3D mode and which settings' headless path loads, the
 * subject line layers and widths another feature's map draws its line with,
 * and the map data licences.
 * `scripts/lint-feature-imports.mjs` counts an import of this file as a barrel
 * import and fails it if it ever re-exports with `export *` or reaches
 * `./components` or `./index`.
 */
export {
  deleteCameraOverride,
  getCameraOverridesSnapshot,
  setCameraOverride,
  subscribeCameraOverrides,
} from './lib/storage/terrainCameraOverrides';
export { sweepUnstoredActivities } from './lib/storage/sweepUnstoredActivities';
export { ENDPOINT_3D_CASING_RADIUS } from './lib/terrain3DPaint';
export { SUBJECT_CASING_WIDTH, SUBJECT_LINE_WIDTH } from './lib/mapLineWidths';
export { mapDataLicenceEntries } from './lib/mapSourceCredits';
export { subjectLineLayers } from './lib/subjectLineLayers';
