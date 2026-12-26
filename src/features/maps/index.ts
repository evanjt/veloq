import type { SectionChooserInput } from '@/features/maps/lib/sectionChooserSheet';
import type { UnderPointInput } from '@/features/maps/lib/underPointSheet';

/**
 * What other features import from maps. A cross-feature import comes through
 * here, never a deep path, and `scripts/lint-feature-imports.mjs` holds the
 * deep count where it stands.
 */
export {
  ActivityMapView,
  SectionCreationError,
  SectionCreationResult,
  type SectionOverlay,
} from './components/ActivityMapView';
export { resolveFocusActivityId } from './lib/linkedFocus';
export { groupTypesByCategory } from './lib/activityCategories';
export { AttributionOverlay } from './components/AttributionOverlay';
export {
  MAP_CONTROL_EDGE,
  MAP_CONTROL_GAP,
  MAP_CONTROL_SIZE,
  MapControlButton,
} from './components/MapControlButton';
export {
  MapLayersButton,
  type MapLayersMenuContent,
  useLayersMenu,
} from './components/MapLayersMenu';
export { useDetailLayers, detailMapLayerRows } from './components/DetailMapLayers';
export { MAP_STYLE_OPTIONS } from './lib/mapStyleOptions';
export { withContextLayers } from './lib/contextLayerSpecs';
export { useContextPress } from './hooks/useContextPress';
export { BaseMapView } from './components/BaseMapView';
export { DIRECTION_GLYPH, LOCATE_GLYPH } from './lib/mapGlyphs';
export { HomeRadiusMap, type HomeRadiusMapProps } from './components/HomeRadiusMap';
export { MapKey, MapKeySwatch } from './components/MapKey';
export type { MapTapTarget } from './lib/mapTapTarget';
export { DivergingKeyScale } from './components/DivergingKeyScale';
export {
  type MapCameraState,
  type MapFeatureHit,
  type MapPressEvent,
  MapSurface,
  type MapSurfaceRef,
} from './components/MapSurface';
export {
  MapSurfaceSlot,
  SlottedMapSurface,
  useInMapSurfaceSlot,
  useMapSurfaceSlotLive,
} from './components/MapSurfaceSlot';
export type { MapSubjectSpecs } from './lib/mapSubjectSpecs';
export { RegionalMapView } from './components/RegionalMapView';
export { MapEmptyState } from './components/MapEmptyState';
export { MapNameSearch } from './components/MapNameSearch';
export { MapToolBar } from './components/MapToolBar';
export { mapToolTitle } from './lib/mapToolTitle';
export { type CreationState } from './components/SectionCreationOverlay';
export {
  TerrainSnapshotWebView,
  type TerrainSnapshotWebViewRef,
} from './components/TerrainSnapshotWebView';
export {
  getStyleIcon,
  isDarkStyle,
  registerSatelliteComposites,
  statusBarStyleForMap,
  type MapStyleType,
  type MapStyleChoice,
  type SmartFallback,
} from './components/mapStyles';
export { SyncProgressBanner, TimelineSlider } from './components/timeline';
export { useEngineMapActivities } from './hooks/useEngineMapActivities';
export {
  clearHeatmapTileSets,
  HEATMAP_TILES_DIR,
  readHeatmapTilesCacheSize,
} from './lib/heatmapTiles';
export { useDrawnMapStyle, useMapStyleToggle } from './hooks/useDrawnMapStyle';
export { useSurfaceAttribution } from './hooks/useSurfaceAttribution';
export { useMapFullscreen } from './hooks/useMapFullscreen';
export { useTerrainFallback } from './hooks/useTerrainFallback';
export { useSharedTerrain3D } from './hooks/useHostTerrain3D';
export { buildSubjectTerrain } from './lib/terrainSpec';
export { useTerrainPose, TERRAIN_POSE_PAGE_WAIT_MS } from './hooks/useTerrainPose';
export {
  atTerrainPose,
  terrainPoseRedrawOwed,
  calculateFlatCamera,
  calculateTerrainCamera,
  resolveTerrain3D,
  type TerrainPose,
  SMART_3D_MIN_RELIEF_M,
  SMART_3D_RELIEF_PARTS,
  type TerrainCamera,
} from './lib/cameraAngle';
export { mapDataLicenceEntries } from './lib/mapSourceCredits';
export {
  filterSheetBodyTakesDrag,
  filterSheetFootCover,
  filterSheetKeyboardLift,
  filterSheetPadding,
  filterSheetMaxHeight,
  filterSheetStops,
  SHEET_FOOT_PADDING_TOP,
  SHEET_FOOT_SLOP,
  SHEET_HANDLE_HEIGHT,
  SHEET_HANDLE_ROW_HEIGHT,
  SHEET_HANDLE_ROW_PADDING,
} from './lib/filterSheet';
export { USER_LOCATION_SOURCE_ID, buildUserLocationLayers } from './lib/userLocationLayer';
export { ENDPOINT_IMAGES, buildEndpointLayers } from './lib/endpointLayers';
export {
  ENDPOINT_AND_DIRECTION_IMAGES,
  buildDirectionLayer,
  directionColours,
  type LineDirection,
} from './lib/directionLayer';
export { HIGHLIGHT_THROTTLE_MS } from './lib/mapBudgets';
export { focusFitInset, selectionCameraSpec, type MapSideCover } from './lib/selectionFrame';
export {
  boundsOfLngLat,
  EMPTY_FEATURE_COLLECTION,
  emptyGrowingLngLat,
  featureCollection,
  growLngLat,
  lineFeature,
  type LngLat,
  type LngLatBounds,
  lngLatFromFlat,
  lngLatFromLatLngPoint,
  lngLatFromShort,
  lngLatFromShortPoint,
  pointFeature,
  pointsBetweenSourceIndices,
} from './lib/coordinates';
export {
  type MapCameraSpec,
  type MapLayerSpec,
  type MapPadding,
  type MapSourceSpec,
} from './lib/htmlBuilders';
export { circlePolygon } from './lib/radiusCircle';
export { TRIM_UPDATE_THROTTLE_MS } from './lib/mapBudgets';
export { registerMapSurfaceReclaimer } from './lib/mapMemoryReclaimer';
export {
  DEFAULT_MAP_PERIOD,
  getPeriodStart,
  mapRangeDates,
  type MapPeriod,
  PERIOD_OPTIONS,
  periodSelectLabelKey,
} from './lib/mapPeriod';
export { sportFamilyRowOrder } from './lib/sportFamilyRowOrder';
export { mapStatusLine } from './lib/mapStatusLine';
export { drawnMapStyle } from './lib/drawnMapStyle';
export { recycleDrawnSurfaces } from './lib/mapSurfaceRegistry';
export { readSnapshotQueueReport } from './lib/snapshotQueueTrace';
export { submitSectionCreation } from './lib/submitSectionCreation';
export { reloadMapCameraState } from './lib/storage/mapCameraState';
export {
  deleteCameraOverride,
  initCameraOverrides,
  reloadCameraOverrides,
} from './lib/storage/terrainCameraOverrides';
export {
  clearTerrainPreviews,
  deleteSupersededTerrainPreviews,
  deleteTerrainPreview,
  deleteTerrainPreviewsForActivity,
  getTerrainPreviewCacheSize,
  getTerrainPreviewUri,
  getTerrainPreviewPose,
  hasTerrainPreview,
  initTerrainPreviewCache,
  isTerrainCacheInitialised,
  isTerrainPreviewDowngraded,
  onTerrainCacheReady,
} from './lib/storage/terrainPreviewCache';
export { initialiseTileCacheSettings, useTileCacheSettings } from './lib/storage/tileCacheSettings';
export { subscribeSnapshot, subscribeSnapshotFailure } from './lib/terrainSnapshotEvents';
export { TILE_CACHE_BUDGET_CHOICES_MB } from './lib/tileCacheBudget';
export {
  BYTES_PER_BUDGET_MB,
  clearUnpinnedBasemapTiles,
  readBasemapTileCounts,
  readBasemapTileSizes,
  resetBasemapTileCounts,
  type BasemapTileSizes,
} from './lib/basemapCache';
export { handOverGroundTemplates, registerTileListenerResume } from './lib/tileTransport';
export {
  mapControlColumnLayout,
  mapControlSet,
  useCompassShown,
} from './lib/mapControlColumnLayout';
export { visibleMapInset, type MapEdgeInset } from './lib/activityCamera';
export { paddedFit } from './lib/cameraPadding';
export { useSettleCamera } from './hooks/useSettleCamera';
export {
  initialiseHeatmapPreference,
  isHeatmapEnabled,
  useHeatmapPreference,
} from './stores/HeatmapPreferenceStore';
export {
  DELTA_GAPS_SOURCE_ID,
  buildDeltaGapLayer,
  deltaLineBands,
  lineBandExpression,
  noDataRanges,
  type LineBand,
} from './lib/deltaLineColor';
export { MAP_3D_SCALE, SECTION_LINE_DASH } from './lib/mapLineWidths';
export { cutLineByProgress } from './lib/lineProgressCut';
export type { SectionChooserInput } from './lib/sectionChooserSheet';
export type { UnderPointInput } from './lib/underPointSheet';
export { useChooserEmphasis } from './lib/chooserEmphasis';

/** The sheet routes this feature opens, merged into the shared contract map. */
declare module '@/shared/app/sheetRequest' {
  interface SheetContracts {
    'sheets/section-chooser': { input: SectionChooserInput; result: string };
    'sheets/under-point': { input: UnderPointInput; result: string };
  }
}
